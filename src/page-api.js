// Runs in the page's MAIN world at document_start. Exposes:
//   * window.ytFeedCurator           — promise-based API for browser agents
//   * navigator.modelContext tools   — WebMCP, when the browser supports it
// All real work happens in the extension's isolated world (src/bridge.js).
(() => {
  "use strict";
  if (window.ytFeedCurator) return;

  const CALL_TIMEOUT_MS = 180000;
  const READY_TIMEOUT_MS = 15000;
  const pending = new Map();
  let seq = 0;
  let ready = false;
  let version = null;

  const TOOLS = [
    {
      name: "yfc_get_profile",
      method: "getProfile",
      readOnly: true,
      description:
        "Get the user's YouTube interest profile (free text), keyword fallback lists, available feedback actions and safety limits. Call this first.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: "yfc_set_profile",
      method: "setProfile",
      readOnly: false,
      description:
        "Save the user's interest profile (descriptive free text: what they want more of, what to avoid). Use it when the user asks you to derive their interests from your conversation. The previous profile is backed up.",
      inputSchema: {
        type: "object",
        properties: {
          profile: { type: "string", minLength: 20, description: "Interest profile text." },
          priorityTopics: { type: "array", items: { type: "string" }, description: "Optional keyword hints to prefer." },
          avoidTopics: { type: "array", items: { type: "string" }, description: "Optional keyword hints to avoid." }
        },
        required: ["profile"],
        additionalProperties: false
      }
    },
    {
      name: "yfc_search_videos",
      method: "searchVideos",
      readOnly: true,
      description:
        "Read-only YouTube search to discover new videos matching the user's interests (1-5 queries, optional upload period). Returns id, title, channel, duration, views, age, snippet and url. Never plays, likes or subscribes.",
      inputSchema: {
        type: "object",
        properties: {
          queries: { type: "array", items: { type: "string" }, minItems: 1, maxItems: 5 },
          period: { type: "string", enum: ["hour", "today", "week", "month", "year", "any"], description: "Upload period (default week)." },
          limit: { type: "integer", minimum: 1, maximum: 30, description: "Videos per query (default 8)." }
        },
        required: ["queries"],
        additionalProperties: false
      }
    },
    {
      name: "yfc_get_feed",
      method: "getFeed",
      readOnly: true,
      description:
        "Load the YouTube Home recommendations (scrolls to load more) and return structured cards: id, title, channel, duration, views, age, badges, isShort, isPlaylist and a weak keywordHint. Judge each card against the profile yourself. Works on YouTube Home, on a video page (sidebar recommendations) and on search results; the result says which surface was read.",
      inputSchema: {
        type: "object",
        properties: {
          limit: { type: "integer", minimum: 1, maximum: 100, description: "How many cards to load (default 20)." },
          scroll: { type: "boolean", description: "Scroll to load more than what is on screen (default true)." },
          viewportOnly: { type: "boolean", description: "Only cards currently visible on screen." },
          includeShorts: { type: "boolean", description: "Include Shorts (default false)." },
          surface: { type: "string", enum: ["home", "watch", "search"], description: "Chat relay only: which kind of open YouTube tab to read (default home)." }
        },
        additionalProperties: false
      }
    },
    {
      name: "yfc_apply_actions",
      method: "applyActions",
      readOnly: false,
      description:
        "Send YouTube feedback for cards by id: 'not_interested' (this video) or 'dont_recommend_channel'. Changes the user's account recommendations. Capped per call and per hour; use dryRun first for large batches and only act on cards that clearly conflict with the profile.",
      inputSchema: {
        type: "object",
        properties: {
          actions: {
            type: "array",
            minItems: 1,
            items: {
              type: "object",
              properties: {
                id: { type: "string", description: "Card id from yfc_get_feed." },
                action: { type: "string", enum: ["not_interested", "dont_recommend_channel"] }
              },
              required: ["id"],
              additionalProperties: false
            }
          },
          dryRun: { type: "boolean", description: "Check that cards/menus are reachable without clicking anything." }
        },
        required: ["actions"],
        additionalProperties: false
      }
    },
    {
      name: "yfc_get_status",
      method: "getStatus",
      readOnly: true,
      description: "Current extension status: page, busy flags, agent-control switch and remaining hourly quota.",
      inputSchema: { type: "object", properties: {}, additionalProperties: false }
    },
    {
      name: "yfc_get_log",
      method: "getLog",
      readOnly: true,
      description: "Recent action history (newest first) with per-item status and verification.",
      inputSchema: {
        type: "object",
        properties: { limit: { type: "integer", minimum: 1, maximum: 100 } },
        additionalProperties: false
      }
    }
  ];

  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const msg = event.data;
    if (!msg || msg.source !== "yfc-ext") return;
    if (msg.type === "pong") {
      ready = true;
      version = msg.version || version;
    } else if (msg.type === "result") {
      const entry = pending.get(msg.id);
      if (!entry) return;
      pending.delete(msg.id);
      clearTimeout(entry.timer);
      if (msg.ok) entry.resolve(msg.result);
      else entry.reject(new Error(msg.error || "Extension call failed"));
    }
  });

  const send = (message) => window.postMessage({ source: "yfc-page", ...message }, location.origin);

  async function ensureReady() {
    const started = Date.now();
    while (!ready) {
      if (Date.now() - started > READY_TIMEOUT_MS) {
        throw new Error("YouTube Feed Curator is not ready. Is the extension enabled and is this a youtube.com page?");
      }
      send({ type: "ping" });
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }

  async function call(method, params) {
    await ensureReady();
    const clean = JSON.parse(JSON.stringify(params ?? {}));
    return new Promise((resolve, reject) => {
      const id = `yfc-${Date.now().toString(36)}-${(seq += 1)}`;
      const timer = setTimeout(() => {
        pending.delete(id);
        reject(new Error(`ytFeedCurator.${method} timed out`));
      }, CALL_TIMEOUT_MS);
      pending.set(id, { resolve, reject, timer });
      send({ type: "call", id, method, params: clean });
    });
  }

  const api = {
    getProfile: () => call("getProfile"),
    setProfile: (params) => call("setProfile", typeof params === "string" ? { profile: params } : params),
    searchVideos: (params) => call("searchVideos", Array.isArray(params) ? { queries: params } : typeof params === "string" ? { queries: [params] } : params),
    getFeed: (params) => call("getFeed", params),
    applyActions: (actions, options) =>
      call("applyActions", Array.isArray(actions) ? { ...(options || {}), actions } : (actions || {})),
    getStatus: () => call("getStatus"),
    getLog: (params) => call("getLog", params),
    describe: () => ({
      name: "YouTube Feed Curator",
      version,
      workflow: ["getProfile()", "getFeed({limit})", "applyActions([{id, action}], {dryRun})", "getLog()"],
      tools: TOOLS.map(({ name, method, description, inputSchema }) => ({ name, method, description, inputSchema }))
    })
  };

  Object.defineProperty(window, "ytFeedCurator", { value: Object.freeze(api), enumerable: true });

  // --- WebMCP (navigator.modelContext), feature-detected -------------------------
  function toMcpTool(tool) {
    return {
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      annotations: { readOnlyHint: tool.readOnly },
      async execute(args) {
        try {
          const result = await call(tool.method, args || {});
          return { content: [{ type: "text", text: JSON.stringify(result) }] };
        } catch (error) {
          return {
            content: [{ type: "text", text: JSON.stringify({ ok: false, error: String(error?.message || error) }) }],
            isError: true
          };
        }
      }
    };
  }

  function registerWebMcp() {
    const context = navigator.modelContext;
    if (!context) return;
    const tools = TOOLS.map(toMcpTool);
    try {
      if (typeof context.registerTool === "function") {
        for (const tool of tools) {
          try { context.registerTool(tool); } catch (error) { console.debug("YFC WebMCP:", tool.name, error); }
        }
      } else if (typeof context.provideContext === "function") {
        context.provideContext({ tools });
      }
    } catch (error) {
      console.debug("YFC WebMCP registration failed", error);
    }
  }
  registerWebMcp();
})();
