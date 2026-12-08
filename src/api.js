// The agent-facing API (isolated world). Exposed to pages by bridge.js ->
// page-api.js as window.ytFeedCurator and as WebMCP tools. Every method
// returns plain JSON.
(() => {
  "use strict";

  const YFC = globalThis.YFC;
  const S = YFC.scraper;
  const YFC_PROTOCOL = globalThis.YFC_PROTOCOL;

  const INSTRUCTIONS = [
    "1. getProfile() — read the user's interest profile (free text) and the limits. setProfile({profile}) saves a new one (the old one is backed up).",
    "2. getFeed({ limit, scroll }) — load Home recommendations. Judge each card against the profile yourself; keywordHint is only a weak fallback signal.",
    "3. applyActions([{ id, action }], { dryRun }) — action is 'not_interested' (this video) or 'dont_recommend_channel'. Prefer not_interested unless the whole channel is clearly unwanted.",
    "4. Check each result's status/verified fields; getLog() shows history. Respect remainingThisHour and the per-call cap.",
    "Be conservative: only act on cards that clearly conflict with the profile, and run a dryRun first for large batches."
  ].join("\n");

  const clamp = (value, fallback, min, max) => {
    const n = Number(value);
    return Number.isFinite(n) ? Math.min(max, Math.max(min, Math.round(n))) : fallback;
  };
  const publicCard = (record) => ({ ...record });
  const limits = () => ({
    maxPerCall: YFC.settings.maxPerCall,
    maxPerHour: YFC.settings.maxPerHour,
    remainingThisHour: YFC.remainingThisHour(),
    actionDelayMs: YFC.settings.actionDelayMs
  });
  const unsupportedPage = () => ({
    ok: false,
    error: "unsupported_page",
    message: "Open https://www.youtube.com/ (Home), a video page (sidebar recommendations) or a search results page first.",
    url: location.href
  });

  // Mirror the scan into the panel and into a JSON block for DOM-only agents.
  function setCandidates(cards) {
    YFC.state.candidates = cards.map((card) => ({
      ...card,
      action: "not_interested",
      selected: false,
      resultMessage: "",
      resultOk: false
    }));
    YFC.state.lastScanAt = Date.now();
    const root = YFC.getRoot();
    let block = document.getElementById("yfc-feed-data");
    if (!block) {
      block = document.createElement("script");
      block.type = "application/json";
      block.id = "yfc-feed-data";
      root.appendChild(block);
    }
    block.textContent = JSON.stringify({
      scannedAt: new Date(YFC.state.lastScanAt).toISOString(),
      url: location.href,
      cards: cards.map(publicCard)
    });
    YFC.emit("candidates");
  }

  async function getProfile() {
    const s = YFC.settings;
    return {
      ok: true,
      version: YFC.VERSION,
      profile: s.profile,
      keywordFallback: { priorityTopics: s.priorityTopics, avoidTopics: s.avoidTopics },
      hideShortsLocally: s.hideShortsLocally,
      agentControl: s.agentControl,
      actions: Object.fromEntries(Object.entries(YFC.actions.ACTIONS).map(([key, spec]) => [key, spec.label])),
      limits: limits(),
      instructions: INSTRUCTIONS
    };
  }

  async function searchVideos(params = {}) {
    const raw = Array.isArray(params.queries) ? params.queries : [params.query];
    const queries = raw.filter((q) => typeof q === "string" && q.trim()).map((q) => q.trim().slice(0, 120)).slice(0, 5);
    if (!queries.length) {
      return { ok: false, error: "invalid_request", message: "Provide queries: an array of 1-5 search strings (or query: string)." };
    }
    const period = Object.prototype.hasOwnProperty.call(YFC.search.PERIODS, params.period) ? params.period : "week";
    const limit = clamp(params.limit, 8, 1, 30);
    const groups = await YFC.search.search({ queries, period, limit });
    const total = groups.reduce((n, g) => n + g.count, 0);
    return {
      ok: true,
      period,
      total,
      groups,
      note: total ? "Read-only search results. Judge them against the user's interests; nothing was played, liked or subscribed to." : "No results could be read; YouTube may have changed its page or the queries were too narrow."
    };
  }

  async function setProfile(params = {}) {
    if (!YFC.settings.agentControl) {
      return { ok: false, error: "agent_control_disabled", message: "Agent control is switched off in the extension settings, so the profile cannot be changed by an agent." };
    }
    const profile = typeof params.profile === "string" ? params.profile.trim() : "";
    if (profile.length < 20) {
      return { ok: false, error: "invalid_profile", message: "profile must be descriptive text (at least 20 characters): what the user wants more of and what to avoid." };
    }
    const patch = { profile: profile.slice(0, 4000), profileBackup: YFC.settings.profile };
    for (const key of ["priorityTopics", "avoidTopics"]) {
      if (Array.isArray(params[key])) patch[key] = params[key].filter((x) => typeof x === "string");
    }
    await YFC.saveSettings(patch);
    YFC.appendLog({
      t: Date.now(), source: "api", id: "profile", title: "Interest profile updated", channel: "",
      action: "set_profile", status: "applied", reason: "profile_saved", clicked: false, verified: true,
      dryRun: false, message: `Interest profile saved by an agent (${YFC.settings.profile.length} characters). The previous one is kept as a backup in settings.`
    });
    return { ok: true, saved: true, profile: YFC.settings.profile, previousProfileBackedUp: true };
  }

  async function getFeed(params = {}) {
    const surface = S.surfaceOf();
    if (!surface) return unsupportedPage();
    if (YFC.state.scanning) return { ok: false, error: "busy", message: "A scan is already running; retry shortly." };
    const limit = clamp(params.limit, 20, 1, 100);
    const viewportOnly = params.viewportOnly === true;
    const scroll = params.scroll !== false && !viewportOnly;
    const includeShorts = params.includeShorts === true;

    YFC.state.scanning = true;
    YFC.emit("busy");
    try {
      const { cards, matchingLinks, scrolled } = await S.loadCards({ limit, scroll, viewportOnly, includeShorts });
      const filtered = (includeShorts ? cards : cards.filter((c) => !c.isShort)).slice(0, limit);
      setCandidates(filtered);
      const notes = [];
      if (!filtered.length && matchingLinks) {
        notes.push("Video links were found but YouTube's card containers were not recognised; scroll once and retry.");
      }
      if (!filtered.length && !matchingLinks) notes.push("No video cards found yet; the feed may still be loading. Retry in a moment.");
      if (filtered.length < limit && scroll) notes.push("Fewer cards than requested were available after scrolling.");
      const untitled = filtered.filter((c) => !c.titleAvailable).length;
      if (untitled) notes.push(`${untitled} card(s) have no readable title; do not act on them.`);
      return {
        ok: true,
        url: location.href,
        surface,
        count: filtered.length,
        requested: limit,
        scrolled,
        limits: limits(),
        notes,
        cards: filtered.map(params.compact === true ? YFC_PROTOCOL.compactCard : publicCard)
      };
    } finally {
      YFC.state.scanning = false;
      YFC.emit("busy");
    }
  }

  async function applyActions(params = {}) {
    const actions = Array.isArray(params) ? params : params.actions;
    return YFC.actions.applyActions(actions, { dryRun: params.dryRun === true, source: "api" });
  }

  async function getStatus() {
    return {
      ok: true,
      version: YFC.VERSION,
      url: location.href,
      onHome: location.pathname === "/",
      surface: S.surfaceOf(),
      busy: YFC.state.busy,
      scanning: YFC.state.scanning,
      agentControl: YFC.settings.agentControl,
      lastScanAt: YFC.state.lastScanAt ? new Date(YFC.state.lastScanAt).toISOString() : null,
      cachedCards: YFC.state.candidates.length,
      limits: limits()
    };
  }

  async function getLog(params = {}) {
    const limit = clamp(params.limit, 20, 1, 100);
    return {
      ok: true,
      entries: YFC.logEntries.slice(-limit).reverse().map((e) => ({ ...e, time: new Date(e.t).toISOString() }))
    };
  }

  YFC.api = { getProfile, setProfile, searchVideos, getFeed, applyActions, getStatus, getLog, INSTRUCTIONS };
})();
