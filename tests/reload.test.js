// A page reload must never replay tool calls that already ran (calls move real YouTube feedback).
const { makeChat, sleep } = require("./helpers/chat");
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exitCode = 1; } else console.log("ok  :", m); };
const userSends = (c) => c.composer.dispatchEvent(new c.w.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

(async () => {
  // Session 1: run a real call, then capture exactly what was persisted in the tab.
  let c = makeChat();
  await c.run();
  c.w.document.querySelector(".yfcr-pill").click();
  c.w.document.querySelector(".yfcr-go").click();
  await sleep(500);
  const token = /Session token: (yfc-\w+)/.exec(c.sent[0])[1];
  const call = `{"yfc":"${token}","id":"c1","method":"applyActions","params":{"actions":[{"id":"v1"}]}}`;
  c.say("assistant", `Removing one video.\n${call}`);
  await sleep(700);
  assert(c.calls.filter((m) => m.method === "applyActions").length === 1, "the call runs once in the original page");
  const persisted = JSON.parse(c.w.sessionStorage.getItem("yfcr.session"));
  assert(persisted.token === token && persisted.done.length === 1, "the finished call is persisted in the tab's sessionStorage");

  // Session 2: a brand-new page (a reload) that shows the same conversation and the same stored session.
  const reloaded = makeChat({
    seedSession: persisted,
    preload: ({ say }) => { say("user", "start"); say("assistant", `Removing one video.\n${call}`); }
  });
  await reloaded.run();
  await sleep(900);
  assert(reloaded.calls.length === 0 && reloaded.sent.length === 0, "after a reload the same call is not replayed");
  assert(/resumed/i.test(reloaded.w.document.querySelector(".yfcr-status").textContent), "the session is resumed");

  // ...but a genuinely new call from the model in the reloaded page does run.
  reloaded.say("assistant", `{"yfc":"${token}","id":"c2","method":"getStatus","params":{}}`);
  await sleep(900);
  assert(reloaded.calls.filter((m) => m.method === "getStatus").length === 1, "a new call after the reload still runs");

  // An expired stored session is discarded.
  const stale = makeChat({ seedSession: { ...persisted, startedAt: Date.now() - 7 * 3600 * 1000 } });
  await stale.run();
  assert(/Idle/.test(stale.w.document.querySelector(".yfcr-status").textContent), "a session older than 6 hours is not resumed");

  console.log("done");
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
