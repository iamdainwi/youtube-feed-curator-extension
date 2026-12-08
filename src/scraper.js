// Finds video cards on the YouTube Home feed and extracts structured data.
(() => {
  "use strict";

  const YFC = globalThis.YFC;
  const { norm, visible, inViewport, sleep } = YFC;

  // YouTube serves both classic ytd-* cards and newer yt-lockup cards. Scan
  // watch/shorts links rather than relying on legacy title IDs.
  const CARD_SELECTORS = [
    "ytd-rich-item-renderer", "ytd-rich-grid-media", "ytd-video-renderer",
    "ytd-grid-video-renderer", "ytd-compact-video-renderer", "ytd-rich-grid-slim-media",
    "yt-lockup-view-model", "ytd-reel-item-renderer", "ytm-shorts-lockup-view-model"
  ].join(",");
  const VIDEO_LINK_SELECTOR = "a[href*='/watch?v='], a[href*='/shorts/']";
  const NO_CHANNEL = "Channel not detected";
  const NO_TITLE = "Title unavailable — review manually";

  const inRoot = (node) => !!node.closest(`#${YFC.ROOT_ID}`);

  // Which kind of YouTube page this is: the Home feed, a watch page (sidebar
  // recommendations) or search results. Anything else is unsupported.
  function surfaceOf(pathname = location.pathname) {
    if (pathname === "/") return "home";
    if (pathname === "/watch") return "watch";
    if (pathname === "/results") return "search";
    return null;
  }
  // Only cards inside the relevant column count: never the playing video, comments or playlist panel.
  function scopeFor(surface) {
    if (surface === "watch") {
      return document.querySelector("ytd-watch-next-secondary-results-renderer") || document.querySelector("#secondary") || document;
    }
    if (surface === "search") return document.querySelector("ytd-search") || document.querySelector("#primary") || document;
    return document;
  }
  const currentVideoId = () => (surfaceOf() === "watch" ? new URLSearchParams(location.search).get("v") : null);
  const inScope = (anchor, scope, ownId, identity) =>
    (scope === document || scope.contains(anchor)) && !(ownId && identity.id === ownId);

  function getVideoIdentity(href) {
    try {
      const url = new URL(href, location.origin);
      if (url.pathname.startsWith("/shorts/")) {
        const id = url.pathname.split("/").filter(Boolean)[1];
        return id ? { id, href: url.origin + url.pathname, isShort: true, playlist: false } : null;
      }
      if (url.pathname === "/watch") {
        const id = url.searchParams.get("v");
        return id
          ? { id, href: `${url.origin}/watch?v=${encodeURIComponent(id)}`, isShort: false, playlist: url.searchParams.has("list") }
          : null;
      }
    } catch (_) {}
    return null;
  }

  function findVideoCard(anchor) {
    const direct = anchor.closest(CARD_SELECTORS);
    if (direct) return direct;

    // Fallback for layout experiments where YouTube changes the custom element
    // but keeps the watch link and card content together.
    let node = anchor.parentElement;
    for (let depth = 0; node && depth < 10; depth += 1, node = node.parentElement) {
      const hasVideoLink = node.querySelector(VIDEO_LINK_SELECTOR);
      const hasCardContent = node.querySelector(
        "h3, #video-title, [id*='video-title'], [class*='metadata'], ytd-menu-renderer, button[aria-label]"
      );
      if (hasVideoLink && hasCardContent && visible(node)) return node;
    }
    return anchor.parentElement;
  }

  function cleanTitle(value) {
    const text = (value || "").replace(/[​-‍﻿]/g, " ").replace(/\s+/g, " ").trim();
    if (!text || text.length < 3 || text.length > 240) return "";
    // Reject durations, view counts, dates and generic playlist labels. These
    // frequently appear in thumbnail links and are not video titles.
    if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(text)) return "";
    if (/^(mix|playlist|watch later|shorts|live)$/i.test(text)) return "";
    if (/^\d+(?:\.\d+)?\s*(?:views?|lakh|crore|k|m|b)?(?:\s*[·•-].*)?$/i.test(text)) return "";
    if (/^(?:\d+\s*(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\s+ago)$/i.test(text)) return "";
    return text;
  }

  function getTitle(anchor, card) {
    const selectors = [
      "#video-title-link", "a#video-title", "yt-formatted-string#video-title",
      "#video-title", ".yt-lockup-metadata-view-model__title",
      ".yt-lockup-metadata-view-model__title-text", "h3 a[href*='/watch?v=']",
      "[class*='metadata'] a[href*='/watch?v=']"
    ];
    const candidates = [];
    for (const selector of selectors) {
      for (const node of card.querySelectorAll(selector)) {
        candidates.push(node.getAttribute("title"), node.getAttribute("aria-label"), node.innerText, node.textContent);
      }
    }
    // Title/aria attributes are more reliable than thumbnail-anchor text,
    // which may contain only a duration badge such as "12:06".
    for (const node of card.querySelectorAll(VIDEO_LINK_SELECTOR)) {
      candidates.push(node.getAttribute("title"), node.getAttribute("aria-label"));
    }
    candidates.push(anchor.getAttribute("title"), anchor.getAttribute("aria-label"));
    for (const candidate of candidates) {
      const value = cleanTitle(candidate);
      if (value) return value;
    }
    // Use link text only as a last resort and only after rejecting durations.
    const linkTexts = Array.from(card.querySelectorAll(VIDEO_LINK_SELECTOR))
      .map((a) => cleanTitle(a.innerText || a.textContent))
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    return linkTexts[0] || NO_TITLE;
  }

  function getChannelName(card) {
    const selectors = [
      "ytd-channel-name a", "#channel-name a", "#byline-container a",
      "a[href^='/@']", "a[href*='/@']", "a[href^='/channel/']", "a[href*='/channel/']",
      ".yt-content-metadata-view-model__metadata-row a",
      ".yt-lockup-metadata-view-model__metadata a", "[class*='byline'] a"
    ];
    for (const selector of selectors) {
      for (const el of card.querySelectorAll(selector)) {
        const value = (el.textContent || el.getAttribute("aria-label") || "").trim();
        if (value && !/^\d+(?:\.\d+)?\s*(?:views?|lakh|crore|k|m|b)$/i.test(value)) return value;
      }
    }
    return NO_CHANNEL;
  }

  // --- extra card metadata (duration, views, age, badges) -------------------------
  const DURATION_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/;
  const VIEWS_RE = /\b[\d.,]+\s*(?:[KMB]|lakh|crore)?\s*views?\b/i;
  const AGE_RE = /\b\d+\s*(?:second|minute|hour|day|week|month|year)s?\s+ago\b/i;
  const BADGE_RE = /^(live|new|premieres?|upcoming|members only|mix|playlist|4k|cc|sponsored|ad)$/i;

  function getCardMeta(card) {
    const lines = (card.innerText || "")
      .split("\n")
      .map((s) => s.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .slice(0, 40);
    let duration = "";
    let views = "";
    let age = "";
    const badges = [];
    for (const line of lines) {
      if (!duration && DURATION_RE.test(line)) duration = line;
      if (!views) views = line.match(VIEWS_RE)?.[0] || "";
      if (!age) age = line.match(AGE_RE)?.[0] || "";
      if (BADGE_RE.test(line) && !badges.includes(line)) badges.push(line);
    }
    return { duration, views, age, badges };
  }

  // --- keyword fallback ------------------------------------------------------------
  function matchesTopic(text, term) {
    const phrase = norm(term);
    if (!phrase) return false;
    if (phrase.includes(" ")) return text.includes(phrase);
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u").test(text);
  }

  // Classify primarily from the video title: matching broad terms in a channel
  // name alone caused false positives. This is only a *hint* for the agent.
  function classify(title, isShort) {
    if (isShort) return { type: "short", label: "Short", hits: ["Shorts"] };
    if (title === NO_TITLE) return { type: "unknown", label: "Insufficient title data — review manually", hits: [] };
    const text = norm(title);
    const avoidHits = YFC.settings.avoidTopics.filter((word) => matchesTopic(text, word));
    const priorityHits = YFC.settings.priorityTopics.filter((word) => matchesTopic(text, word));
    if (avoidHits.length) return { type: "avoid", label: "Avoid-topic match", hits: avoidHits.slice(0, 3) };
    if (priorityHits.length) return { type: "priority", label: "Priority-topic match", hits: priorityHits.slice(0, 3) };
    return { type: "neutral", label: "No clear topic match — manual review", hits: [] };
  }

  function isShortCard(card, identity) {
    return !!identity?.isShort ||
      card.matches("ytd-reel-item-renderer, ytm-shorts-lockup-view-model, ytd-shorts-lockup-view-model") ||
      !!card.querySelector("a[href*='/shorts/'], [aria-label*='Shorts'], [overlay-style='SHORTS']");
  }

  function buildRecord(anchor, card, identity) {
    const title = getTitle(anchor, card);
    const channel = getChannelName(card);
    const isShort = isShortCard(card, identity);
    const meta = getCardMeta(card);
    const isPlaylist = !isShort && (identity.playlist || /^mix\b/i.test(title) ||
      meta.badges.some((b) => /^(mix|playlist)$/i.test(b)));
    return {
      id: identity.id,
      title,
      titleAvailable: title !== NO_TITLE,
      channel,
      channelAvailable: channel !== NO_CHANNEL,
      href: identity.href,
      isShort,
      isPlaylist,
      duration: meta.duration,
      views: meta.views,
      age: meta.age,
      badges: meta.badges,
      keywordHint: classify(title, isShort)
    };
  }

  // Collect unique, visible video cards currently in the DOM (optionally only
  // those intersecting the viewport).
  function collectCards({ viewportOnly = false } = {}) {
    const seen = new Set();
    const cards = [];
    let matchingLinks = 0;
    const scope = scopeFor(surfaceOf());
    const ownId = currentVideoId();
    for (const anchor of document.querySelectorAll(VIDEO_LINK_SELECTOR)) {
      if (inRoot(anchor)) continue;
      const identity = getVideoIdentity(anchor.href || anchor.getAttribute("href") || "");
      if (!identity || !inScope(anchor, scope, ownId, identity)) continue;
      matchingLinks += 1;
      const card = findVideoCard(anchor);
      if (!card || inRoot(card) || !visible(card)) continue;
      if (viewportOnly && !inViewport(card)) continue;
      if (seen.has(identity.id)) continue;
      seen.add(identity.id);
      cards.push(buildRecord(anchor, card, identity));
    }
    return { cards, matchingLinks };
  }

  // Locate the live DOM card for a video id (used right before acting on it).
  function findCardById(id) {
    const scope = scopeFor(surfaceOf());
    const ownId = currentVideoId();
    for (const anchor of document.querySelectorAll(VIDEO_LINK_SELECTOR)) {
      if (inRoot(anchor)) continue;
      const identity = getVideoIdentity(anchor.href || anchor.getAttribute("href") || "");
      if (!identity || identity.id !== id || !inScope(anchor, scope, ownId, identity)) continue;
      const card = findVideoCard(anchor);
      if (card && !inRoot(card) && visible(card)) return { card, anchor, identity };
    }
    return null;
  }

  // Scroll the feed to load more cards until `limit` eligible cards exist, the
  // feed stops growing, or the time budget runs out. Restores scroll position.
  async function loadCards({ limit = 20, scroll = true, viewportOnly = false, includeShorts = false, maxMs = 25000 } = {}) {
    const eligible = (cards) => (includeShorts ? cards : cards.filter((c) => !c.isShort)).length;
    const started = Date.now();
    let result = collectCards({ viewportOnly });

    // The feed may still be rendering right after navigation.
    while (!result.cards.length && Date.now() - started < 4000) {
      await sleep(400);
      result = collectCards({ viewportOnly });
    }
    if (viewportOnly || !scroll) return { ...result, scrolled: 0 };

    const startY = window.scrollY;
    let scrolled = 0;
    let stalls = 0;
    while (eligible(result.cards) < limit && stalls < 3 && Date.now() - started < maxMs) {
      const beforeCount = result.cards.length;
      const beforeHeight = document.documentElement.scrollHeight;
      window.scrollBy({ top: Math.round(window.innerHeight * 0.9), behavior: "instant" });
      scrolled += 1;
      await sleep(800);
      result = collectCards();
      const grew = result.cards.length > beforeCount || document.documentElement.scrollHeight > beforeHeight;
      stalls = grew ? 0 : stalls + 1;
    }
    if (scrolled) window.scrollTo({ top: startY, behavior: "instant" });
    return { ...result, scrolled };
  }

  YFC.scraper = {
    NO_CHANNEL, NO_TITLE, VIDEO_LINK_SELECTOR,
    surfaceOf, getVideoIdentity, findVideoCard, getTitle, getChannelName, getCardMeta,
    matchesTopic, classify, isShortCard, collectCards, findCardById, loadCards
  };
})();
