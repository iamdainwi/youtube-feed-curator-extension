// Entry point (isolated world): launcher, local Shorts hiding, SPA handling.
(() => {
  "use strict";

  const YFC = globalThis.YFC;
  const HIDDEN_ATTR = "data-yfc-hidden-shorts";

  function ensureLauncher() {
    const root = YFC.getRoot();
    if (root.querySelector(".yfc-launcher")) return;

    const launcher = document.createElement("button");
    launcher.className = "yfc-launcher";
    launcher.type = "button";
    const short = document.createElement("span");
    short.className = "yfc-pill-short";
    short.textContent = "YFC";
    const long = document.createElement("span");
    long.className = "yfc-pill-long";
    long.textContent = "Curate feed";
    launcher.append(short, long);
    launcher.title = "Curate feed — drag to move";
    launcher.setAttribute("aria-label", "Open YouTube Feed Curator");
    launcher.setAttribute("aria-expanded", "false");
    launcher.addEventListener("click", YFC.togglePanel);
    root.prepend(launcher);
    // Docked to an edge, half hidden until hovered; draggable, position remembered.
    YFC.pill = globalThis.YFC_PILL.attach(launcher, {
      key: "yfcPillPos", defaultTop: 0.4, defaultSide: "right",
      onChange: () => YFC.emit("pillmoved")
    });

    if (!root.querySelector(".yfc-sr")) {
      // Visually hidden hint so DOM/accessibility-tree agents can discover the API.
      const hint = document.createElement("p");
      hint.className = "yfc-sr";
      hint.id = "yfc-agent-hint";
      hint.textContent =
        "YouTube Feed Curator is installed. Agents: use window.ytFeedCurator (getProfile, getFeed, applyActions) " +
        "or the yfc_* WebMCP tools. Without script access: open the Curate feed panel, press Scan feed, " +
        "read the JSON in #yfc-feed-data, tick the unwanted videos and press Apply approved batch twice.";
      root.appendChild(hint);
    }
    applyShortsFilter();
  }

  function isShortsShelf(el) {
    if (!el) return false;
    const tag = el.tagName?.toLowerCase() || "";
    if (tag.includes("reel")) return true;
    if (tag === "ytd-rich-shelf-renderer" || tag === "ytd-shelf-renderer") {
      const text = YFC.norm(el.querySelector("#title, h2, yt-formatted-string")?.textContent || el.textContent?.slice(0, 80));
      return text.includes("shorts") && !!el.querySelector("a[href*='/shorts/']");
    }
    return false;
  }

  function applyShortsFilter() {
    if (!YFC.settings.hideShortsLocally) {
      document.querySelectorAll(`[${HIDDEN_ATTR}]`).forEach((el) => {
        el.removeAttribute(HIDDEN_ATTR);
        el.style.removeProperty("display");
      });
      return;
    }
    const targets = new Set();
    document.querySelectorAll("a[href*='/shorts/']").forEach((a) => {
      if (a.closest(`#${YFC.ROOT_ID}`)) return;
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
  YFC.applyShortsFilter = applyShortsFilter;

  function observePage() {
    let queued = false;
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => {
        queued = false;
        ensureLauncher();
        if (YFC.settings.hideShortsLocally) applyShortsFilter();
      });
    }).observe(document.documentElement, { childList: true, subtree: true });
  }

  async function init() {
    await Promise.all([YFC.loadSettings(), YFC.loadLog()]);
    YFC.markReady();
    ensureLauncher();
    observePage();

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area !== "local") return;
      if (changes.yfcSettings) {
        YFC.settings = globalThis.YFC_SHARED.sanitize(changes.yfcSettings.newValue);
        applyShortsFilter();
        YFC.emit("settings");
      }
      if (changes.yfcLog) {
        YFC.logEntries = Array.isArray(changes.yfcLog.newValue) ? changes.yfcLog.newValue : [];
        YFC.emit("log");
      }
    });

    // YouTube is a single-page app: drop stale cards when the user navigates.
    document.addEventListener("yt-navigate-finish", () => {
      if (YFC.state.candidates.length) {
        YFC.state.candidates = [];
        document.getElementById("yfc-feed-data")?.remove();
        YFC.emit("candidates");
      }
      applyShortsFilter();
    });
  }

  init();
})();
