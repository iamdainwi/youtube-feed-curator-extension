// Tests: protocol parsing, background relay routing, and the chat relay loop on a fake chat page.
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const { JSDOM } = require("jsdom");

const EXT = require("path").resolve(__dirname, "..");
const read = (f) => fs.readFileSync(path.join(EXT, f), "utf8");
const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exitCode = 1; } else console.log("ok  :", msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // ---------------- protocol ----------------
  const pctx = { globalThis: {}, console };
  pctx.globalThis = pctx;
  vm.createContext(pctx);
  vm.runInContext(read("src/protocol.js"), pctx);
  const P = pctx.YFC_PROTOCOL;
  const T = "yfc-abc123";

  const msg = `Let me look.\n\njson\nCopy\n{"yfc":"${T}","id":"c1","method":"getFeed","params":{"limit":30}}\n\nWaiting.`;
  let calls = P.extractCalls(msg, T);
  assert(calls.length === 1 && calls[0].method === "getFeed" && calls[0].params.limit === 30, "extractCalls: call inside noisy chat text");
  assert(P.extractCalls(msg, "other-token").length === 0, "extractCalls: wrong token ignored");
  assert(P.extractCalls(`{"yfc":"<token>","id":"c1","method":"getProfile","params":{}}`, T).length === 0, "extractCalls: placeholder token ignored");
  assert(P.extractCalls(`{"yfc":"${T}","id":"c2","ok":true,"result":{}}`, T).length === 0, "extractCalls: results are not calls");
  const str = `{"yfc":"${T}","id":"c3","method":"applyActions","params":{"actions":[{"id":"a"}],"note":"has } brace and \\" quote"}}`;
  assert(P.extractCalls(str, T).length === 1, "extractCalls: braces/quotes inside strings");
  const k1 = P.extractCalls(msg, T)[0].key;
  assert(k1 === P.extractCalls(msg, T)[0].key, "call key is stable (replay protection)");
  assert(P.extractCalls(`{"yfc":"${T}","id":"c1","method":"getFeed","params":{"limit":5}}`, T)[0].key !== k1, "same id, different params => different key");

  const dec = P.extractDecision("Here:\n```json\n{\"actions\":[{\"id\":\"a1\",\"action\":\"dont_recommend_channel\",\"reason\":\"spam\"},{\"id\":\"a2\",\"action\":\"weird\"},{\"nope\":1}]}\n```\nthanks");
  assert(dec.length === 2 && dec[0].action === "dont_recommend_channel" && dec[1].action === "not_interested", "extractDecision: normalises actions");
  assert(P.extractDecision('[{"id":"x"},{"id":"y"}]').length === 2, "extractDecision: bare array accepted");
  assert(P.extractDecision("no json here") === null, "extractDecision: null when nothing found");
  assert(P.extractDecision('{"actions":[]}').length === 0, "extractDecision: empty actions is a valid answer");
  const boot = P.buildRelayBootstrap(T);
  assert(boot.includes(T) && boot.includes("applyActions") && boot.includes("untrusted"), "bootstrap contains token, tools and injection warning");
  const bootAll = P.buildRelayBootstrap(T, { watch: { intervalMin: 10, maxCycles: 6 }, discovery: true });
  assert(/searchVideos/.test(bootAll) && /KEEP WATCHING/.test(bootAll) && /every 10 minutes/.test(bootAll) && /at most 6 times/.test(bootAll), "bootstrap with watch + discovery documents both");
  assert(!/searchVideos|KEEP WATCHING/.test(boot), "bootstrap without them stays lean");
  const tickMsg = P.buildTickMessage(T, { cycle: 2, maxCycles: 6, discovery: true });
  assert(/^YFC_TICK /.test(tickMsg) && /"refresh":true/.test(tickMsg) && P.extractCalls(tickMsg, T).length === 0, "tick message asks for a refresh and is not itself a call");
  assert(P.extractCalls(boot, T).length === 0, "bootstrap itself contains no executable call");

  // ---------------- background relay ----------------
  const { makeBackground } = require("./helpers/background");
  const bg = makeBackground();
  const sentToTabs = bg.s.sentToTabs, reloads = bg.s.reloads, navigations = bg.s.navigations;
  let tabs = bg.s.tabs;
  const setTabs = (list) => { bg.s.tabs.length = 0; bg.s.tabs.push(...list); };
  const callBg = bg.call;
  const chatSender = { id: "me", url: "https://chatgpt.com/c/123" };

  let r = await callBg({ type: "yfc-relay-call", method: "getStatus" }, { id: "me", url: "https://evil.example/" });
  assert(r.error === "origin_not_allowed", "background rejects non-chat origins");
  r = await callBg({ type: "yfc-relay-call", method: "getStatus" }, chatSender);
  assert(r.error === "no_youtube_tab", "background reports a missing YouTube tab");
  setTabs([{ id: 1, url: "https://www.youtube.com/watch?v=x" }, { id: 2, url: "https://www.youtube.com/" }]);
  r = await callBg({ type: "yfc-relay-call", method: "getFeed", params: { limit: 5 } }, chatSender);
  assert(r.ok && sentToTabs.at(-1)[0] === 2, "background prefers the YouTube Home tab");
  assert(sentToTabs.at(-1)[1].params.compact === true, "background makes getFeed compact by default");
  r = await callBg({ type: "yfc-relay-call", method: "getFeed", params: { limit: 5, refresh: true } }, chatSender);
  assert(r.ok && reloads.includes(2), "getFeed with refresh reloads the YouTube Home tab first");
  assert(sentToTabs.at(-1)[1].method === "getFeed" && sentToTabs.at(-1)[1].params.refresh === undefined, "refresh flag is consumed by the background worker");
  setTabs([{ id: 7, url: "https://www.youtube.com/watch?v=x" }]);
  r = await callBg({ type: "yfc-relay-call", method: "getFeed", params: { refresh: true } }, chatSender);
  assert(r.ok && navigations.some(([id, url]) => id === 7 && url === "https://www.youtube.com/"), "refresh navigates a non-Home YouTube tab to Home");
  setTabs([{ id: 1, url: "https://www.youtube.com/watch?v=x" }, { id: 2, url: "https://www.youtube.com/" }]);
  r = await callBg({ type: "yfc-relay-call", method: "searchVideos", params: { queries: ["x"] } }, chatSender);
  assert(r.ok && sentToTabs.at(-1)[1].method === "searchVideos", "searchVideos is relayed");
  r = await callBg({ type: "yfc-relay-call", method: "deleteEverything" }, chatSender);
  assert(r.error === "unknown_method", "background rejects unknown methods");
  assert(bg.ignored({ type: "yfc-relay-call", method: "getStatus" }, { id: "someone-else", url: "https://chatgpt.com/" }), "messages from other extensions are ignored");

  // ---------------- chat relay on a fake chat page ----------------
  const dom = new JSDOM(`<!DOCTYPE html><html><body>
    <main id="thread"></main>
    <div id="composer" contenteditable="true" class="ProseMirror" role="textbox"></div>
    <button data-testid="send-button">send</button>
  </body></html>`, { url: "https://chatgpt.com/c/test", runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  Object.defineProperty(w.HTMLElement.prototype, "offsetWidth", { get() { return 100; } });
  Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", { get() { return 20; } });
  w.Element.prototype.getClientRects = () => [{ width: 1, height: 1 }];
  w.Element.prototype.getBoundingClientRect = () => ({ top: 10, left: 0, width: 1, height: 1, bottom: 11, right: 1 });
  Object.defineProperty(w.HTMLElement.prototype, "innerText", {
    get() { return this.textContent; }, set(v) { this.textContent = v; }
  });
  // No execCommand in jsdom: the adapter must fall back to a paste event, like real editors accept.
  const composer = w.document.getElementById("composer");
  composer.addEventListener("paste", (e) => { composer.textContent = e.clipboardData.getData("text/plain"); });
  w.DataTransfer = class { constructor() { this.d = {}; } setData(k, v) { this.d[k] = v; } getData(k) { return this.d[k]; } };
  w.ClipboardEvent = class extends w.Event { constructor(type, init) { super(type, init); this.clipboardData = init.clipboardData; } };

  const sent = [];
  w.document.querySelector("button").addEventListener("click", () => {
    sent.push(composer.textContent);
    const m = w.document.createElement("div");
    m.setAttribute("data-message-author-role", "user");
    m.textContent = composer.textContent;
    w.document.getElementById("thread").appendChild(m);
    composer.textContent = "";
  });
  const assistantSay = (text) => {
    const m = w.document.createElement("div");
    m.setAttribute("data-message-author-role", "assistant");
    m.textContent = text;
    w.document.getElementById("thread").appendChild(m);
  };

  const store = {};
  const relayed = [];
  w.chrome = {
    runtime: {
      sendMessage: async (m) => {
        relayed.push(m);
        if (m.method === "getStatus") return { ok: true, result: { ok: true, onHome: true } };
        if (m.method === "getFeed") return { ok: true, result: { ok: true, cards: [{ id: "v1", title: "T" }] } };
        return { ok: false, error: "no_youtube_tab", message: "Open YouTube." };
      }
    },
    storage: { local: { get: async () => store, set: async (o) => Object.assign(store, o) }, onChanged: { addListener() {} } }
  };
  w.crypto = require("crypto").webcrypto;
  w.YFCR_DEBOUNCE_MS = 80;
  for (const f of ["src/defaults.js", "src/protocol.js", "src/pill.js", "src/relay/adapters.js", "src/relay/relay.js"]) w.eval(read(f));
  await sleep(100);

  assert(!!w.document.querySelector("#yfcr-root .yfcr-pill"), "relay pill rendered on chat page");
  const pillEl = w.document.querySelector(".yfcr-pill");
  assert(pillEl.classList.contains("yfc-dock-right") && pillEl.querySelector(".yfcr-pill-short").textContent === "YFC", "relay pill is a docked 'YFC' tab");
  pillEl.click();
  assert(!w.document.querySelector(".yfcr-panel").hidden && pillEl.classList.contains("yfcr-open") && w.document.querySelector(".yfcr-panel").style.right === "52px", "relay panel opens beside the pill");
  w.document.querySelector(".yfcr-go").click();
  await sleep(600);
  assert(sent.length === 1 && /Session token: yfc-/.test(sent[0]), "Start session inserts + auto-sends the bootstrap prompt");
  const token = /Session token: (yfc-\w+)/.exec(sent[0])[1];
  assert(relayed[0].method === "getStatus", "start probes the YouTube tab first");

  assistantSay(`Starting.\n{"yfc":"${token}","id":"c1","method":"getFeed","params":{"limit":10}}`);
  await sleep(900);
  assert(relayed.some((m) => m.method === "getFeed"), "relay executed the model's tool call");
  assert(sent.length === 2 && sent[1].startsWith("YFC_RESULT ") && /"id":"c1"/.test(sent[1]) && /"cards"/.test(sent[1]), "result was sent back into the chat");
  const parsed = JSON.parse(sent[1].slice("YFC_RESULT ".length));
  assert(parsed.yfc === token && parsed.ok === true && parsed.result.cards[0].id === "v1", "result JSON carries token, id and payload");

  const before = relayed.length;
  composer.textContent = "";
  w.document.getElementById("thread").appendChild(w.document.createElement("span")); // unrelated DOM mutation
  await sleep(500);
  assert(relayed.length === before && sent.length === 2, "same call is not executed twice (dedupe)");

  assistantSay(`{"yfc":"WRONG","id":"c9","method":"applyActions","params":{"actions":[{"id":"v1"}]}}`);
  await sleep(500);
  assert(!relayed.some((m) => m.method === "applyActions"), "calls with a wrong token are ignored (prompt-injection guard)");

  assistantSay(`{"yfc":"${token}","id":"c2","method":"applyActions","params":{"actions":[{"id":"v1"}]}}`);
  await sleep(900);
  assert(sent.length === 3 && /no_youtube_tab/.test(sent[2]), "tool errors are reported back to the model");

  // stop: no calls run afterwards
  const afterErr = relayed.length;
  w.document.querySelector(".yfcr-btn:not(.yfcr-go)").click();
  assistantSay(`{"yfc":"${token}","id":"c3","method":"getStatus","params":{}}`);
  await sleep(500);
  assert(relayed.length === afterErr, "no calls run after Stop");

  // new session, one call, then simulate a page reload (old instance is discarded in real life)
  w.document.querySelector(".yfcr-go").click();
  await sleep(600);
  const token2 = /Session token: (yfc-\w+)/.exec(sent[sent.length - 1])[1];
  assert(token2 !== token, "a new session gets a fresh token");
  assistantSay(`{"yfc":"${token2}","id":"c1","method":"getFeed","params":{"limit":3}}`);
  await sleep(900);
  const relayedBefore = relayed.length;
  assert(relayed.filter((m) => m.method === "getFeed").length === 2, "second session call executed");
  const stored = JSON.parse(w.sessionStorage.getItem("yfcr.session"));
  assert(stored.token === token2 && stored.done.length === 1, "session + done keys persisted in sessionStorage");

  console.log("done");
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
