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

  load();
})();
