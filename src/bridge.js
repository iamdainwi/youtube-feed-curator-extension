// Relays window.postMessage requests from the MAIN-world page-api.js to
// YFC.api (isolated world) and posts the JSON result back.
(() => {
  "use strict";

  const YFC = globalThis.YFC;
  const METHODS = new Set(["getProfile", "setProfile", "searchVideos", "getFeed", "applyActions", "getStatus", "getLog"]);

  const post = (message) =>
    window.postMessage({ source: "yfc-ext", version: YFC.VERSION, ...message }, location.origin);

  window.addEventListener("message", async (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== "yfc-page") return;

    if (msg.type === "ping") {
      post({ type: "pong" });
      return;
    }
    if (msg.type !== "call") return;

    if (!METHODS.has(msg.method)) {
      post({ type: "result", id: msg.id, ok: false, error: `Unknown method: ${String(msg.method)}` });
      return;
    }
    try {
      await YFC.ready;
      const result = await YFC.api[msg.method](msg.params && typeof msg.params === "object" ? msg.params : {});
      post({ type: "result", id: msg.id, ok: true, result });
    } catch (error) {
      post({ type: "result", id: msg.id, ok: false, error: String(error?.message || error) });
    }
  });

  // Calls relayed from a chat tab (claude.ai / chatgpt.com / gemini) by the background worker.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || message?.type !== "yfc-api") return;
    if (!METHODS.has(message.method)) {
      sendResponse({ ok: false, error: "unknown_method" });
      return;
    }
    const params = message.params && typeof message.params === "object" ? message.params : {};
    YFC.ready
      .then(() => YFC.api[message.method](params))
      .then(sendResponse, (error) => sendResponse({ ok: false, error: String(error?.message || error) }));
    return true; // async response
  });

  post({ type: "pong" });
})();
