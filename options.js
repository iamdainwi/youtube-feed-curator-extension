(() => {
  "use strict";

  const { sanitize } = globalThis.YFC_SHARED;
  const $ = (id) => document.getElementById(id);
  const parseList = (text) => text.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);

  let profileBackup = "";

  function showBackup() {
    $("restoreProfile").hidden = !profileBackup;
  }

  function fill(settings) {
    profileBackup = settings.profileBackup || "";
    showBackup();
    $("profile").value = settings.profile;
    $("priorityTopics").value = settings.priorityTopics.join("\n");
    $("avoidTopics").value = settings.avoidTopics.join("\n");
    $("agentControl").checked = settings.agentControl;
    $("hideShortsLocally").checked = settings.hideShortsLocally;
    $("maxPerCall").value = settings.maxPerCall;
    $("maxPerHour").value = settings.maxPerHour;
    $("actionDelayMs").value = settings.actionDelayMs;
    $("relayEnabled").checked = settings.relayEnabled;
    $("relayAutoSend").checked = settings.relayAutoSend;
    $("relayModelStart").checked = settings.relayModelStart;
    $("watchEnabled").checked = settings.watchEnabled;
    $("watchIntervalMin").value = settings.watchIntervalMin;
    $("watchMaxCycles").value = settings.watchMaxCycles;
    $("discoveryEnabled").checked = settings.discoveryEnabled;
    $("scheduleEnabled").checked = settings.scheduleEnabled;
    $("scheduleTime").value = settings.scheduleTime;
    $("scheduleChat").value = settings.scheduleChat;
    $("scheduleDerive").checked = settings.scheduleDerive;
  }

  function read() {
    return sanitize({
      profile: $("profile").value.trim(),
      priorityTopics: parseList($("priorityTopics").value),
      avoidTopics: parseList($("avoidTopics").value),
      agentControl: $("agentControl").checked,
      hideShortsLocally: $("hideShortsLocally").checked,
      maxPerCall: $("maxPerCall").value,
      maxPerHour: $("maxPerHour").value,
      actionDelayMs: $("actionDelayMs").value,
      relayEnabled: $("relayEnabled").checked,
      relayAutoSend: $("relayAutoSend").checked,
      relayModelStart: $("relayModelStart").checked,
      watchEnabled: $("watchEnabled").checked,
      watchIntervalMin: $("watchIntervalMin").value,
      watchMaxCycles: $("watchMaxCycles").value,
      discoveryEnabled: $("discoveryEnabled").checked,
      scheduleEnabled: $("scheduleEnabled").checked,
      scheduleTime: $("scheduleTime").value,
      scheduleChat: $("scheduleChat").value,
      scheduleDerive: $("scheduleDerive").checked,
      profileBackup
    });
  }

  let savedTimer;
  function flash(message) {
    $("saved").textContent = message;
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => { $("saved").textContent = ""; }, 3000);
  }

  function renderLog(entries) {
    const box = $("log");
    box.replaceChildren();
    if (!entries.length) {
      const p = document.createElement("p");
      p.className = "hint";
      p.textContent = "No actions recorded yet.";
      box.appendChild(p);
      return;
    }
    for (const e of entries.slice(-30).reverse()) {
      const row = document.createElement("div");
      const ok = e.status === "applied" || e.status === "dry_run";
      row.className = `log-row ${ok ? "ok" : "fail"}`;
      const when = new Date(e.t).toLocaleString();
      row.textContent = `${when} · ${e.source} · ${e.dryRun ? "dry-run" : e.status} · ${e.action} · ${e.title || e.id} — ${e.message || ""}`;
      box.appendChild(row);
    }
  }

  async function load() {
    const saved = await chrome.storage.local.get(["yfcSettings", "yfcLog"]);
    fill(sanitize(saved.yfcSettings));
    renderLog(Array.isArray(saved.yfcLog) ? saved.yfcLog : []);
  }

  $("form").addEventListener("submit", async (event) => {
    event.preventDefault();
    const settings = read();
    await chrome.storage.local.set({ yfcSettings: settings });
    fill(settings);
    flash("Saved.");
  });
  $("reset").addEventListener("click", () => {
    fill(sanitize({}));
    flash("Defaults restored — press Save to keep them.");
  });
  $("clearLog").addEventListener("click", async () => {
    await chrome.storage.local.set({ yfcLog: [] });
    renderLog([]);
  });
  $("restoreProfile").addEventListener("click", () => {
    $("profile").value = profileBackup;
    flash("Previous profile restored in the box — press Save to keep it.");
  });
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local") return;
    if (changes.yfcLog) renderLog(changes.yfcLog.newValue || []);
    if (changes.yfcSettings) {
      // An agent saved a new profile while this page was open.
      const next = sanitize(changes.yfcSettings.newValue);
      profileBackup = next.profileBackup;
      showBackup();
      if (document.activeElement !== $("profile")) $("profile").value = next.profile;
    }
  });

  // ---- extra chat sites ---------------------------------------------------------------
  const PRESETS = [
    ["Perplexity", "https://www.perplexity.ai"],
    ["DeepSeek", "https://chat.deepseek.com"],
    ["Microsoft Copilot", "https://copilot.microsoft.com"],
    ["Grok", "https://grok.com"],
    ["Mistral Le Chat", "https://chat.mistral.ai"]
  ];
  const send = (message) => chrome.runtime.sendMessage(message);
  const siteStatus = (text) => { $("siteStatus").textContent = text; };

  async function enableSite(origin) {
    const granted = await chrome.permissions.request({ origins: [`${origin}/*`] }); // needs this click
    if (!granted) { siteStatus("Permission was not granted."); return; }
    const result = await send({ type: "yfc-add-chat-site", origin });
    siteStatus(result?.ok ? `Enabled on ${origin}. Reload any open tabs of that site.` : (result?.message || "Could not enable the site."));
    renderSites();
  }
  async function disableSite(origin) {
    await send({ type: "yfc-remove-chat-site", origin });
    try { await chrome.permissions.remove({ origins: [`${origin}/*`] }); } catch (_) {}
    renderSites();
  }

  async function renderSites() {
    const saved = await chrome.storage.local.get(["yfcExtraChatOrigins"]);
    const enabled = Array.isArray(saved.yfcExtraChatOrigins) ? saved.yfcExtraChatOrigins : [];
    const box = $("sites");
    box.replaceChildren();
    const known = new Map(PRESETS.map(([name, origin]) => [origin, name]));
    const rows = [...PRESETS.map(([name, origin]) => ({ name, origin })), ...enabled.filter((o) => !known.has(o)).map((origin) => ({ name: origin, origin }))];
    for (const { name, origin } of rows) {
      const row = document.createElement("div");
      row.className = "site-row";
      const on = enabled.includes(origin);
      const label = document.createElement("span");
      label.textContent = `${name} — ${on ? "enabled" : "off"}`;
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = on ? "Disable" : "Enable";
      button.addEventListener("click", () => (on ? disableSite(origin) : enableSite(origin)));
      row.append(label, button);
      box.appendChild(row);
    }
  }
  $("addSite").addEventListener("click", () => {
    let origin = "";
    try { origin = new URL($("customSite").value.trim()).origin; } catch (_) {}
    if (!origin.startsWith("https://")) { siteStatus("Enter a full https:// address."); return; }
    enableSite(origin);
  });
  $("runNow").addEventListener("click", async () => {
    $("runNowStatus").textContent = "Starting… (uses the saved settings)";
    const result = await send({ type: "yfc-run-schedule-now" });
    $("runNowStatus").textContent = result?.ok ? "Opened the windows." : `Could not start: ${result?.error || "unknown"}. Is the schedule enabled and saved?`;
  });

  load();
  renderSites();
})();
