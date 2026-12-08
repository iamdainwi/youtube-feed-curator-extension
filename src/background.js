// Service worker:
//  - opens the options page
//  - relays tool calls from chat tabs to the user's YouTube tab
//  - runs the optional daily schedule (alarms)
//  - registers the relay on extra chat sites the user enabled
importScripts("defaults.js");

const { sanitize, CHAT_URLS } = globalThis.YFC_SHARED;

const BUILTIN_CHAT_ORIGINS = [
  "https://claude.ai",
  "https://claude.com",
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://gemini.google.com"
];
const METHODS = new Set(["getProfile", "setProfile", "searchVideos", "getFeed", "applyActions", "getStatus", "getLog"]);
const RELAY_FILES = ["src/defaults.js", "src/protocol.js", "src/pill.js", "src/relay/adapters.js", "src/relay/relay.js"];
const ALARM = "yfc-daily";
const NONCE_TTL_MS = 5 * 60 * 1000;
const CATCH_UP_MS = 6 * 3600 * 1000; // run a missed schedule at startup if it was due within this long

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const originOf = (url) => { try { return new URL(url).origin; } catch (_) { return ""; } };
const pathOf = (url) => { try { return new URL(url).pathname; } catch (_) { return ""; } };
const surfaceMatches = (url, surface) => {
  const path = pathOf(url);
  return surface === "watch" ? path === "/watch" : surface === "search" ? path === "/results" : path === "/";
};

// ---------------------------------------------------------------- settings & chat origins
async function loadSettings() {
  const saved = await chrome.storage.local.get(["yfcSettings"]);
  return sanitize(saved.yfcSettings);
}
async function extraOrigins() {
  const saved = await chrome.storage.local.get(["yfcExtraChatOrigins"]);
  return Array.isArray(saved.yfcExtraChatOrigins) ? saved.yfcExtraChatOrigins : [];
}
async function isChatOrigin(url) {
  const origin = originOf(url);
  return !!origin && (BUILTIN_CHAT_ORIGINS.includes(origin) || (await extraOrigins()).includes(origin));
}

// ---------------------------------------------------------------- YouTube tab helpers
async function waitForYouTube(tab, { home = true } = {}) {
  for (let i = 0; i < 30; i += 1) {
    try {
      const status = await chrome.tabs.sendMessage(tab.id, { type: "yfc-api", method: "getStatus", params: {} });
      if (status?.ok && (!home || status.onHome)) return true;
    } catch (_) { /* content script not attached yet */ }
    await wait(500);
  }
  return false;
}

// Reload (or navigate to) YouTube Home and wait until the extension's content script answers.
async function refreshHome(tab) {
  await new Promise((resolve) => {
    const finish = () => { chrome.tabs.onUpdated.removeListener(onUpdated); clearTimeout(timer); resolve(); };
    const onUpdated = (tabId, info) => { if (tabId === tab.id && info.status === "complete") finish(); };
    const timer = setTimeout(finish, 20000);
    chrome.tabs.onUpdated.addListener(onUpdated);
    if (pathOf(tab.url) === "/") chrome.tabs.reload(tab.id);
    else chrome.tabs.update(tab.id, { url: "https://www.youtube.com/" });
  });
  return waitForYouTube(tab);
}

async function relayCall(message, sender) {
  if (!(await isChatOrigin(sender.url || sender.tab?.url || ""))) {
    return { ok: false, error: "origin_not_allowed", message: "Relay calls are only accepted from supported chat sites." };
  }
  if (!METHODS.has(message.method)) {
    return { ok: false, error: "unknown_method", message: `Unknown method “${String(message.method)}”.` };
  }

  const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
  if (!tabs.length) {
    return { ok: false, error: "no_youtube_tab", message: "No YouTube tab is open. Open https://www.youtube.com/ (ideally in its own window) and retry." };
  }
  const params = message.params && typeof message.params === "object" ? { ...message.params } : {};
  // Prefer a tab on the requested kind of page (home by default, or watch / search).
  const wanted = ["home", "watch", "search"].includes(params.surface) ? params.surface : "home";
  const tab = tabs.find((t) => surfaceMatches(t.url, wanted)) || tabs.find((t) => surfaceMatches(t.url, "home")) || tabs[0];
  delete params.surface;

  if (message.method === "getFeed" && params.compact === undefined) params.compact = true; // keep chat messages small
  if (message.method === "getFeed" && params.refresh === true) {
    if (!(await refreshHome(tab))) {
      return { ok: false, error: "refresh_failed", message: "YouTube Home did not reload in time. Check the YouTube tab and retry." };
    }
  }
  delete params.refresh;

  try {
    const result = await chrome.tabs.sendMessage(tab.id, { type: "yfc-api", method: message.method, params });
    return { ok: true, result };
  } catch (_) {
    return { ok: false, error: "youtube_tab_unreachable", message: "The YouTube tab did not respond. Reload it so the extension can attach, then retry." };
  }
}

// ---------------------------------------------------------------- daily schedule
function nextRunAt(hhmm, now = new Date()) {
  const [h, m] = hhmm.split(":").map(Number);
  const when = new Date(now);
  when.setHours(h, m, 0, 0);
  if (when.getTime() <= now.getTime()) when.setDate(when.getDate() + 1);
  return when.getTime();
}
// The most recent scheduled time that is already in the past.
function lastDueAt(hhmm, now = new Date()) {
  return nextRunAt(hhmm, now) - 24 * 3600 * 1000;
}

async function syncAlarm() {
  const settings = await loadSettings();
  await chrome.alarms.clear(ALARM);
  if (settings.scheduleEnabled) chrome.alarms.create(ALARM, { when: nextRunAt(settings.scheduleTime) });
}

