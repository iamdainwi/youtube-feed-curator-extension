// Read-only YouTube search for the discovery feature. Fetches the normal results
// page (same origin, no navigation) and reads the embedded ytInitialData JSON.
// Best-effort: YouTube changes this structure; unparseable pages return no videos.
(() => {
  "use strict";

  const YFC = globalThis.YFC;
  const P = globalThis.YFC_PROTOCOL;

  // YouTube's upload-date filter values (the `sp` query parameter).
  const PERIODS = {
    any: "",
    hour: "EgIIAQ==",
    today: "EgIIAg==",
    week: "EgIIAw==",
    month: "EgIIBA==",
    year: "EgIIBQ=="
  };
  const DURATION_RE = /^\d{1,2}:\d{2}(?::\d{2})?$/;

  const text = (node) => {
    if (!node) return "";
    if (typeof node === "string") return node;
    if (node.simpleText) return node.simpleText;
    if (node.content) return node.content;
    if (Array.isArray(node.runs)) return node.runs.map((r) => r.text || "").join("");
    return "";
  };

  function extractInitialData(html) {
    const marker = /ytInitialData\s*=\s*\{/.exec(html);
    if (!marker) return null;
    const start = marker.index + marker[0].length - 1;
    const end = P.matchEnd(html, start);
    if (end < 0) return null;
    try { return JSON.parse(html.slice(start, end + 1)); } catch (_) { return null; }
  }

  function fromVideoRenderer(v) {
    if (!v?.videoId) return null;
    const url = v.navigationEndpoint?.commandMetadata?.webCommandMetadata?.url || "";
    const isShort = url.startsWith("/shorts/") ||
      (v.thumbnailOverlays || []).some((o) => o.thumbnailOverlayTimeStatusRenderer?.style === "SHORTS");
    const live = (v.badges || []).some((b) => /live/i.test(b.metadataBadgeRenderer?.label || ""));
    return {
      id: v.videoId,
      title: text(v.title),
      channel: text(v.ownerText) || text(v.longBylineText),
      duration: text(v.lengthText),
      views: text(v.viewCountText) || text(v.shortViewCountText),
      age: text(v.publishedTimeText),
      snippet: (v.detailedMetadataSnippets?.[0] ? text(v.detailedMetadataSnippets[0].snippetText) : text(v.descriptionSnippet)).slice(0, 200),
      isShort,
      live
    };
  }

  function fromLockup(v) {
    if (!v?.contentId || !/VIDEO/i.test(v.contentType || "")) return null;
    const meta = v.metadata?.lockupMetadataViewModel;
    const rows = meta?.metadata?.contentMetadataViewModel?.metadataRows || [];
    const parts = rows.flatMap((row) => (row.metadataParts || []).map((part) => text(part.text)).filter(Boolean));
    let duration = "";
    (function find(node, depth) {
      if (duration || !node || typeof node !== "object" || depth > 8) return;
      if (typeof node.text === "string" && DURATION_RE.test(node.text.trim())) { duration = node.text.trim(); return; }
      for (const value of Object.values(node)) find(value, depth + 1);
    })(v.contentImage, 0);
    return {
      id: v.contentId,
      title: text(meta?.title),
      channel: parts[0] || "",
      duration,
      views: parts.find((p) => /views?/i.test(p)) || "",
      age: parts.find((p) => /ago/i.test(p)) || "",
      snippet: "",
      isShort: false,
      live: false
    };
  }

  function parseResults(html) {
    const data = extractInitialData(String(html || ""));
    if (!data) return [];
    const found = [];
    const stack = [data];
    while (stack.length && found.length < 200) {
      const node = stack.pop();
      if (!node || typeof node !== "object") continue;
      if (Array.isArray(node)) { for (let i = node.length - 1; i >= 0; i -= 1) stack.push(node[i]); continue; }
      if (node.videoRenderer) found.push(fromVideoRenderer(node.videoRenderer));
      else if (node.lockupViewModel) found.push(fromLockup(node.lockupViewModel));
      else for (const value of Object.values(node)) stack.push(value);
    }
    const seen = new Set();
    return found.filter((v) => v && v.title && !seen.has(v.id) && seen.add(v.id));
  }

  async function search({ queries, period = "week", limit = 10 }) {
    const groups = [];
    const seen = new Set();
    for (const query of queries) {
      const url = new URL("/results", location.origin);
      url.searchParams.set("search_query", query);
      if (PERIODS[period]) url.searchParams.set("sp", PERIODS[period]);
      try {
        const response = await fetch(url.toString(), { credentials: "same-origin" });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const videos = parseResults(await response.text())
          .filter((v) => !v.isShort && !seen.has(v.id))
          .slice(0, limit);
        for (const v of videos) seen.add(v.id);
        groups.push({ query, count: videos.length, videos: videos.map(({ isShort, ...rest }) => ({ ...rest, url: `https://www.youtube.com/watch?v=${rest.id}` })) });
      } catch (error) {
        groups.push({ query, count: 0, videos: [], error: String(error?.message || error) });
      }
      await YFC.sleep(350);
    }
    return groups;
  }

  YFC.search = { PERIODS, parseResults, search };
})();
