// A fake chat page (ChatGPT-shaped DOM) with the relay scripts loadable into it.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");
const EXT = path.resolve(__dirname, "..", "..");
const read = (f) => fs.readFileSync(path.join(EXT, f), "utf8");
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function makeChat({ withOldSentinel = false, settings = {}, youtube = true, url = "https://chatgpt.com/c/x", claim = { ok: true, derive: false }, seedSession = null, preload = null } = {}) {
  const dom = new JSDOM(`<!DOCTYPE html><html><body><main id="thread"></main>
    <div id="composer" contenteditable="true" class="ProseMirror" role="textbox"></div>
    <button data-testid="send-button">send</button></body></html>`,
    { url, runScripts: "outside-only", pretendToBeVisual: true });
  const w = dom.window;
  Object.defineProperty(w.HTMLElement.prototype, "offsetWidth", { get() { return 100; } });
  Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", { get() { return 20; } });
  w.Element.prototype.getClientRects = () => [{ width: 1, height: 1 }];
  w.Element.prototype.getBoundingClientRect = () => ({ top: 10, left: 0, width: 1, height: 1, bottom: 11, right: 1 });
  Object.defineProperty(w.HTMLElement.prototype, "innerText", { get() { return this.textContent; }, set(v) { this.textContent = v; } });
  const composer = w.document.getElementById("composer");
  composer.addEventListener("paste", (e) => { composer.textContent = e.clipboardData.getData("text/plain"); });
  w.DataTransfer = class { constructor() { this.d = {}; } setData(k, v) { this.d[k] = v; } getData(k) { return this.d[k]; } };
  w.ClipboardEvent = class extends w.Event { constructor(t, i) { super(t, i); this.clipboardData = i.clipboardData; } };
  const thread = w.document.getElementById("thread");
  const say = (role, text) => { const m = w.document.createElement("div"); m.setAttribute("data-message-author-role", role); m.textContent = text; thread.appendChild(m); };
  const sent = [];
  w.document.querySelector("button").addEventListener("click", () => { sent.push(composer.textContent); say("user", composer.textContent); composer.textContent = ""; });
  const calls = [];
  const store = { yfcSettings: settings };
  w.chrome = {
    runtime: { sendMessage: async (m) => { calls.push(m); if (m.type === "yfc-claim-start") return claim; return youtube ? { ok: true, result: { ok: true } } : { ok: false, error: "no_youtube_tab", message: "No YouTube tab is open." }; } },
    storage: { local: { get: async () => store, set: async (o) => Object.assign(store, o) }, onChanged: { addListener() {} } }
  };
  w.crypto = require("crypto").webcrypto;
  w.YFCR_DEBOUNCE_MS = 60;
  w.YFCR_TRUST_SYNTHETIC = true;
  if (seedSession) w.sessionStorage.setItem("yfcr.session", JSON.stringify(seedSession));
  w.YFCR_SETTLE_MS = 30;
  if (preload) preload({ w, say });
  if (withOldSentinel) { say("user", "curate my feed"); say("assistant", "YFC_START derive"); }
  return { w, say, sent, calls, composer, run: async () => { for (const f of ["src/defaults.js", "src/protocol.js", "src/pill.js", "src/relay/adapters.js", "src/relay/relay.js"]) w.eval(read(f)); await sleep(150); } };
}

module.exports = { makeChat, sleep, read };
