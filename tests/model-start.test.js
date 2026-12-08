// Model-started sessions, derive-from-conversation bootstrap, keep-watching, scheduled start.
const { makeChat, sleep } = require("./helpers/chat");
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exitCode = 1; } else console.log("ok  :", m); };

const userSends = (c) => c.composer.dispatchEvent(new c.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

(async () => {
  // 1. an old chat that already contains the sentinel must not start anything
  let c = makeChat({ withOldSentinel: true });
  await c.run(); await sleep(500);
  assert(c.sent.length === 0 && c.calls.length === 0, "opening an old chat with YFC_START does not start a session");

  // 2. user asks -> model writes the sentinel -> session starts with derive instructions
  c = makeChat();
  await c.run();
  userSends(c); c.say("user", "curate my youtube feed based on what we talked about");
  c.say("assistant", "YFC_START derive");
  await sleep(700);
  assert(c.sent.length === 1 && /Session token: yfc-/.test(c.sent[0]), "model-written YFC_START starts a session and sends the bootstrap");
  assert(/Work out MY INTERESTS from our conversation/.test(c.sent[0]) && /setProfile/.test(c.sent[0]), "derive mode: bootstrap tells the model to derive + setProfile");
  assert(c.calls[0].method === "getStatus", "YouTube tab is probed before starting");
  const token = /Session token: (yfc-\w+)/.exec(c.sent[0])[1];

  // 3. the model's setProfile call is relayed
  c.say("assistant", `Interests: systems programming, Japanese.\n{"yfc":"${token}","id":"c1","method":"setProfile","params":{"profile":"Systems programming and Japanese learning; avoid drama."}}`);
  await sleep(800);
  assert(c.calls.some((m) => m.method === "setProfile" && /Systems programming/.test(m.params.profile)), "setProfile call is forwarded to the extension");
  assert(c.sent.length === 2 && /YFC_RESULT/.test(c.sent[1]), "result of setProfile is sent back");

  // 4. same sentinel message never restarts; stop then ask again works with a new message
  c.w.document.querySelector(".yfcr-pill").click();
  c.w.document.querySelector(".yfcr-btn:not(.yfcr-go):not(.yfcr-wide)").click();
  await sleep(400);
  assert(c.sent.length === 2, "old YFC_START message does not restart after Stop");
  userSends(c); c.say("assistant", "YFC_START");
  await sleep(700);
  assert(c.sent.length === 3 && /getProfile \(my saved interest profile\)/.test(c.sent[2]), "plain YFC_START uses the saved profile");

  // 5. sentinel inside a sentence is ignored
  c = makeChat();
  await c.run();
  userSends(c); c.say("assistant", "I will answer with YFC_START derive when you ask me to curate.");
  await sleep(600);
  assert(c.sent.length === 0, "YFC_START inside a sentence is ignored");

  // 6. no recent user message => ignored
  c = makeChat();
  await c.run();
  c.say("assistant", "YFC_START derive");
  await sleep(600);
  assert(c.sent.length === 0, "YFC_START without a recent user message is ignored");

  // 7. setting off => ignored
  c = makeChat({ settings: { relayModelStart: false } });
  await c.run();
  userSends(c); c.say("assistant", "YFC_START derive");
  await sleep(600);
  assert(c.sent.length === 0, "model start can be switched off in settings");

  // 8. no YouTube tab => the chat is told why
  c = makeChat({ youtube: false });
  await c.run();
  userSends(c); c.say("assistant", "YFC_START derive");
  await sleep(700);
  assert(c.sent.length === 1 && /YFC could not start/.test(c.sent[0]) && /No YouTube tab/.test(c.sent[0]), "failed model start reports the reason into the chat");

  // 9. manual button: derive start
  c = makeChat();
  await c.run();
  c.w.document.querySelector(".yfcr-pill").click();
  c.w.document.querySelector(".yfcr-wide").click();
  await sleep(600);
  assert(c.sent.length === 1 && /Work out MY INTERESTS/.test(c.sent[0]), "'Start from this chat's interests' button sends the derive bootstrap");

  // 10. keep watching: timed re-checks, draft guard, stop after the cap
  c = makeChat({ settings: { watchIntervalMin: 2, watchMaxCycles: 2 } });
  c.w.YFCR_WATCH_INTERVAL_MS = 400; c.w.YFCR_RETRY_MS = 150;
  await c.run();
  c.w.document.querySelector(".yfcr-pill").click();
  c.w.document.querySelector(".yfcr-go").click();
  await sleep(500);
  assert(/KEEP WATCHING/.test(c.sent[0]) && /every 2 minutes/.test(c.sent[0]) && /searchVideos/.test(c.sent[0]), "start bootstrap includes watch + discovery sections");
  const tok = /Session token: (yfc-\w+)/.exec(c.sent[0])[1];
  await sleep(700);
  assert(!c.sent.some((m) => /^YFC_TICK/.test(m)), "no re-check is scheduled before the model has replied");
  c.say("assistant", `{"yfc":"${tok}","id":"c1","method":"getFeed","params":{"limit":30}}`);
  await sleep(500);
  assert(c.sent.length === 2 && /YFC_RESULT/.test(c.sent[1]), "model call still relayed in watch mode");
  c.composer.textContent = "half-typed draft";
  c.say("assistant", "Removed 1 video. Worth watching: https://www.youtube.com/watch?v=abc");
  await sleep(1000);
  assert(!c.sent.some((m) => /^YFC_TICK/.test(m)), "re-check waits while you have a draft in the message box");
  c.composer.textContent = "";
  await sleep(700);
  const tick1 = c.sent.find((m) => /^YFC_TICK/.test(m));
  assert(tick1 && /"cycle":1,"of":2/.test(tick1) && /"refresh":true/.test(tick1), "first timed re-check sent after the model finished");
  c.say("assistant", "No changes.");
  await sleep(1100);
  assert(c.sent.some((m) => /"cycle":2,"of":2/.test(m)), "second re-check sent");
  c.say("assistant", "No changes.");
  await sleep(900);
  assert(c.sent.filter((m) => /^YFC_TICK/.test(m)).length === 2, "no third re-check beyond the cap");
  assert(c.w.sessionStorage.getItem("yfcr.session") === null && /Watch finished/.test(c.w.document.querySelector(".yfcr-status").textContent), "session ends when the re-check cap is reached");

  // 11. watch disabled / discovery disabled
  c = makeChat({ settings: { watchEnabled: false, discoveryEnabled: false } });
  await c.run();
  c.w.document.querySelector(".yfcr-pill").click();
  c.w.document.querySelector(".yfcr-go").click();
  await sleep(500);
  assert(!/KEEP WATCHING|searchVideos/.test(c.sent[0]), "settings can switch off watch and discovery");

  // 12. scheduled start link: valid token starts a session, invalid does not, hash is cleaned
  c = makeChat({ url: "https://chatgpt.com/#yfc-start=0123456789abcdef01234567", claim: { ok: true, derive: true } });
  await c.run(); await sleep(700);
  assert(c.calls[0].type === "yfc-claim-start" && c.calls[0].nonce === "0123456789abcdef01234567", "the start token is sent to the background worker for validation");
  assert(c.sent.length === 1 && /Work out MY INTERESTS/.test(c.sent[0]), "a valid scheduled start sends the bootstrap (derive flag honoured)");
  assert(c.w.location.hash === "", "the one-time link is removed from the address");
  c = makeChat({ url: "https://chatgpt.com/#yfc-start=0123456789abcdef01234567", claim: { ok: false, error: "invalid_or_expired" } });
  await c.run(); await sleep(500);
  assert(c.sent.length === 0 && /refused/.test(c.w.document.querySelector(".yfcr-status").textContent), "a refused token starts nothing and says so");
  c = makeChat({ url: "https://chatgpt.com/#yfc-start=not-a-token" });
  await c.run(); await sleep(300);
  assert(c.calls.length === 0 && c.sent.length === 0, "a malformed token is ignored without contacting the extension");

  console.log("done");
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
