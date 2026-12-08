// Chat relay: watches the latest assistant message for tool calls carrying this
// session's token, runs them on the user's YouTube tab (via the background
// worker) and puts the result back into the chat.
(() => {
  "use strict";

  const P = globalThis.YFC_PROTOCOL;
  const { sanitize } = globalThis.YFC_SHARED;
  const adapter = globalThis.YFCR.detect(location.hostname);

  const DEBOUNCE_MS = globalThis.YFCR_DEBOUNCE_MS ?? 1200;
  const MAX_CALLS = 60;                       // hard stop per session
  const SESSION_TTL_MS = 6 * 3600 * 1000;
  // sessionStorage is per tab: two chat tabs never share (or both answer) a session.
  const SESSION_KEY = "yfcr.session";

  const START_WINDOW_MS = 10 * 60 * 1000; // a model-started session must follow a message you sent
  const STARTS_KEY = "yfcr.starts";
  const st = { settings: sanitize({}), session: null, working: false, timer: 0, lastText: "", message: "", userSentAt: 0, watchTimer: 0 };
  const ui = {};

  // --- session ---------------------------------------------------------------------
  function loadSession() {
    try {
      const raw = JSON.parse(sessionStorage.getItem(SESSION_KEY) || "null");
      if (raw && typeof raw.token === "string" && Date.now() - raw.startedAt < SESSION_TTL_MS) {
        return {
          token: raw.token, startedAt: raw.startedAt, calls: raw.calls || 0, done: new Set(raw.done || []),
          watch: raw.watch || null, pending: !!raw.pending, maxCalls: raw.maxCalls || MAX_CALLS, baseFp: raw.baseFp || ""
        };
      }
    } catch (_) {}
    return null;
  }
  function saveSession() {
    try {
      if (!st.session) { sessionStorage.removeItem(SESSION_KEY); return; }
      const { token, startedAt, calls, done, watch, pending, maxCalls, baseFp } = st.session;
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, startedAt, calls, done: [...done].slice(-500), watch, pending, maxCalls, baseFp }));
    } catch (_) {}
  }
  const newToken = () => {
    const bytes = crypto.getRandomValues(new Uint8Array(9));
    return "yfc-" + Array.from(bytes, (b) => b.toString(36).padStart(2, "0")).join("").slice(0, 12);
  };

  // --- UI ----------------------------------------------------------------------------
  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };

  function buildUi() {
    const root = el("div");
    root.id = "yfcr-root";
    ui.pill = el("button", "yfcr-pill");
    ui.pill.type = "button";
    ui.pillShort = el("span", "yfcr-pill-short", "YFC");
    ui.pillLong = el("span", "yfcr-pill-long", "relay");
    ui.pill.append(ui.pillShort, ui.pillLong);
    ui.pill.title = "YouTube Feed Curator relay — drag to move";
    ui.pill.setAttribute("aria-label", "YouTube Feed Curator relay");
    ui.pill.setAttribute("aria-expanded", "false");
    ui.panel = el("div", "yfcr-panel");
    ui.panel.hidden = true;
    ui.panel.append(el("div", "yfcr-title", "YouTube Feed Curator relay"));
    ui.status = el("div", "yfcr-status");
    ui.status.setAttribute("role", "status");
    ui.start = el("button", "yfcr-btn yfcr-go", "Start session");
    ui.start.type = "button";
    ui.stop = el("button", "yfcr-btn", "Stop");
    ui.stop.type = "button";
    const row = el("div", "yfcr-row");
    row.append(ui.start, ui.stop);
    ui.derive = el("button", "yfcr-btn yfcr-wide", "Start from this chat's interests");
    ui.derive.type = "button";
    ui.derive.title = "The model works out your interests from this conversation, saves them, then curates your feed.";
    ui.setup = el("button", "yfcr-btn yfcr-wide", "Copy one-time setup text");
    ui.setup.type = "button";
    ui.setup.title = "Paste it into this chat's custom instructions so the model can start sessions by itself.";
    const auto = el("label", "yfcr-check");
    ui.auto = document.createElement("input");
    ui.auto.type = "checkbox";
    auto.append(ui.auto, el("span", null, "Press send automatically"));
    ui.panel.append(ui.status, row, ui.derive, auto, ui.setup,
      el("div", "yfcr-note", "Keep a YouTube Home tab open (its own window works best). Starting a session replaces what is in this chat's message box and tells the model how to call the tools. With the setup text in your custom instructions you can just ask the model to curate your feed."));
    root.append(ui.pill, ui.panel);
    document.documentElement.appendChild(root);

    // Docked to an edge, half hidden until hovered; draggable, position remembered per chat site.
    ui.dock = globalThis.YFC_PILL.attach(ui.pill, {
      key: `yfcrPillPos:${adapter.name}`, defaultTop: 0.4, defaultSide: "right",
      onChange: () => placePanel()
    });
    ui.pill.addEventListener("click", () => {
      ui.panel.hidden = !ui.panel.hidden;
      ui.pill.classList.toggle("yfcr-open", !ui.panel.hidden);
      ui.pill.setAttribute("aria-expanded", String(!ui.panel.hidden));
      placePanel();
    });
    ui.start.addEventListener("click", () => startSession());
    ui.derive.addEventListener("click", () => startSession({ derive: true }));
    ui.setup.addEventListener("click", copySetupText);
    ui.stop.addEventListener("click", () => stopSession("Session stopped."));
    ui.auto.addEventListener("change", async () => {
      st.settings = sanitize({ ...st.settings, relayAutoSend: ui.auto.checked });
      try { await chrome.storage.local.set({ yfcSettings: st.settings }); } catch (_) {}
    });
  }

  // Put the panel beside the docked pill, vertically centred on it.
  function placePanel() {
    if (!ui.panel || ui.panel.hidden) return;
    const left = ui.dock?.side() === "left";
    const height = ui.panel.offsetHeight || 220;
    const centre = (ui.dock?.top() ?? 0.4) * window.innerHeight;
    ui.panel.style.top = `${Math.min(Math.max(8, centre - height / 2), Math.max(8, window.innerHeight - height - 8))}px`;
    ui.panel.style.left = left ? "52px" : "auto";
    ui.panel.style.right = left ? "auto" : "52px";
  }

  function listeningText() {
    const watch = st.session.watch;
    const base = `Listening (${st.session.calls} call(s) so far).`;
    if (!watch?.nextAt) return base;
    const at = new Date(watch.nextAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
    return `${base} Next re-check about ${at} (${watch.cycle} of ${watch.maxCycles} done).`;
  }

  function render() {
    if (!ui.pill) return;
    const on = !!st.session && st.settings.relayEnabled;
    ui.pill.classList.toggle("yfcr-on", on);
    ui.pillLong.textContent = on ? "relay · on" : "relay";
    ui.start.disabled = ui.derive.disabled = !st.settings.relayEnabled || st.working;
    ui.stop.disabled = !st.session;
    ui.auto.checked = !!st.settings.relayAutoSend;
    ui.status.textContent = !st.settings.relayEnabled
      ? "The relay is switched off in the extension settings."
      : st.message || (on ? listeningText() : "Idle. Start a session to let this chat use your YouTube tab.");
  }
  function setMessage(message) { st.message = message; render(); }

  // --- messaging with the extension ---------------------------------------------------
  async function runCall(call) {
    try {
      return (await chrome.runtime.sendMessage({ type: "yfc-relay-call", method: call.method, params: call.params })) ||
        { ok: false, error: "no_response", message: "The extension did not answer." };
    } catch (error) {
      return { ok: false, error: "extension_unavailable", message: `${error?.message || error}. Reload this page.` };
    }
  }

  async function deliver(text) {
    const inserted = await adapter.setInput(text);
    if (!inserted) {
      setMessage("Could not find or fill this chat's message box. The relay needs an adapter fix for this site.");
      return false;
    }
    if (!st.settings.relayAutoSend) {
      setMessage("Inserted into the message box. Press send to continue.");
      return true;
    }
    const sent = await adapter.send();
    setMessage(sent ? "Sent. Waiting for the model…" : "Inserted, but sending failed. Press send yourself.");
    return sent;
  }

  // --- session control -----------------------------------------------------------------
  async function copySetupText() {
    let ok = false;
    try { await navigator.clipboard.writeText(P.SETUP_TEXT); ok = true; } catch (_) {}
    setMessage(ok
      ? "Copied. Paste it into this chat service's custom instructions / personal preferences, then you can simply ask the model to curate your YouTube feed."
      : "Clipboard blocked. Select and copy the setup text from the extension README (\"One-time setup\").");
  }

  async function startSession({ derive = false, auto = false } = {}) {
    if (st.working || !st.settings.relayEnabled) return;
    st.working = true;
    render();
    try {
      setMessage("Checking for a YouTube tab…");
      const probe = await runCall({ method: "getStatus", params: {} });
      if (!probe.ok) {
        const reason = probe.message || "Open https://www.youtube.com/ in another tab first, then try again.";
        setMessage(reason);
        // A model-started session has no human watching this panel: tell the chat what went wrong.
        if (auto) await deliver(`YFC could not start: ${reason}`);
        return;
      }
      const cfg = st.settings;
      const watch = cfg.watchEnabled ? { intervalMin: cfg.watchIntervalMin, maxCycles: cfg.watchMaxCycles, cycle: 0, nextAt: 0 } : null;
      st.session = {
        token: newToken(), startedAt: Date.now(), calls: 0, done: new Set(), watch, pending: true,
        maxCalls: watch ? Math.max(MAX_CALLS, 12 + watch.maxCycles * 8) : MAX_CALLS,
        baseFp: fingerprint(adapter.latestAssistantText())
      };
      st.lastText = "";
      saveSession();
      await deliver(P.buildRelayBootstrap(st.session.token, {
        deriveProfile: derive,
        watch: watch && { intervalMin: watch.intervalMin, maxCycles: watch.maxCycles },
        discovery: cfg.discoveryEnabled
      }));
    } finally {
      st.working = false;
      render();
    }
  }

  function stopSession(message) {
    st.session = null;
    clearTimeout(st.timer);
    clearTimeout(st.watchTimer);
    saveSession();
    setMessage(message || "Session stopped.");
  }

  // --- watch loop ------------------------------------------------------------------------
  function schedule() {
    clearTimeout(st.timer);
    st.timer = setTimeout(tick, DEBOUNCE_MS);
  }

  // Identity of the model's latest message (count + text): a re-check is only scheduled once
  // the model has produced something new since the session or the last re-check began.
  const fingerprint = (text) => {
    const count = adapter.assistantCount();
    return count ? `${count}:${P.hash(text)}` : "none"; // no assistant message yet: nothing new to react to
  };

  // --- keep watching: scheduled re-checks while the session runs ---------------------------
  function armWatch(delayMs) {
    clearTimeout(st.watchTimer);
    const watch = st.session?.watch;
    if (!watch) return;
    const delay = delayMs ?? globalThis.YFCR_WATCH_INTERVAL_MS ?? watch.intervalMin * 60000; // global: tests only
    watch.nextAt = Date.now() + delay;
    saveSession();
    st.watchTimer = setTimeout(onWatchTimer, delay);
    render();
  }

  async function onWatchTimer() {
    const session = st.session;
    const watch = session?.watch;
    if (!watch || !st.settings.relayEnabled) return;
    const quiet = !st.working && !adapter.isGenerating() &&
      P.extractCalls(adapter.latestAssistantText(), session.token).length === 0;
    if (!quiet || adapter.composerText()) { armWatch(globalThis.YFCR_RETRY_MS ?? 60000); return; } // never type over a draft
    if (watch.cycle >= watch.maxCycles) { stopSession(`Watch finished after ${watch.maxCycles} re-checks.`); return; }
    watch.cycle += 1;
    session.pending = true;
    session.baseFp = fingerprint(adapter.latestAssistantText());
    saveSession();
    setMessage(`Re-check ${watch.cycle} of ${watch.maxCycles}…`);
    await deliver(P.buildTickMessage(session.token, { cycle: watch.cycle, maxCycles: watch.maxCycles, discovery: st.settings.discoveryEnabled }));
  }

  const canModelStart = () =>
    st.settings.relayEnabled && st.settings.relayModelStart && adapter.name !== "generic";

  function startKeySeen(key) {
    try { return (JSON.parse(sessionStorage.getItem(STARTS_KEY) || "[]")).includes(key); } catch (_) { return false; }
  }
  function rememberStartKey(key) {
    try {
      const keys = JSON.parse(sessionStorage.getItem(STARTS_KEY) || "[]");
      keys.push(key);
      sessionStorage.setItem(STARTS_KEY, JSON.stringify(keys.slice(-50)));
    } catch (_) {}
  }

  async function tick() {
    if (!st.settings.relayEnabled || st.working) return;
    if (!st.session && !canModelStart()) return;
    if (adapter.isGenerating()) { schedule(); return; }
    const text = adapter.latestAssistantText();
    if (text !== st.lastText) { st.lastText = text; schedule(); return; } // still changing

    if (!st.session) {
      // The model asks to start by writing a line "YFC_START [derive]". Only honoured when
      // you sent a message in the last few minutes and this exact message was not handled
      // before, so opening an old chat that contains the line starts nothing.
      const request = P.parseStart(text);
      if (!request || Date.now() - st.userSentAt > START_WINDOW_MS) return;
      const key = `${adapter.assistantCount()}:${P.hash(text)}`;
      if (startKeySeen(key)) return;
      rememberStartKey(key);
      await startSession({ derive: request.derive, auto: true });
      return;
    }

    const token = st.session.token;
    const all = P.extractCalls(text, token);
    const calls = all.filter((c) => !st.session.done.has(c.key));
    if (!calls.length) {
      // The model's latest message has no tool call: a cycle just finished. Schedule the next re-check.
      if (all.length === 0 && st.session.pending && st.session.watch && fingerprint(text) !== st.session.baseFp) {
        st.session.pending = false;
        if (st.session.watch.cycle >= st.session.watch.maxCycles) stopSession(`Watch finished after ${st.session.watch.maxCycles} re-checks.`);
        else armWatch();
      }
      return;
    }

    st.working = true;
    try {
      const replies = [];
      for (const call of calls) {
        if (!st.session || st.session.token !== token) break;
        st.session.done.add(call.key); // mark first: a reload must never replay an action
        st.session.calls += 1;
        st.session.pending = true;
        saveSession();
        const limit = st.session.maxCalls || MAX_CALLS;
        if (st.session.calls > limit) {
          replies.push(P.formatResult(token, call.id, { ok: false, error: "call_limit_reached", message: `Session limit of ${limit} calls reached. Stop and summarise.` }));
          st.session = null;
          saveSession();
          break;
        }
        setMessage(`Running ${call.method}…`);
        replies.push(P.formatResult(token, call.id, await runCall(call)));
      }
      if (replies.length) await deliver(replies.join("\n"));
    } finally {
      st.working = false;
      render();
    }
  }

  // --- scheduled start: a link ending in #yfc-start=<one-time token> -------------------------------
  // Opened by the extension's daily schedule. The token must be accepted by the background
  // worker (single use, 5 minutes), so a web page cannot start a session by linking here.
  async function claimScheduledStart() {
    const match = /^#yfc-start=([0-9a-f]{12,64})$/.exec(location.hash);
    if (!match || !st.settings.relayEnabled) return;
    try { history.replaceState(null, "", location.pathname + location.search); } catch (_) {}
    let claim;
    try { claim = await chrome.runtime.sendMessage({ type: "yfc-claim-start", nonce: match[1] }); } catch (_) { return; }
    if (!claim?.ok) { setMessage("A scheduled start was refused (the link was invalid or expired)."); return; }
    setMessage("Scheduled run: waiting for the chat to load…");
    const started = Date.now();
    while (!adapter.findInput() && Date.now() - started < 45000) await new Promise((r) => setTimeout(r, 500));
    await new Promise((r) => setTimeout(r, globalThis.YFCR_SETTLE_MS ?? 1500));
    await startSession({ derive: !!claim.derive, auto: true });
  }

  // --- init -------------------------------------------------------------------------------
  async function init() {
    try {
      const saved = await chrome.storage.local.get(["yfcSettings"]);
      st.settings = sanitize(saved.yfcSettings);
    } catch (_) {}
    st.session = loadSession();
    buildUi();
    if (st.session) st.message = "Session resumed after reload.";
    render();

    new MutationObserver(() => { if (st.session || canModelStart()) schedule(); })
      .observe(document.body, { childList: true, subtree: true, characterData: true });

    // Remember when YOU last sent a message (real clicks / Enter only, never our own synthetic send).
    const trusted = (event) => event.isTrusted || globalThis.YFCR_TRUST_SYNTHETIC === true; // flag: tests only
    document.addEventListener("click", (event) => {
      if (trusted(event) && adapter.isSendTarget(event.target)) st.userSentAt = Date.now();
    }, true);
    document.addEventListener("keydown", (event) => {
      if (trusted(event) && event.key === "Enter" && !event.shiftKey && adapter.isComposerTarget(event.target)) st.userSentAt = Date.now();
    }, true);

    chrome.storage.onChanged.addListener((changes, area) => {
      if (area === "local" && changes.yfcSettings) {
        st.settings = sanitize(changes.yfcSettings.newValue);
        render();
      }
    });
    claimScheduledStart();
    if (st.session) {
      schedule();
      const watch = st.session.watch;
      if (watch?.nextAt) armWatch(Math.max(1000, watch.nextAt - Date.now()));
    }
  }

  init();
})();
