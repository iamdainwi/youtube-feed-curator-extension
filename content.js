(() => {
  "use strict";

  const ROOT_ID = "yfc-root";
  const HIDDEN_ATTR = "data-yfc-hidden-shorts";
  const DEFAULT_SETTINGS = {
    hideShortsLocally: true,
    priorityTopics: [
      "technology", "software engineering", "programming", "coding", "javascript", "typescript", "python",
      "backend", "frontend", "system design", "computer science", "artificial intelligence", "ai", "machine learning",
      "deep learning", "business", "finance", "investing", "economics", "science", "research", "geopolitics",
      "career development", "career", "japanese", "language learning", "education", "tutorial", "explained"
    ],
    avoidTopics: [
      "celebrity gossip", "gossip", "reaction", "prank", "gameplay", "gaming", "clickbait", "shocking",
      "you won't believe", "you wont believe", "gone wrong", "exposed", "insane", "must watch", "sensational"
    ]
  };
  const state = {
    settings: { ...DEFAULT_SETTINGS },
    candidates: [],
    panel: null,
    launcher: null,
    observer: null,
    applyBusy: false,
    lastScanAt: 0
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const norm = (s) => (s || "").toLowerCase().replace(/\s+/g, " ").trim();
  const visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const inViewport = (el) => {
    if (!visible(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 &&
      r.top < window.innerHeight && r.left < window.innerWidth;
  };

  async function loadSettings() {
    try {
      const saved = await chrome.storage.local.get(["yfcSettings"]);
      state.settings = { ...DEFAULT_SETTINGS, ...(saved.yfcSettings || {}) };
    } catch (error) {
      console.warn("YouTube Feed Curator: settings unavailable", error);
    }
  }

  function ensureLauncher() {
    if (document.getElementById(ROOT_ID)) return;
    const root = document.createElement("div");
    root.id = ROOT_ID;
    const launcher = document.createElement("button");
    launcher.className = "yfc-launcher";
    launcher.type = "button";
    launcher.textContent = "Curate feed";
    launcher.setAttribute("aria-label", "Open YouTube Feed Curator");
    launcher.addEventListener("click", togglePanel);
    root.appendChild(launcher);
    document.documentElement.appendChild(root);
    state.launcher = launcher;
    applyShortsFilter();
  }

  function togglePanel() {
    if (state.panel) {
      state.panel.remove();
      state.panel = null;
      return;
    }
    buildPanel();
  }

  function buildPanel() {
    const panel = document.createElement("aside");
    panel.className = "yfc-panel";
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "YouTube Feed Curator");

    const header = document.createElement("div");
    header.className = "yfc-header";
    const heading = document.createElement("div");
    heading.innerHTML = '<div class="yfc-kicker">YOUTUBE FEED CURATOR</div><div class="yfc-heading">Review your recommendations</div>';
    const close = document.createElement("button");
    close.className = "yfc-close";
    close.textContent = "×";
    close.type = "button";
    close.setAttribute("aria-label", "Close curator");
    close.addEventListener("click", () => { panel.remove(); state.panel = null; });
    header.append(heading, close);

    const body = document.createElement("div");
    body.className = "yfc-body";

    const rules = document.createElement("section");
    rules.className = "yfc-rules";
    rules.innerHTML = '<div class="yfc-section-title">Your curation rules</div>';
    const include = document.createElement("p");
    include.textContent = "Prioritize: technology, software engineering, AI, business, finance, science, economics, geopolitics, career development, Japanese and useful education.";
    const exclude = document.createElement("p");
    exclude.textContent = "Avoid: clickbait, repetitive entertainment, low-quality Shorts, celebrity gossip, sensationalism, irrelevant gaming and reaction videos.";
    rules.append(include, exclude);

    const shortsLabel = document.createElement("label");
    shortsLabel.className = "yfc-toggle";
    const shortsToggle = document.createElement("input");
    shortsToggle.type = "checkbox";
    shortsToggle.checked = !!state.settings.hideShortsLocally;
    shortsToggle.addEventListener("change", async () => {
      state.settings.hideShortsLocally = shortsToggle.checked;
      try { await chrome.storage.local.set({ yfcSettings: state.settings }); } catch (_) {}
      applyShortsFilter();
      setStatus(shortsToggle.checked ? "Shorts are hidden locally in this browser." : "Local Shorts hiding is off.");
    });
    const shortsText = document.createElement("span");
    shortsText.textContent = "Hide Shorts locally on this browser";
    shortsLabel.append(shortsToggle, shortsText);
    rules.appendChild(shortsLabel);

    const note = document.createElement("div");
    note.className = "yfc-note";
    note.textContent = "Batch approval is enabled. Scanning never changes your account. Topic labels are suggestions; select any unwanted video manually, review the batch, then approve it. Shorts hiding is local to this browser and does not send feedback to YouTube.";

    const scan = document.createElement("button");
    scan.className = "yfc-primary";
    scan.type = "button";
    scan.textContent = "Scan visible recommendations";
    scan.addEventListener("click", () => scanFeed());

    const status = document.createElement("div");
    status.className = "yfc-status";
    status.textContent = "Ready. Open Home and scan the visible recommendations.";
    status.id = "yfc-status";

    const list = document.createElement("div");
    list.className = "yfc-list";
    list.id = "yfc-list";

    const footer = document.createElement("div");
    footer.className = "yfc-footer";
    const apply = document.createElement("button");
    apply.className = "yfc-apply";
    apply.type = "button";
    apply.textContent = "Apply approved batch";
    apply.disabled = true;
    apply.addEventListener("click", applyBatch);
    apply.id = "yfc-apply";
    footer.appendChild(apply);

    body.append(rules, note, scan, status, list, footer);
    panel.append(header, body);
    document.getElementById(ROOT_ID).appendChild(panel);
    state.panel = panel;
  }

  function setStatus(message) {
    const el = document.getElementById("yfc-status");
    if (el) el.textContent = message;
  }

  // YouTube currently serves both classic ytd-* cards and newer yt-lockup
  // cards. Scan watch/shorts links rather than relying on legacy title IDs.
  const CARD_SELECTORS = [
    "ytd-rich-item-renderer", "ytd-rich-grid-media", "ytd-video-renderer",
    "ytd-grid-video-renderer", "ytd-compact-video-renderer", "ytd-rich-grid-slim-media",
    "yt-lockup-view-model", "ytd-reel-item-renderer", "ytm-shorts-lockup-view-model"
  ].join(",");
  const VIDEO_LINK_SELECTOR = "a[href*='/watch?v='], a[href*='/shorts/']";

  function getVideoIdentity(href) {
    try {
      const url = new URL(href, location.origin);
      if (url.pathname.startsWith("/shorts/")) {
        const id = url.pathname.split("/").filter(Boolean)[1];
        return id ? { id, href: url.origin + url.pathname, isShort: true } : null;
      }
      if (url.pathname === "/watch") {
        const id = url.searchParams.get("v");
        return id ? { id, href: `${url.origin}/watch?v=${encodeURIComponent(id)}`, isShort: false } : null;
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
    const text = (value || "").replace(/[\u200B-\u200D\uFEFF]/g, " ").replace(/\s+/g, " ").trim();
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
    return linkTexts[0] || "Title unavailable — review manually";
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
    return "Channel not detected";
  }

  function matchesTopic(text, term) {
    const phrase = norm(term);
    if (!phrase) return false;
    if (phrase.includes(" ")) return text.includes(phrase);
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    return new RegExp(`(^|[^\\p{L}\\p{N}])${escaped}($|[^\\p{L}\\p{N}])`, "u").test(text);
  }

  function classify(title, channel, isShort) {
    if (isShort) return { type: "short", label: "Short", hits: ["Shorts"] };
    if (title.startsWith("Title unavailable")) return { type: "unknown", label: "Insufficient title data — review manually", hits: [] };
    // Classify primarily from the video title. Matching broad terms in a
    // channel name alone caused false positives (for example a channel named
    // with "AI" was enough to mark every upload as priority content).
    const text = norm(title);
    const avoidHits = state.settings.avoidTopics.filter((word) => matchesTopic(text, word));
    const priorityHits = state.settings.priorityTopics.filter((word) => matchesTopic(text, word));
    if (avoidHits.length) return { type: "avoid", label: "Avoid-topic match", hits: avoidHits.slice(0, 3) };
    if (priorityHits.length) return { type: "priority", label: "Priority-topic match", hits: priorityHits.slice(0, 3) };
    return { type: "neutral", label: "No clear topic match — manual review", hits: [] };
  }

  function scanFeed() {
    if (location.pathname !== "/") {
      setStatus("Open youtube.com Home to scan Home recommendations.");
      return;
    }
    const anchors = Array.from(document.querySelectorAll(VIDEO_LINK_SELECTOR));
    const seen = new Set();
    const results = [];
    let matchingLinks = 0;
    for (const anchor of anchors) {
      const identity = getVideoIdentity(anchor.href || anchor.getAttribute("href") || "");
      if (!identity) continue;
      matchingLinks += 1;
      const card = findVideoCard(anchor);
      if (!card || !inViewport(card) || card.closest(`#${ROOT_ID}`)) continue;
      const key = identity.id;
      if (seen.has(key)) continue;
      seen.add(key);
      const title = getTitle(anchor, card);
      const channel = getChannelName(card);
      const isShort = identity.isShort ||
        card.matches("ytd-reel-item-renderer, ytm-shorts-lockup-view-model, ytd-shorts-lockup-view-model") ||
        !!card.querySelector("a[href*='/shorts/'], [aria-label*='Shorts'], [overlay-style='SHORTS']");
      const classification = classify(title, channel, isShort);
      results.push({
        id: key,
        href: identity.href,
        title,
        channel,
        classification,
        action: "not_interested",
        selected: false,
        resultMessage: ""
      });
    }
    state.candidates = results;
    state.lastScanAt = Date.now();
    renderCandidates();
    const actionable = results.filter((x) => x.classification.type === "avoid").length;
    const shorts = results.filter((x) => x.classification.type === "short").length;
    if (!results.length && matchingLinks) {
      setStatus(`Found ${matchingLinks} video links, but YouTube's current card containers were not recognised. Try scrolling the feed once and scanning again; if it persists, send a screenshot of the expanded diagnostics.`);
      return;
    }
    setStatus(`Scanned ${results.length} cards intersecting the current viewport. ${actionable} avoid-topic matches; ${shorts} Shorts detected. No account changes made.`);
  }

  function renderCandidates() {
    const list = document.getElementById("yfc-list");
    const apply = document.getElementById("yfc-apply");
    if (!list || !apply) return;
    list.replaceChildren();
    if (!state.candidates.length) {
      const empty = document.createElement("div");
      empty.className = "yfc-empty";
      empty.textContent = "No visible video cards found. Scroll the Home feed and scan again.";
      list.appendChild(empty);
      apply.disabled = true;
      return;
    }
    for (const candidate of state.candidates) {
      const card = document.createElement("article");
      card.className = "yfc-candidate";
      const top = document.createElement("div");
      top.className = "yfc-candidate-top";
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = candidate.selected;
      checkbox.disabled = candidate.classification.type === "short" || candidate.classification.type === "unknown";
      checkbox.setAttribute("aria-label", `Select ${candidate.title}`);
      checkbox.addEventListener("change", () => {
        candidate.selected = checkbox.checked;
        updateApplyButton();
      });
      const content = document.createElement("div");
      content.className = "yfc-candidate-content";
      const title = document.createElement("a");
      title.className = "yfc-candidate-title";
      title.href = candidate.href;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
      title.textContent = candidate.title;
      const channel = document.createElement("div");
      channel.className = "yfc-channel";
      channel.textContent = candidate.channel;
      const tag = document.createElement("div");
      tag.className = `yfc-tag yfc-${candidate.classification.type}`;
      tag.textContent = candidate.classification.label;
      content.append(title, channel, tag);
      top.append(checkbox, content);
      card.appendChild(top);

      if (candidate.classification.type !== "short" && candidate.classification.type !== "unknown") {
        const controls = document.createElement("div");
        controls.className = "yfc-controls";
        const select = document.createElement("select");
        select.className = "yfc-action-select";
        const ni = document.createElement("option"); ni.value = "not_interested"; ni.textContent = "Not interested — this video";
        const dc = document.createElement("option"); dc.value = "dont_recommend_channel"; dc.textContent = "Don't recommend this channel";
        dc.disabled = candidate.channel === "Channel not detected";
        if (dc.disabled) dc.textContent = "Don't recommend channel (channel unavailable)";
        select.append(ni, dc);
        select.addEventListener("change", () => { candidate.action = select.value; });
        controls.appendChild(select);
        card.appendChild(controls);
      } else if (candidate.classification.type === "short") {
        const msg = document.createElement("div");
        msg.className = "yfc-small-note";
        msg.textContent = "Shorts are hidden locally when the toggle is on. No account feedback is sent.";
        card.appendChild(msg);
      }
      if (candidate.resultMessage) {
        const result = document.createElement("div");
        result.className = `yfc-result ${candidate.resultOk ? "yfc-result-ok" : "yfc-result-fail"}`;
        result.textContent = candidate.resultMessage;
        card.appendChild(result);
      }
      list.appendChild(card);
    }
    updateApplyButton();
  }

  function updateApplyButton() {
    const apply = document.getElementById("yfc-apply");
    if (!apply) return;
    const n = state.candidates.filter((x) => x.selected && !["short", "unknown"].includes(x.classification.type)).length;
    apply.disabled = n === 0 || state.applyBusy;
    apply.textContent = n ? `Apply approved batch (${n})` : "Apply approved batch";
  }

  function findMenuButton(card) {
    if (!card) return null;
    const selectors = [
      "ytd-menu-renderer yt-icon-button#button",
      "ytd-menu-renderer button[aria-label]",
      "ytd-menu-renderer [role='button'][aria-label]",
      "button[aria-label]", "yt-icon-button[aria-label]",
      "[role='button'][aria-label]", "button[title]", "yt-icon-button[title]",
      "[aria-haspopup='true']"
    ];
    const candidates = [];
    for (const selector of selectors) {
      for (const el of card.querySelectorAll(selector)) candidates.push(el);
    }
    const unique = [...new Set(candidates)];
    const labelled = unique.find((el) => {
      if (!visible(el)) return false;
      const label = norm([
        el.getAttribute("aria-label"), el.getAttribute("title"),
        el.getAttribute("data-tooltip-text"), el.textContent
      ].filter(Boolean).join(" "));
      return /more|actions|options|menu/.test(label) || el.id === "button";
    });
    if (labelled) return labelled;

    // Some YouTube layouts expose the vertical-ellipsis control without a
    // useful label. Restrict fallback to menu-renderer / icon-button elements
    // rather than clicking arbitrary buttons inside the card.
    return unique.find((el) => visible(el) && (
      el.matches("ytd-menu-renderer yt-icon-button, ytd-menu-renderer button, ytd-menu-renderer [role='button']") ||
      el.closest("ytd-menu-renderer")
    )) || null;
  }

  function getVisibleMenuItems() {
    const selectors = [
      "ytd-menu-service-item-renderer", "tp-yt-paper-item",
      "[role='menuitem']", "yt-list-item-view-model",
      "ytd-menu-navigation-item-renderer", "[role='option']"
    ];
    const items = [];
    for (const selector of selectors) {
      for (const item of document.querySelectorAll(selector)) {
        if (visible(item)) items.push(item);
      }
    }
    return [...new Set(items)];
  }

  function findOpenMenuItem(targetText) {
    const wanted = norm(targetText);
    return getVisibleMenuItems().find((item) => {
      const text = norm(`${item.textContent || ""} ${item.getAttribute("aria-label") || ""}`);
      return text.includes(wanted);
    });
  }

  async function waitForMenuItem(targetText, timeoutMs = 1800) {
    const started = Date.now();
    while (Date.now() - started < timeoutMs) {
      const item = findOpenMenuItem(targetText);
      if (item) return item;
      await sleep(100);
    }
    return null;
  }

  async function applyOne(candidate) {
    const anchors = Array.from(document.querySelectorAll(VIDEO_LINK_SELECTOR));
    const anchor = anchors.find((a) => {
      const identity = getVideoIdentity(a.href || a.getAttribute("href") || "");
      return identity?.id === candidate.id && inViewport(findVideoCard(a));
    });
    const card = anchor ? findVideoCard(anchor) : null;
    if (!card || !visible(card)) {
      return { ok: false, message: "The video card is no longer available on this page. Rescan and select it again." };
    }

    const menuButton = findMenuButton(card);
    if (!menuButton) {
      const isMix = /\bmix\b|playlist/i.test(candidate.title);
      return {
        ok: false,
        message: isMix
          ? "No recommendation menu was found for this Mix/playlist card. Try a standard video recommendation instead."
          : "Could not find the card's More actions button. Move the pointer over the video card and retry; YouTube may reveal its menu only on hover, or may have changed this layout."
      };
    }

    menuButton.click();
    await sleep(250);
    const target = candidate.action === "dont_recommend_channel" ? "Don't recommend channel" : "Not interested";
    const item = await waitForMenuItem(target);
    if (!item) {
      const menuLabels = getVisibleMenuItems()
        .map((el) => (el.textContent || el.getAttribute("aria-label") || "").trim())
        .filter(Boolean)
        .slice(0, 8);
      document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
      const available = menuLabels.length ? ` Available menu options: ${menuLabels.join(" | ")}.` : " No visible menu options were detected.";
      return { ok: false, message: `YouTube did not show “${target}” for this card.${available}` };
    }

    item.click();
    await sleep(750);
    const stillVisible = findOpenMenuItem(target);
    if (stillVisible) {
      return { ok: false, message: `The “${target}” menu item was clicked, but the menu remained open. YouTube did not confirm the feedback; no success is recorded.` };
    }
    return {
      ok: true,
      message: `${target} was selected in YouTube. Check for YouTube's Undo/confirmation message to verify it was saved.`
    };
  }

  async function applyBatch() {
    if (state.applyBusy) return;
    const batch = state.candidates.filter((x) => x.selected && !["short", "unknown"].includes(x.classification.type));
    if (!batch.length) return;
    const summary = batch.reduce((acc, item) => {
      acc[item.action] = (acc[item.action] || 0) + 1;
      return acc;
    }, {});
    const details = [
      `${summary.not_interested || 0} individual “Not interested” feedback action(s)`,
      `${summary.dont_recommend_channel || 0} channel recommendation block(s)`
    ].join(" and ");
    const approved = window.confirm(`Review this batch before changing your YouTube recommendations:\n\n${details}.\n\nOnly the selected cards will be processed. Continue?`);
    if (!approved) return;
    state.applyBusy = true;
    updateApplyButton();
    let successes = 0;
    let failures = 0;
    for (let i = 0; i < batch.length; i += 1) {
      setStatus(`Applying approved batch: ${i + 1} of ${batch.length}…`);
      const result = await applyOne(batch[i]);
      batch[i].resultOk = result.ok;
      batch[i].resultMessage = result.message;
      if (result.ok) {
        successes += 1;
        batch[i].selected = false;
      } else {
        failures += 1;
      }
      renderCandidates();
      await sleep(350);
    }
    state.applyBusy = false;
    renderCandidates();
    const failedDetails = batch.filter((item) => !item.resultOk)
      .map((item) => `${item.title}: ${item.resultMessage}`);
    const suffix = failedDetails.length ? ` First failure: ${failedDetails[0]}` : " Check YouTube's Undo/confirmation message for each action.";
    setStatus(`Batch finished: ${successes} action(s) selected in YouTube; ${failures} failed.${suffix}`);
  }

  function isShortsShelf(el) {
    if (!el) return false;
    const tag = el.tagName?.toLowerCase() || "";
    if (tag.includes("reel")) return true;
    if (tag === "ytd-rich-shelf-renderer" || tag === "ytd-shelf-renderer") {
      const text = norm(el.querySelector("#title, h2, yt-formatted-string")?.textContent || el.textContent?.slice(0, 80));
      return text.includes("shorts") && !!el.querySelector("a[href*='/shorts/']");
    }
    return false;
  }

  function applyShortsFilter() {
    const enable = !!state.settings.hideShortsLocally;
    if (!enable) {
      document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach((el) => {
        el.removeAttribute(HIDDEN_ATTR);
        el.style.removeProperty("display");
      });
      return;
    }
    const targets = new Set();
    document.querySelectorAll("a[href*='/shorts/']").forEach((a) => {
      const card = a.closest("ytd-reel-item-renderer, ytd-rich-item-renderer, ytd-video-renderer, ytd-grid-video-renderer, ytd-rich-grid-media, yt-lockup-view-model, ytm-shorts-lockup-view-model");
      if (card) targets.add(card);
      const shelf = a.closest("ytd-reel-shelf-renderer, ytd-rich-shelf-renderer, ytd-shelf-renderer");
      if (shelf && isShortsShelf(shelf)) targets.add(shelf);
    });
    document.querySelectorAll("ytd-reel-shelf-renderer, ytm-shorts-lockup-view-model").forEach((el) => targets.add(el));
    targets.forEach((el) => {
      el.setAttribute(HIDDEN_ATTR, "true");
      el.style.setProperty("display", "none", "important");
    });
  }

  function observePage() {
    if (state.observer) state.observer.disconnect();
    let queued = false;
    state.observer = new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        ensureLauncher();
        if (state.settings.hideShortsLocally) applyShortsFilter();
      });
    });
    state.observer.observe(document.documentElement, { childList: true, subtree: true });
  }

  async function init() {
    await loadSettings();
    ensureLauncher();
    observePage();
    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.yfcSettings) {
        state.settings = { ...DEFAULT_SETTINGS, ...(changes.yfcSettings.newValue || {}) };
        applyShortsFilter();
      }
    });
  }

  init();
})();
