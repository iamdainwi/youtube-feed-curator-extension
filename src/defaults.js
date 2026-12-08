// Shared by the content scripts and the options page.
// Exposes globalThis.YFC_SHARED = { DEFAULTS, sanitize }.
(() => {
  "use strict";

  const DEFAULTS = {
    // Free-text interest profile. The agent's own LLM reads this and decides.
    profile:
      "I want a feed focused on technology, software engineering, AI and machine learning, business, " +
      "finance, economics, science, geopolitics, career development, Japanese / language learning and " +
      "genuinely useful education. I want to avoid clickbait, sensationalism, celebrity gossip, " +
      "reaction and prank videos, irrelevant gaming, repetitive entertainment and low-quality Shorts.",
    // Keyword lists: only a fallback hint (keywordHint) for the agent, never the primary classifier.
    priorityTopics: [
      "technology", "software engineering", "programming", "coding", "javascript", "typescript", "python",
      "backend", "frontend", "system design", "computer science", "artificial intelligence", "ai", "machine learning",
      "deep learning", "business", "finance", "investing", "economics", "science", "research", "geopolitics",
      "career development", "career", "japanese", "language learning", "education", "tutorial", "explained"
    ],
    avoidTopics: [
      "celebrity gossip", "gossip", "reaction", "prank", "gameplay", "gaming", "clickbait", "shocking",
      "you won't believe", "you wont believe", "gone wrong", "exposed", "insane", "must watch", "sensational"
    ],
    hideShortsLocally: true,
    // Guardrails for agent-driven actions.
    agentControl: true,   // allow applyActions() through the page API
    maxPerCall: 10,       // max actions processed per applyActions() call
    maxPerHour: 40,       // max menu actions per rolling hour (all sources)
    actionDelayMs: 600,   // pause between actions
    // Chat relay (claude.ai / chatgpt.com / gemini.google.com).
    relayEnabled: true,   // watch chat pages for tool calls from the model
    relayAutoSend: true,  // also press send, so the loop needs no clicks
    relayModelStart: true, // let the model start a session by writing a line "YFC_START"
    profileBackup: "",    // previous profile, kept when an agent overwrites it (setProfile)
    // Keep curating while a relay session is running.
    watchEnabled: true,    // re-check the feed on a timer during a session
    watchIntervalMin: 10,  // minutes between re-checks
    watchMaxCycles: 12,    // re-checks per session, then the session ends
    discoveryEnabled: true, // also let the model search YouTube and list new videos you may like
    // Daily scheduled run (needs the browser to be running).
    scheduleEnabled: false,
    scheduleTime: "09:00",   // local time, HH:MM
    scheduleChat: "chatgpt", // key of CHAT_URLS
    scheduleDerive: false    // derive interests from the chat instead of using the saved profile
  };

  // New-chat pages used by the scheduled run.
  const CHAT_URLS = {
    claude: "https://claude.ai/new",
    chatgpt: "https://chatgpt.com/",
    gemini: "https://gemini.google.com/app"
  };

  const list = (value, fallback) => {
    if (!Array.isArray(value)) return fallback;
    const seen = new Set();
    const out = [];
    for (const item of value) {
      const text = String(item ?? "").trim();
      const key = text.toLowerCase();
      if (text && !seen.has(key)) { seen.add(key); out.push(text); }
    }
    return out.slice(0, 500);
  };
  const num = (value, fallback, min, max) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  const bool = (value, fallback) => (typeof value === "boolean" ? value : fallback);

  function sanitize(saved) {
    const s = saved && typeof saved === "object" ? saved : {};
    return {
      profile: typeof s.profile === "string" ? s.profile.slice(0, 4000) : DEFAULTS.profile,
      priorityTopics: list(s.priorityTopics, DEFAULTS.priorityTopics.slice()),
      avoidTopics: list(s.avoidTopics, DEFAULTS.avoidTopics.slice()),
      hideShortsLocally: bool(s.hideShortsLocally, DEFAULTS.hideShortsLocally),
      agentControl: bool(s.agentControl, DEFAULTS.agentControl),
      maxPerCall: num(s.maxPerCall, DEFAULTS.maxPerCall, 1, 50),
      maxPerHour: num(s.maxPerHour, DEFAULTS.maxPerHour, 1, 500),
      actionDelayMs: num(s.actionDelayMs, DEFAULTS.actionDelayMs, 200, 5000),
      relayEnabled: bool(s.relayEnabled, DEFAULTS.relayEnabled),
      relayAutoSend: bool(s.relayAutoSend, DEFAULTS.relayAutoSend),
      relayModelStart: bool(s.relayModelStart, DEFAULTS.relayModelStart),
      profileBackup: typeof s.profileBackup === "string" ? s.profileBackup.slice(0, 4000) : "",
      watchEnabled: bool(s.watchEnabled, DEFAULTS.watchEnabled),
      watchIntervalMin: num(s.watchIntervalMin, DEFAULTS.watchIntervalMin, 2, 180),
      watchMaxCycles: num(s.watchMaxCycles, DEFAULTS.watchMaxCycles, 1, 48),
      discoveryEnabled: bool(s.discoveryEnabled, DEFAULTS.discoveryEnabled),
      scheduleEnabled: bool(s.scheduleEnabled, DEFAULTS.scheduleEnabled),
      scheduleTime: typeof s.scheduleTime === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(s.scheduleTime) ? s.scheduleTime : DEFAULTS.scheduleTime,
      scheduleChat: Object.prototype.hasOwnProperty.call(CHAT_URLS, s.scheduleChat) ? s.scheduleChat : DEFAULTS.scheduleChat,
      scheduleDerive: bool(s.scheduleDerive, DEFAULTS.scheduleDerive)
    };
  }

  globalThis.YFC_SHARED = Object.freeze({ DEFAULTS: Object.freeze(DEFAULTS), sanitize, CHAT_URLS: Object.freeze(CHAT_URLS) });
})();
