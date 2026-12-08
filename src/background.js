// Service worker: opens the options page, and relays tool calls from chat tabs
// (claude.ai / chatgpt.com / gemini.google.com) to the user's YouTube tab.
const CHAT_ORIGINS = new Set([
  "https://claude.ai",
  "https://claude.com",
  "https://chatgpt.com",
  "https://chat.openai.com",
  "https://gemini.google.com"
]);
const METHODS = new Set(["getProfile", "setProfile", "searchVideos", "getFeed", "applyActions", "getStatus", "getLog"]);

const originOf = (url) => { try { return new URL(url).origin; } catch (_) { return ""; } };
const pathOf = (url) => { try { return new URL(url).pathname; } catch (_) { return ""; } };

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  for (let i = 0; i < 24; i += 1) {
    try {
      const status = await chrome.tabs.sendMessage(tab.id, { type: "yfc-api", method: "getStatus", params: {} });
      if (status?.ok && status.onHome) return true;
    } catch (_) { /* content script not attached yet */ }
    await wait(500);
  }
  return false;
}

async function relayCall(message, sender) {
  if (!CHAT_ORIGINS.has(originOf(sender.url || sender.tab?.url || ""))) {
    return { ok: false, error: "origin_not_allowed", message: "Relay calls are only accepted from supported chat sites." };
  }
  if (!METHODS.has(message.method)) {
    return { ok: false, error: "unknown_method", message: `Unknown method “${String(message.method)}”.` };
  }

  const tabs = await chrome.tabs.query({ url: "https://www.youtube.com/*" });
  if (!tabs.length) {
    return { ok: false, error: "no_youtube_tab", message: "No YouTube tab is open. Open https://www.youtube.com/ (ideally in its own window) and retry." };
  }
  const tab = tabs.find((t) => pathOf(t.url) === "/") || tabs[0];

  const params = message.params && typeof message.params === "object" ? { ...message.params } : {};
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

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id) return;
  if (message?.type === "yfc-open-options") {
    chrome.runtime.openOptionsPage();
    sendResponse({ ok: true });
    return;
  }
  if (message?.type === "yfc-relay-call") {
    relayCall(message, sender).then(sendResponse, (error) =>
      sendResponse({ ok: false, error: "relay_failed", message: String(error?.message || error) }));
    return true; // async response
  }
});

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());
