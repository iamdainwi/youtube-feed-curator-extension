// Applies "Not interested" / "Don't recommend channel" through YouTube's own
// card menu, with guardrails (caps, dry run, logging) and per-item diagnostics.
(() => {
  "use strict";

  const YFC = globalThis.YFC;
  const { norm, visible, sleep } = YFC;
  const S = YFC.scraper;

  const ACTIONS = {
    not_interested: { menuText: "Not interested", label: "Not interested — this video" },
    dont_recommend_channel: { menuText: "Don't recommend channel", label: "Don't recommend this channel" }
  };

  const MENU_ITEM_SELECTORS = [
    "ytd-menu-service-item-renderer", "tp-yt-paper-item", "[role='menuitem']",
    "yt-list-item-view-model", "ytd-menu-navigation-item-renderer", "[role='option']"
  ];
  const POPUP_SELECTOR = [
    "ytd-popup-container", "tp-yt-iron-dropdown", "ytd-menu-popup-renderer",
    "yt-sheet-view-model", "yt-contextual-sheet-layout", "[role='menu']", "[role='listbox']"
  ].join(",");

  const inRoot = (node) => !!node.closest(`#${YFC.ROOT_ID}`);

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
    const unique = [...new Set(selectors.flatMap((selector) => Array.from(card.querySelectorAll(selector))))];
    const labelled = unique.find((el) => {
      if (!visible(el)) return false;
      const label = norm([
        el.getAttribute("aria-label"), el.getAttribute("title"),
        el.getAttribute("data-tooltip-text"), el.textContent
      ].filter(Boolean).join(" "));
      return /more|actions|options|menu/.test(label) || el.id === "button";
    });
    if (labelled) return labelled;

    // Some layouts expose the vertical-ellipsis control without a useful label.
    // Restrict the fallback to menu-renderer elements rather than arbitrary buttons.
    return unique.find((el) => visible(el) && (
      el.matches("ytd-menu-renderer yt-icon-button, ytd-menu-renderer button, ytd-menu-renderer [role='button']") ||
      el.closest("ytd-menu-renderer")
    )) || null;
  }

  function getVisibleMenuItems({ popupOnly = false } = {}) {
    const items = new Set();
    for (const selector of MENU_ITEM_SELECTORS) {
      for (const item of document.querySelectorAll(selector)) {
        if (!visible(item) || inRoot(item)) continue;
        if (popupOnly && !item.closest(POPUP_SELECTOR)) continue;
        items.add(item);
      }
    }
    return [...items];
  }

  function findOpenMenuItem(targetText) {
    const wanted = norm(targetText);
    return getVisibleMenuItems().find((item) =>
      norm(`${item.textContent || ""} ${item.getAttribute("aria-label") || ""}`).includes(wanted));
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

  // Close an open card menu: Escape first, then toggle the button only if the
  // popup is demonstrably still open (never blindly, to avoid re-opening it).
  async function dismissMenu(menuButton) {
    const init = { key: "Escape", code: "Escape", keyCode: 27, which: 27, bubbles: true, cancelable: true, composed: true };
    for (const target of [document.activeElement, document.body, document]) {
      target?.dispatchEvent(new KeyboardEvent("keydown", init));
    }
    await sleep(200);
    if (getVisibleMenuItems({ popupOnly: true }).length) {
      menuButton?.click();
      await sleep(200);
    }
  }

  function hover(card) {
    for (const type of ["pointerover", "mouseover", "mouseenter", "mousemove"]) {
      card.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true, view: window }));
    }
  }

  // After YouTube accepts feedback it replaces the card with a "Video removed /
  // Undo" notice or shows a toast. Detect that (English UI).
  function feedbackConfirmed(card) {
    if (!card.isConnected || !visible(card)) return true;
    const text = norm(card.innerText || "");
    if (/\b(undo|video removed|tell us why|we'll stop|won't recommend)\b/.test(text)) return true;
    for (const toast of document.querySelectorAll("yt-notification-action-renderer, ytd-notification-action-renderer, tp-yt-paper-toast")) {
      if (visible(toast) && /\b(undo|removed|tune|feedback|won't|will stop)\b/.test(norm(toast.textContent))) return true;
    }
    return false;
  }

  const outcome = (status, reason, message, extra = {}) => ({ status, reason, message, clicked: false, verified: false, ...extra });

  async function applyOne(id, actionKey, { dryRun = false } = {}) {
    const spec = ACTIONS[actionKey];
    const found = S.findCardById(id);
    if (!found) {
      return outcome("failed", "card_not_found",
        "The video card is no longer in the page (scrolled out, removed or page changed). Call getFeed again and retry.");
    }
    const { card, anchor, identity } = found;
    const title = S.getTitle(anchor, card);
    const channel = S.getChannelName(card);
    const meta = { title, channel };

    if (S.isShortCard(card, identity)) {
      return outcome("skipped", "short_not_supported", "Shorts are hidden locally and receive no account feedback.", meta);
    }
    if (actionKey === "dont_recommend_channel" && channel === S.NO_CHANNEL) {
      return outcome("failed", "channel_not_detected", "The channel could not be detected for this card; use not_interested instead.", meta);
    }

    card.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    await sleep(300);
    hover(card);
    await sleep(120);

    const menuButton = findMenuButton(card);
    if (!menuButton) {
      const isMix = /\bmix\b|playlist/i.test(title);
      return outcome("failed", "menu_button_not_found", isMix
        ? "No recommendation menu was found for this Mix/playlist card. Try a standard video recommendation instead."
        : "Could not find the card's More actions button; YouTube may have changed this layout.", meta);
    }
    if (dryRun) {
      return outcome("dry_run", "dry_run", `Dry run: card and menu found; would select “${spec.menuText}”.`, meta);
    }

    menuButton.click();
    await sleep(250);
    const item = await waitForMenuItem(spec.menuText);
    if (!item) {
      const popupLabels = getVisibleMenuItems({ popupOnly: true });
      const labels = (popupLabels.length ? popupLabels : getVisibleMenuItems())
        .map((el) => (el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\s+/g, " "))
        .filter(Boolean).slice(0, 8);
      await dismissMenu(menuButton);
      const available = labels.length ? ` Available menu options: ${labels.join(" | ")}.` : " No visible menu options were detected.";
      return outcome("failed", "menu_item_not_found", `YouTube did not show “${spec.menuText}” for this card.${available}`, { ...meta, clicked: true });
    }

    item.click();
    await sleep(750);
    if (findOpenMenuItem(spec.menuText)) {
      await dismissMenu(menuButton);
      return outcome("failed", "menu_stayed_open",
        `The “${spec.menuText}” item was clicked, but the menu remained open; YouTube did not confirm the feedback.`, { ...meta, clicked: true });
    }
    const verified = feedbackConfirmed(card);
    return outcome("applied", verified ? "confirmed" : "unverified",
      verified
        ? `“${spec.menuText}” was applied and YouTube showed its confirmation.`
        : `“${spec.menuText}” was selected, but YouTube's Undo/confirmation notice was not detected; check manually.`,
      { ...meta, clicked: true, verified });
  }

  // Reflect a result onto the panel's candidate list.
  function noteResult(id, result) {
    const candidate = YFC.state.candidates.find((c) => c.id === id);
    if (!candidate) return;
    candidate.resultOk = result.status === "applied" || result.status === "dry_run";
    candidate.resultMessage = result.message;
    if (result.status === "applied") candidate.selected = false;
    YFC.emit("candidates");
  }

  /**
   * @param {Array<{id:string, action?:string}>} rawActions
   * @param {{dryRun?:boolean, source?:"api"|"panel"}} options
   */
  async function applyActions(rawActions, { dryRun = false, source = "api" } = {}) {
    const s = YFC.settings;
    if (source === "api" && !s.agentControl) {
      return { ok: false, error: "agent_control_disabled", message: "Agent control is switched off in the extension settings, so applyActions is refused. getFeed and getProfile still work." };
    }
    if (YFC.state.busy) return { ok: false, error: "busy", message: "Another batch is still running; wait and retry." };
    if (!S.surfaceOf()) return { ok: false, error: "unsupported_page", message: "Open YouTube Home, a video page or a search results page before applying actions." };
    if (!Array.isArray(rawActions) || !rawActions.length) {
      return { ok: false, error: "invalid_request", message: "actions must be a non-empty array of { id, action } objects." };
    }

    const results = new Array(rawActions.length); // same order as the request
    const items = [];
    const seen = new Set();
    rawActions.forEach((raw, index) => {
      const id = typeof raw?.id === "string" ? raw.id.trim() : "";
      const action = raw?.action ?? "not_interested";
      if (!id) { results[index] = { id: "", action, status: "failed", reason: "invalid_item", message: "Item is missing a string id." }; return; }
      if (!ACTIONS[action]) { results[index] = { id, action, status: "failed", reason: "invalid_action", message: `Unknown action “${action}”. Use not_interested or dont_recommend_channel.` }; return; }
      if (seen.has(id)) { results[index] = { id, action, status: "skipped", reason: "duplicate", message: "Duplicate id in the same request." }; return; }
      seen.add(id);
      items.push({ id, action, index });
    });

    YFC.state.busy = true;
    YFC.emit("busy");
    let processed = 0;
    try {
      for (let i = 0; i < items.length; i += 1) {
        const { id, action, index } = items[i];
        let res;
        if (processed >= s.maxPerCall) {
          res = outcome("skipped", "per_call_cap", `Per-call cap of ${s.maxPerCall} reached; send this item in a later call.`);
        } else if (!dryRun && YFC.remainingThisHour() <= 0) {
          res = outcome("skipped", "hourly_cap", `Hourly cap of ${s.maxPerHour} actions reached; try again later.`);
        } else {
          processed += 1;
          YFC.emit("progress", { index: processed, total: Math.min(items.length, s.maxPerCall), dryRun });
          res = await applyOne(id, action, { dryRun });
        }
        res.id = id;
        res.action = action;
        results[index] = res;
        noteResult(id, res);
        if (res.status !== "skipped") {
          YFC.appendLog({
            t: Date.now(), source, id, title: res.title || "", channel: res.channel || "", action,
            status: res.status, reason: res.reason, clicked: !!res.clicked, verified: !!res.verified,
            dryRun, message: res.message
          });
        }
        if (res.clicked && i < items.length - 1) await sleep(s.actionDelayMs);
      }
    } finally {
      YFC.state.busy = false;
      YFC.emit("busy");
    }

    const count = (status) => results.filter((r) => r.status === status).length;
    return {
      ok: true,
      dryRun,
      applied: count("applied"),
      failed: count("failed"),
      skipped: count("skipped"),
      wouldApply: count("dry_run"),
      remainingThisHour: YFC.remainingThisHour(),
      results: results.map(({ clicked, ...rest }) => rest)
    };
  }

  YFC.actions = { ACTIONS, applyActions, findMenuButton, getVisibleMenuItems };
})();
