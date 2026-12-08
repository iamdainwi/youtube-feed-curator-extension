// Background worker: daily schedule, one-time start token, extra chat sites, surface-aware tab choice.
const { makeBackground } = require("./helpers/background");
const assert = (c, m) => { if (!c) { console.error("FAIL:", m); process.exitCode = 1; } else console.log("ok  :", m); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const hhmm = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const MIN = 60000;
const chat = { id: "me", url: "https://chatgpt.com/c/1" };
const options = { id: "me", url: "chrome-extension://me/options.html" };

(async () => {
  // ---------- alarm scheduling ----------
  let bg = makeBackground();
  await bg.settings({ scheduleEnabled: true, scheduleTime: hhmm(new Date(Date.now() + 10 * MIN)), scheduleChat: "claude" });
  await sleep(40);
  let alarm = bg.s.alarms["yfc-daily"];
  assert(alarm && alarm.when - Date.now() > 8 * MIN && alarm.when - Date.now() < 11 * MIN, "alarm is set for the next occurrence of the chosen time (today)");
  await bg.settings({ scheduleEnabled: true, scheduleTime: hhmm(new Date(Date.now() - 10 * MIN)) });
  await sleep(40);
  alarm = bg.s.alarms["yfc-daily"];
  assert(alarm.when - Date.now() > 23 * 60 * MIN && alarm.when - Date.now() < 24 * 60 * MIN, "a time that already passed today schedules tomorrow");
  await bg.settings({ scheduleEnabled: false });
  await sleep(40);
  assert(!bg.s.alarms["yfc-daily"], "disabling the schedule clears the alarm");
  await bg.settings({ scheduleTime: "25:99", scheduleEnabled: true });
  await sleep(40);
  assert(bg.s.alarms["yfc-daily"], "an invalid time falls back to the default instead of breaking");

  // ---------- a scheduled run ----------
  bg = makeBackground();
  bg.s.store.yfcSettings = { scheduleEnabled: true, scheduleTime: "09:00", scheduleChat: "chatgpt", scheduleDerive: true };
  bg.s.listeners.alarm({ name: "yfc-daily" });
  await sleep(250);
  assert(bg.s.windows.length === 2 && bg.s.windows[0].url === "https://www.youtube.com/" && bg.s.windows[0].focused === false, "run opens YouTube Home in its own unfocused window");
  const chatUrl = bg.s.windows[1].url;
  const nonce = /^https:\/\/chatgpt\.com\/#yfc-start=([0-9a-f]{24})$/.exec(chatUrl)?.[1];
  assert(!!nonce && bg.s.windows[1].focused === false, "run opens a new chat in its own window with a one-time token");
  assert(bg.s.alarms["yfc-daily"] && bg.s.store.yfcScheduleLastRun > 0, "next day's alarm is armed and the run is recorded");

  assert((await bg.call({ type: "yfc-claim-start", nonce: "0".repeat(24) }, chat)).error === "invalid_or_expired", "a wrong token is refused");
  assert((await bg.call({ type: "yfc-claim-start", nonce }, { id: "me", url: "https://evil.example/" })).error === "origin_not_allowed", "a token cannot be claimed from a non-chat page");
  const claimed = await bg.call({ type: "yfc-claim-start", nonce }, chat);
  assert(claimed.ok && claimed.derive === true, "the token is accepted from a chat page and carries the derive flag");
  assert((await bg.call({ type: "yfc-claim-start", nonce }, chat)).error === "invalid_or_expired", "the token is single-use");
  bg.s.store.yfcStartNonce = { nonce: "a".repeat(24), derive: false, expires: Date.now() - 1 };
  assert((await bg.call({ type: "yfc-claim-start", nonce: "a".repeat(24) }, chat)).error === "invalid_or_expired", "an expired token is refused");

  // YouTube already open on a video page: it is navigated to Home, no extra window
  bg = makeBackground();
  bg.s.store.yfcSettings = { scheduleEnabled: true };
  bg.s.tabs.push({ id: 5, url: "https://www.youtube.com/watch?v=x" });
  await bg.call({ type: "yfc-run-schedule-now" }, options);
  assert(bg.s.navigations.some(([id, url]) => id === 5 && url === "https://www.youtube.com/") && bg.s.windows.length === 1, "an open non-Home YouTube tab is reused and sent to Home");
  assert(bg.ignored({ type: "yfc-run-schedule-now" }, chat), "only the options page can trigger a run");
  bg = makeBackground();
  assert((await bg.call({ type: "yfc-run-schedule-now" }, options)).error === "schedule_disabled" && bg.s.windows.length === 0, "nothing runs while the schedule is disabled");

  // ---------- catch-up at browser start ----------
  bg = makeBackground();
  bg.s.store.yfcSettings = { scheduleEnabled: true, scheduleTime: hhmm(new Date(Date.now() - 60 * MIN)) };
  bg.s.listeners.startup();
  await sleep(300);
  assert(bg.s.windows.length === 2, "a run that was due an hour ago happens at browser startup");
  bg.s.listeners.startup();
  await sleep(300);
  assert(bg.s.windows.length === 2, "...but only once");
  bg = makeBackground();
  bg.s.store.yfcSettings = { scheduleEnabled: true, scheduleTime: hhmm(new Date(Date.now() - 8 * 60 * MIN)) };
  bg.s.listeners.startup();
  await sleep(300);
  assert(bg.s.windows.length === 0, "a run missed by more than 6 hours is skipped");

  // ---------- extra chat sites ----------
  bg = makeBackground();
  const origin = "https://www.perplexity.ai";
  assert(bg.ignored({ type: "yfc-add-chat-site", origin }, chat), "chat pages cannot add sites");
  assert((await bg.call({ type: "yfc-add-chat-site", origin }, options)).error === "permission_missing", "a site needs the browser permission first");
  for (const bad of ["http://chat.example.com", "https://www.youtube.com", "https://claude.ai", "https://chat.example.com/path", "not a url", "https://localhost"]) {
    assert((await bg.call({ type: "yfc-add-chat-site", origin: bad }, options)).error === "invalid_origin", `rejects ${bad}`);
  }
  bg.s.granted.add(`${origin}/*`);
  assert((await bg.call({ type: "yfc-add-chat-site", origin }, options)).ok, "a permitted site is accepted");
  const reg = bg.s.registered.get("yfc-relay-www.perplexity.ai");
  assert(reg && reg.matches[0] === `${origin}/*` && reg.js.includes("src/relay/relay.js") && reg.persistAcrossSessions, "the relay is registered persistently on that site");
  bg.s.tabs.push({ id: 2, url: "https://www.youtube.com/" });
  assert((await bg.call({ type: "yfc-relay-call", method: "getStatus" }, { id: "me", url: `${origin}/search/1` })).ok, "relay calls from the added site are accepted");
  bg.s.registered.clear();
  bg.s.listeners.startup();
  await sleep(100);
  assert(bg.s.registered.has("yfc-relay-www.perplexity.ai"), "registrations are restored at browser startup");
  await bg.call({ type: "yfc-remove-chat-site", origin }, options);
  assert(!bg.s.registered.size && (await bg.call({ type: "yfc-relay-call", method: "getStatus" }, { id: "me", url: `${origin}/` })).error === "origin_not_allowed", "removing a site unregisters it and refuses its calls");

  // ---------- surface-aware tab choice ----------
  bg = makeBackground();
  bg.s.tabs.push({ id: 1, url: "https://www.youtube.com/watch?v=a" }, { id: 2, url: "https://www.youtube.com/" }, { id: 3, url: "https://www.youtube.com/results?search_query=x" });
  const used = async (params) => { await bg.call({ type: "yfc-relay-call", method: "getFeed", params }, chat); return bg.s.sentToTabs.at(-1); };
  assert((await used({}))[0] === 2, "default surface is Home");
  assert((await used({ surface: "watch" }))[0] === 1, "surface=watch picks the video page tab");
  const last = await used({ surface: "search" });
  assert(last[0] === 3 && last[1].params.surface === undefined, "surface=search picks the results tab; the flag is not forwarded");
  bg.s.tabs.length = 0; bg.s.tabs.push({ id: 9, url: "https://www.youtube.com/watch?v=a" });
  assert((await used({ surface: "search" }))[0] === 9, "falls back to any YouTube tab when the wanted surface is not open");

  console.log("done");
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