function randomNonce() {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, "0")).join("");
}

async function runScheduled() {
  const settings = await loadSettings();
  if (!settings.scheduleEnabled) return { ok: false, error: "schedule_disabled" };
  await chrome.storage.local.set({ yfcScheduleLastRun: Date.now() });

  // 1. A YouTube Home tab in its own (unfocused) window, unless one is already open.
  const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
  let tab = tabs.find((t) => surfaceMatches(t.url, "home")) || tabs[0];
  if (!tab) {
    const created = await chrome.windows.create({ url: "https://www.youtube.com/", focused: false });
    tab = created.tabs?.[0] || (await chrome.tabs.query({ url: "https://www.youtube.com/*" }))[0];
  } else if (!surfaceMatches(tab.url, "home")) {
    chrome.tabs.update(tab.id, { url: "https://www.youtube.com/" });
  }
  if (!tab || !(await waitForYouTube(tab))) return { ok: false, error: "youtube_not_ready" };

  // 2. A new chat in its own window, started through a one-time token so that no web page can
  //    start a session by linking to "#yfc-start".
  const nonce = randomNonce();
  await chrome.storage.local.set({ yfcStartNonce: { nonce, derive: settings.scheduleDerive, expires: Date.now() + NONCE_TTL_MS } });
  await chrome.windows.create({ url: `${CHAT_URLS[settings.scheduleChat]}#yfc-start=${nonce}`, focused: false });
  return { ok: true };
}

async function claimStart(message, sender) {
  if (!(await isChatOrigin(sender.url || sender.tab?.url || ""))) return { ok: false, error: "origin_not_allowed" };
  const saved = await chrome.storage.local.get(["yfcStartNonce"]);
  const entry = saved.yfcStartNonce;
  if (!entry || typeof message.nonce !== "string" || entry.nonce !== message.nonce || Date.now() > entry.expires) {
    return { ok: false, error: "invalid_or_expired" };
  }
  await chrome.storage.local.remove("yfcStartNonce"); // single use
  return { ok: true, derive: !!entry.derive };
}

async function catchUp() {
  const settings = await loadSettings();
  if (!settings.scheduleEnabled) return;
  const saved = await chrome.storage.local.get(["yfcScheduleLastRun"]);
  const due = lastDueAt(settings.scheduleTime);
  const now = Date.now();
  if ((saved.yfcScheduleLastRun || 0) < due && now - due < CATCH_UP_MS) await runScheduled();
}

// ---------------------------------------------------------------- extra chat sites
const scriptId = (origin) => `yfc-relay-${new URL(origin).hostname}`;

function validOrigin(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.origin !== value) return false;
    if (/(^|\.)youtube\.com$/.test(url.hostname) || BUILTIN_CHAT_ORIGINS.includes(url.origin)) return false;
    return url.hostname.includes(".");
  } catch (_) { return false; }
}

async function registerSite(origin) {
  const id = scriptId(origin);
  const existing = await chrome.scripting.getRegisteredContentScripts({ ids: [id] });
  if (existing.length) return;
  await chrome.scripting.registerContentScripts([{
    id, matches: [`${origin}/*`], js: RELAY_FILES, css: ["relay.css"], runAt: "document_idle", persistAcrossSessions: true
  }]);
}

async function addChatSite(origin) {
  if (!validOrigin(origin)) return { ok: false, error: "invalid_origin", message: "Use an https:// address such as https://chat.example.com" };
  if (!(await chrome.permissions.contains({ origins: [`${origin}/*`] }))) {
    return { ok: false, error: "permission_missing", message: "Grant the site permission first." };
  }
  const list = await extraOrigins();
  if (!list.includes(origin)) await chrome.storage.local.set({ yfcExtraChatOrigins: [...list, origin] });
  await registerSite(origin);
  return { ok: true };
}

async function removeChatSite(origin) {
  const list = await extraOrigins();
  await chrome.storage.local.set({ yfcExtraChatOrigins: list.filter((o) => o !== origin) });
  try { await chrome.scripting.unregisterContentScripts({ ids: [scriptId(origin)] }); } catch (_) {}
  return { ok: true };
}

async function restoreSites() {
  for (const origin of await extraOrigins()) {
    try { await registerSite(origin); } catch (_) {}
  }
}

// ---------------------------------------------------------------- wiring
chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  const fromOptions = (sender.url || "").startsWith(chrome.runtime.getURL("options.html"));
  const reply = (promise) => {
    promise.then(sendResponse, (error) => sendResponse({ ok: false, error: "failed", message: String(error?.message || error) }));
    return true; // async response
  };

  switch (message?.type) {
    case "yfc-open-options":
      chrome.runtime.openOptionsPage();
      sendResponse({ ok: true });
      return;
    case "yfc-relay-call": return reply(relayCall(message, sender));
    case "yfc-claim-start": return reply(claimStart(message, sender));
    case "yfc-add-chat-site": return fromOptions ? reply(addChatSite(String(message.origin || ""))) : undefined;
    case "yfc-remove-chat-site": return fromOptions ? reply(removeChatSite(String(message.origin || ""))) : undefined;
    case "yfc-run-schedule-now": return fromOptions ? reply(runScheduled()) : undefined;
    default:
  }
});

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== ALARM) return;
  runScheduled().catch(() => {}).finally(() => syncAlarm());
});
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === "local" && changes.yfcSettings) syncAlarm();
});
chrome.runtime.onInstalled.addListener(() => { syncAlarm(); restoreSites(); });
chrome.runtime.onStartup.addListener(() => { syncAlarm().then(catchUp); restoreSites(); });

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
