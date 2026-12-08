// The on-page review panel: manual scan/approve flow plus live agent activity.
(() => {
  "use strict";

  const YFC = globalThis.YFC;
  const P = globalThis.YFC_PROTOCOL;
  const ui = {};
  let panel = null;
  let armTimer = null;
  let armed = false;

  const el = (tag, className, text) => {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  };
  const isActionable = (c) => c.keywordHint.type !== "short" && c.keywordHint.type !== "unknown";
  const selectedBatch = () => YFC.state.candidates.filter((c) => c.selected && isActionable(c));
  const busy = () => YFC.state.busy || YFC.state.scanning;

  function setStatus(message) {
    if (ui.status) ui.status.textContent = message;
  }

  function disarm() {
    armed = false;
    clearTimeout(armTimer);
    ui.apply?.classList.remove("yfc-armed");
    updateControls();
  }

  function buildPanel() {
    panel = el("aside", "yfc-panel");
    syncPanelSide();
    panel.setAttribute("role", "dialog");
    panel.setAttribute("aria-label", "YouTube Feed Curator");

    // header
    const header = el("div", "yfc-header");
    const heading = el("div");
    heading.append(el("div", "yfc-kicker", "YOUTUBE FEED CURATOR"), el("div", "yfc-heading", "Review your recommendations"));
    const close = el("button", "yfc-close", "×");
    close.type = "button";
    close.setAttribute("aria-label", "Close curator");
    close.addEventListener("click", closePanel);
    header.append(heading, close);

    const body = el("div", "yfc-body");

    // interest profile + toggles
    const rules = el("section", "yfc-rules");
    rules.append(el("div", "yfc-section-title", "Your interest profile"));
    ui.profile = el("p", "yfc-profile");
    const settingsBtn = el("button", "yfc-link", "Edit profile & limits in settings");
    settingsBtn.type = "button";
    settingsBtn.addEventListener("click", () => {
      try { chrome.runtime.sendMessage({ type: "yfc-open-options" }); } catch (_) {}
    });
    rules.append(ui.profile, settingsBtn);

    const toggle = (labelText, key, onChange) => {
      const label = el("label", "yfc-toggle");
      const input = document.createElement("input");
      input.type = "checkbox";
      input.addEventListener("change", async () => {
        await YFC.saveSettings({ [key]: input.checked });
        onChange?.(input.checked);
      });
      label.append(input, el("span", null, labelText));
      rules.appendChild(label);
      return input;
    };
    ui.shorts = toggle("Hide Shorts locally on this browser", "hideShortsLocally", (on) => {
      YFC.applyShortsFilter?.();
      setStatus(on ? "Shorts are hidden locally in this browser." : "Local Shorts hiding is off.");
    });
    ui.agent = toggle("Allow AI agents to apply actions (page API)", "agentControl", (on) =>
      setStatus(on ? "Agent control is on: agents may call applyActions within the caps." : "Agent control is off: agents can read but not apply."));

    const note = el("div", "yfc-note",
      "Scanning never changes your account. Agents can read the feed and, when allowed, apply feedback within the hourly and per-call caps. Manual batches need a second click to confirm. Shorts hiding is local only.");

    // scan controls
    const scanRow = el("div", "yfc-scan-row");
    ui.mode = document.createElement("select");
    ui.mode.className = "yfc-action-select";
    ui.mode.setAttribute("aria-label", "How many recommendations to scan");
    for (const [value, text] of [["viewport", "Visible on screen"], ["20", "Load ~20 (scrolls)"], ["50", "Load ~50 (scrolls)"]]) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = text;
      ui.mode.appendChild(option);
    }
    ui.scan = el("button", "yfc-primary", "Scan feed");
    ui.scan.type = "button";
    ui.scan.id = "yfc-scan";
    ui.scan.addEventListener("click", runScan);
    scanRow.append(ui.mode, ui.scan);

    ui.status = el("div", "yfc-status", "Ready. Open Home and scan the recommendations.");
    ui.status.id = "yfc-status";
    ui.status.setAttribute("role", "status");

    ui.list = el("div", "yfc-list");
    ui.list.id = "yfc-list";

    const footer = el("div", "yfc-footer");
    ui.apply = el("button", "yfc-apply", "Apply approved batch");
    ui.apply.type = "button";
    ui.apply.id = "yfc-apply";
    ui.apply.disabled = true;
    ui.apply.addEventListener("click", onApplyClick);
    footer.appendChild(ui.apply);

    // agent activity + instructions
    const activity = el("details", "yfc-details");
    activity.open = true;
    activity.append(el("summary", null, "Agent & action activity"));
    ui.activity = el("div", "yfc-activity");
    activity.appendChild(ui.activity);

    const how = el("details", "yfc-details");
    how.append(el("summary", null, "Agent instructions"));
    how.append(el("pre", "yfc-pre",
      "window.ytFeedCurator (also WebMCP tools yfc_*)\n" + YFC.api.INSTRUCTIONS +
      "\n\nDOM fallback: press “Scan feed”, read the JSON in #yfc-feed-data, tick the checkboxes of unwanted videos, then press “Apply approved batch” twice (second press confirms)."));

    // copy / paste mode: works with any chat LLM, no integration needed
    const manual = el("details", "yfc-details");
    manual.append(el("summary", null, "Use with any chat LLM (copy / paste)"));
    manual.append(el("div", "yfc-small-note", "1) Scan the feed. 2) Copy the prompt into Claude, ChatGPT, Gemini… 3) Paste its JSON answer below. 4) Review, then apply."));
    ui.copy = el("button", "yfc-secondary", "Copy prompt for chat LLM");
    ui.copy.type = "button";
    ui.copy.addEventListener("click", copyPrompt);
    ui.answer = document.createElement("textarea");
    ui.answer.className = "yfc-answer";
    ui.answer.rows = 4;
    ui.answer.placeholder = 'Paste the LLM\'s answer here, e.g. {"actions":[{"id":"…","action":"not_interested"}]}';
    ui.answer.setAttribute("aria-label", "Paste the chat LLM's answer");
    ui.review = el("button", "yfc-secondary", "Review pasted answer");
    ui.review.type = "button";
    ui.review.addEventListener("click", reviewAnswer);
    manual.append(ui.copy, ui.answer, ui.review);

    body.append(rules, note, scanRow, ui.status, ui.list, footer, manual, activity, how);
    panel.append(header, body);
    YFC.getRoot().appendChild(panel);
    refreshSettingsView();
    renderCandidates();
    renderActivity();
    updateControls();
  }

  // Open the panel on the same side of the screen as the docked launcher.
  function syncPanelSide() {
    panel?.classList.toggle("yfc-panel-left", YFC.pill?.side() === "left");
  }

  function closePanel() {
    if (!panel) return;
    disarm();
    panel.remove();
    panel = null;
    for (const key of Object.keys(ui)) delete ui[key];
    const launcher = document.querySelector(`#${YFC.ROOT_ID} .yfc-launcher`);
    launcher?.setAttribute("aria-expanded", "false");
    launcher?.classList.remove("yfc-open");
  }

  function togglePanel() {
    if (panel) closePanel();
    else {
      buildPanel();
      const launcher = document.querySelector(`#${YFC.ROOT_ID} .yfc-launcher`);
      launcher?.setAttribute("aria-expanded", "true");
      launcher?.classList.add("yfc-open");
    }
  }

  function refreshSettingsView() {
    if (!panel) return;
    ui.profile.textContent = YFC.settings.profile || "No profile set yet — add one in settings so agents know your interests.";
    ui.shorts.checked = !!YFC.settings.hideShortsLocally;
    ui.agent.checked = !!YFC.settings.agentControl;
  }

  async function runScan() {
    if (busy()) return;
    const mode = ui.mode.value;
    setStatus("Scanning…");
    const params = mode === "viewport"
      ? { viewportOnly: true, includeShorts: true }
      : { limit: Number(mode), scroll: true, includeShorts: true };
    const result = await YFC.api.getFeed(params);
    if (!result.ok) { setStatus(result.message || "Scan failed."); return; }
    const avoid = result.cards.filter((c) => c.keywordHint.type === "avoid").length;
    const shorts = result.cards.filter((c) => c.isShort).length;
    const extra = result.notes.length ? ` ${result.notes[0]}` : "";
    setStatus(`Scanned ${result.count} cards. ${avoid} avoid-keyword matches; ${shorts} Shorts. No account changes made.${extra}`);
  }

  function renderCandidates() {
    if (!panel) return;
    ui.list.replaceChildren();
    const candidates = YFC.state.candidates;
    if (!candidates.length) {
      ui.list.appendChild(el("div", "yfc-empty", "No cards scanned yet. Press “Scan feed”."));
      updateControls();
      return;
    }
    for (const candidate of candidates) {
      const hint = candidate.keywordHint;
      const card = el("article", "yfc-candidate");
      card.dataset.yfcId = candidate.id;
      const top = el("div", "yfc-candidate-top");
      const checkbox = document.createElement("input");
      checkbox.type = "checkbox";
      checkbox.checked = candidate.selected;
      checkbox.disabled = !isActionable(candidate);
      checkbox.setAttribute("aria-label", `Select ${candidate.title}`);
      checkbox.addEventListener("change", () => { candidate.selected = checkbox.checked; disarm(); });

      const content = el("div", "yfc-candidate-content");
      const title = el("a", "yfc-candidate-title", candidate.title);
      title.href = candidate.href;
      title.target = "_blank";
      title.rel = "noopener noreferrer";
      const meta = [candidate.channel, candidate.duration, candidate.views, candidate.age].filter(Boolean).join(" · ");
      content.append(title, el("div", "yfc-channel", meta), el("div", `yfc-tag yfc-${hint.type}`, hint.label));
      top.append(checkbox, content);
      card.appendChild(top);

      if (isActionable(candidate)) {
        const controls = el("div", "yfc-controls");
        const select = document.createElement("select");
        select.className = "yfc-action-select";
        select.setAttribute("aria-label", `Action for ${candidate.title}`);
        for (const [value, spec] of Object.entries(YFC.actions.ACTIONS)) {
          const option = document.createElement("option");
          option.value = value;
          option.textContent = spec.label;
          if (value === "dont_recommend_channel" && !candidate.channelAvailable) {
            option.disabled = true;
            option.textContent = "Don't recommend channel (channel unavailable)";
          }
          select.appendChild(option);
        }
        select.value = candidate.action;
        select.addEventListener("change", () => { candidate.action = select.value; });
        controls.appendChild(select);
        card.appendChild(controls);
      } else if (hint.type === "short") {
        card.appendChild(el("div", "yfc-small-note", "Shorts are hidden locally when the toggle is on. No account feedback is sent."));
      }
      if (candidate.reason) card.appendChild(el("div", "yfc-reason", `LLM: ${candidate.reason}`));
      if (candidate.resultMessage) {
        card.appendChild(el("div", `yfc-result ${candidate.resultOk ? "yfc-result-ok" : "yfc-result-fail"}`, candidate.resultMessage));
      }
      ui.list.appendChild(card);
    }
    updateControls();
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); return true; } catch (_) { /* fall back */ }
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.style.cssText = "position:fixed;left:-9999px;opacity:0";
      document.body.appendChild(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch (_) { return false; }
  }

  async function copyPrompt() {
    const cards = YFC.state.candidates.filter((c) => isActionable(c) && c.titleAvailable);
    if (!cards.length) { setStatus("Scan the feed first: there are no cards to put in the prompt."); return; }
    const prompt = P.buildCopyPastePrompt({ profile: YFC.settings.profile, cards });
    if (await copyText(prompt)) {
      setStatus(`Copied a prompt with ${cards.length} videos (${prompt.length} characters). Paste it into your chat, then paste the answer below.`);
    } else {
      ui.answer.value = prompt;
      ui.answer.select();
      setStatus("The clipboard was blocked. The prompt is in the box below: copy it from there, then replace it with the model's answer.");
    }
  }

  function reviewAnswer() {
    const actions = P.extractDecision(ui.answer.value);
    if (!actions) { setStatus("No JSON answer found. Paste the model's reply, which should contain {\"actions\":[…]}."); return; }
    const byId = new Map(YFC.state.candidates.map((c) => [c.id, c]));
    for (const c of YFC.state.candidates) { c.selected = false; c.reason = ""; }
    let matched = 0;
    const unknown = [];
    for (const item of actions) {
      const candidate = byId.get(item.id);
      if (!candidate || !isActionable(candidate)) { unknown.push(item.id); continue; }
      candidate.selected = true;
      candidate.reason = item.reason;
      candidate.action = item.action === "dont_recommend_channel" && !candidate.channelAvailable ? "not_interested" : item.action;
      matched += 1;
    }
    disarm();
    YFC.emit("candidates");
    setStatus(`Marked ${matched} video(s) from the answer.` +
      (unknown.length ? ` Ignored ${unknown.length} id(s) that are not in the scanned list (${unknown.slice(0, 3).join(", ")}).` : "") +
      (matched ? " Review them, then press Apply approved batch twice." : ""));
  }

  function renderActivity() {
    if (!panel) return;
    ui.activity.replaceChildren();
    const entries = YFC.logEntries.slice(-8).reverse();
    if (!entries.length) {
      ui.activity.appendChild(el("div", "yfc-small-note", "No actions yet."));
      return;
    }
    for (const e of entries) {
      const time = new Date(e.t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      const flag = e.dryRun ? "dry-run" : e.status;
      const row = el("div", `yfc-log yfc-log-${e.status === "applied" || e.status === "dry_run" ? "ok" : "fail"}`);
      row.textContent = `${time} · ${e.source} · ${flag} · ${e.action === "set_profile" ? "profile" : e.action === "dont_recommend_channel" ? "channel" : "video"} · ${e.title || e.id}`;
      row.title = e.message || "";
      ui.activity.appendChild(row);
    }
  }

  function updateControls() {
    if (!panel) return;
    const n = selectedBatch().length;
    ui.scan.disabled = busy();
    ui.apply.disabled = n === 0 || busy();
    if (armed && n) ui.apply.textContent = `Confirm: apply ${n} action(s) to YouTube`;
    else ui.apply.textContent = n ? `Apply approved batch (${n})` : "Apply approved batch";
  }

  async function onApplyClick() {
    const batch = selectedBatch();
    if (!batch.length || busy()) return;
    if (!armed) {
      armed = true;
      ui.apply.classList.add("yfc-armed");
      updateControls();
      setStatus("Press the button again within 8 seconds to confirm. Only the selected cards will be processed.");
      armTimer = setTimeout(disarm, 8000);
      return;
    }
    disarm();
    setStatus(`Applying ${batch.length} approved action(s)…`);
    const result = await YFC.actions.applyActions(batch.map(({ id, action }) => ({ id, action })), { source: "panel" });
    if (!result.ok) { setStatus(result.message); return; }
    const first = result.results.find((r) => r.status === "failed" || r.status === "skipped");
    setStatus(`Batch finished: ${result.applied} applied, ${result.failed} failed, ${result.skipped} skipped. ` +
      (first ? `First issue: ${first.message}` : "Check YouTube's Undo notice for each action."));
  }

  YFC.on("candidates", renderCandidates);
  YFC.on("log", renderActivity);
  YFC.on("busy", updateControls);
  YFC.on("settings", refreshSettingsView);
  YFC.on("pillmoved", syncPanelSide);
  YFC.on("progress", (p) => setStatus(`${p.dryRun ? "Dry run" : "Applying"}: ${p.index} of ${p.total}…`));

  YFC.togglePanel = togglePanel;
  YFC.closePanel = closePanel;
})();
