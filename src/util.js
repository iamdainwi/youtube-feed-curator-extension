// Shared helpers, settings, action log and cross-module state (isolated world).
(() => {
  "use strict";

  const { sanitize } = globalThis.YFC_SHARED;
  const YFC = (globalThis.YFC = globalThis.YFC || {});

  YFC.ROOT_ID = "yfc-root";
  YFC.VERSION = chrome.runtime.getManifest().version;
  YFC.LOG_LIMIT = 300;

  // --- tiny event bus -------------------------------------------------------
  const bus = new EventTarget();
  YFC.emit = (name, detail) => bus.dispatchEvent(new CustomEvent(name, { detail }));
  YFC.on = (name, fn) => bus.addEventListener(name, (event) => fn(event.detail));

  // Resolved by content.js once settings and the action log are loaded; the
  // bridge waits on it so early agent calls never see default settings.
  YFC.ready = new Promise((resolve) => { YFC.markReady = resolve; });

  // --- DOM helpers ------------------------------------------------------------
  YFC.sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  // Lower-case, collapse whitespace and fold curly apostrophes ("Don’t" == "Don't").
  YFC.norm = (s) => (s || "").toLowerCase().replace(/[‘’ʼ]/g, "'").replace(/\s+/g, " ").trim();
  YFC.visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  YFC.inViewport = (el) => {
    if (!YFC.visible(el)) return false;
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 &&
      r.top < window.innerHeight && r.left < window.innerWidth;
  };
  YFC.getRoot = () => {
    let root = document.getElementById(YFC.ROOT_ID);
    if (!root) {
      root = document.createElement("div");
      root.id = YFC.ROOT_ID;
      root.dataset.yfcVersion = YFC.VERSION;
      root.dataset.yfcApi = "window.ytFeedCurator";
      document.documentElement.appendChild(root);
    }
    return root;
  };

  // --- state shared by scraper / actions / api / panel ----------------------------
  YFC.state = {
    candidates: [],   // last scanned cards (also what the panel shows)
    lastScanAt: 0,
    busy: false,      // an apply batch is running
    scanning: false   // a feed scan is running
  };

  // --- settings ------------------------------------------------------------------
  YFC.settings = sanitize({});
  YFC.loadSettings = async () => {
    try {
      const saved = await chrome.storage.local.get(["yfcSettings"]);
      YFC.settings = sanitize(saved.yfcSettings);
    } catch (error) {
      console.warn("YouTube Feed Curator: settings unavailable", error);
    }
  };
  YFC.saveSettings = async (patch) => {
    YFC.settings = sanitize({ ...YFC.settings, ...patch });
    try { await chrome.storage.local.set({ yfcSettings: YFC.settings }); } catch (_) {}
    YFC.emit("settings");
  };

  // --- persistent action log ------------------------------------------------------
  YFC.logEntries = [];
  let writeChain = Promise.resolve();
  YFC.loadLog = async () => {
    try {
      const saved = await chrome.storage.local.get(["yfcLog"]);
      YFC.logEntries = Array.isArray(saved.yfcLog) ? saved.yfcLog : [];
    } catch (_) {}
  };
  YFC.appendLog = (entry) => {
    YFC.logEntries.push(entry);
    if (YFC.logEntries.length > YFC.LOG_LIMIT) {
      YFC.logEntries.splice(0, YFC.logEntries.length - YFC.LOG_LIMIT);
    }
    const snapshot = YFC.logEntries.slice();
    writeChain = writeChain
      .then(() => chrome.storage.local.set({ yfcLog: snapshot }))
      .catch(() => {});
    YFC.emit("log");
  };
  // Menu actions that actually clicked YouTube's menu in the last rolling hour.
  YFC.clicksLastHour = () => {
    const since = Date.now() - 3600 * 1000;
    return YFC.logEntries.filter((e) => e.clicked && !e.dryRun && e.t >= since).length;
  };
  YFC.remainingThisHour = () => Math.max(0, YFC.settings.maxPerHour - YFC.clicksLastHour());
})();
