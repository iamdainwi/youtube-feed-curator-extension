// Smoke test: run the extension's scripts against a fake YouTube-like DOM in jsdom.
const fs = require("fs");
const path = require("path");
const { JSDOM } = require("jsdom");

const EXT = require("path").resolve(__dirname, "..");
const dom = new JSDOM(`<!DOCTYPE html><html><body>
<ytd-app><ytd-rich-grid-renderer id="grid"></ytd-rich-grid-renderer><div id="popups"></div></ytd-app></body></html>`,
  { url: "https://www.youtube.com/", runScripts: "outside-only", pretendToBeVisual: true });
const w = dom.window;

// --- jsdom gaps: layout, innerText, scrolling, postMessage source ------------
Object.defineProperty(w.HTMLElement.prototype, "offsetWidth", { get() { return this.hasAttribute("hidden") || this.style.display === "none" ? 0 : 100; } });
Object.defineProperty(w.HTMLElement.prototype, "offsetHeight", { get() { return this.offsetWidth; } });
w.Element.prototype.getClientRects = function () { return this.offsetWidth ? [{ width: 1, height: 1 }] : []; };
w.Element.prototype.getBoundingClientRect = function () { return { width: 100, height: 100, top: 10, left: 10, bottom: 110, right: 110 }; };
Object.defineProperty(w.HTMLElement.prototype, "innerText", {
  get() {
    const out = [];
    const walk = (n) => { if (n.nodeType === 3) { const t = n.textContent.trim(); if (t) out.push(t); } else n.childNodes.forEach(walk); };
    walk(this);
    return out.join("\n");
  }
});
w.Element.prototype.scrollIntoView = () => {};
w.scrollBy = () => {}; w.scrollTo = () => {};
const realPost = w.postMessage.bind(w);
w.postMessage = (data, origin) => setTimeout(() => w.dispatchEvent(new w.MessageEvent("message", { data, source: w, origin: w.location.origin })), 0);

// --- chrome stubs ------------------------------------------------------------
const store = {};
w.chrome = {
  runtime: { getManifest: () => ({ version: "9.9.9" }), sendMessage() {}, id: "x", onMessage: { addListener(fn) { w.__msgListener = fn; } } },
  storage: {
    local: {
      get: async (keys) => Object.fromEntries(keys.map((k) => [k, store[k]]).filter(([, v]) => v !== undefined)),
      set: async (obj) => Object.assign(store, JSON.parse(JSON.stringify(obj)))
    },
    onChanged: { addListener() {} }
  }
};

// --- fake feed ---------------------------------------------------------------
const videos = [
  ["aaa11111111", "Understanding Rust ownership: a systems programming tutorial", "Code Academy", "12:06", "1.2M views", "3 days ago"],
  ["bbb22222222", "SHOCKING celebrity gossip you won't believe!!", "Drama Daily", "8:15", "5.1M views", "1 day ago"],
  ["ccc33333333", "Cooking pasta at midnight", "Chef Joe", "5:00", "10K views", "2 weeks ago"],
  ["ddd44444444", "Insane prank gone wrong", "PrankTV", "3:21", "900K views", "5 days ago"]
];
const grid = w.document.getElementById("grid");
for (const [id, title, channel, dur, views, age] of videos) {
  const item = w.document.createElement("ytd-rich-item-renderer");
  item.innerHTML = `<yt-lockup-view-model>
    <a href="/watch?v=${id}"><span>${dur}</span></a>
    <div class="yt-lockup-metadata-view-model__title"><a href="/watch?v=${id}" aria-label="${title}">${title}</a></div>
    <div class="yt-content-metadata-view-model__metadata-row"><a href="/@${channel.replace(/ /g, "")}">${channel}</a></div>
    <div class="yt-content-metadata-view-model__metadata-row"><span>${views} • ${age}</span></div>
    <button aria-label="More actions" class="menu-btn"></button>
  </yt-lockup-view-model>`;
  grid.appendChild(item);
}
// Menu behaviour: clicking "More actions" opens a popup with the two items.
const popups = w.document.getElementById("popups");
grid.addEventListener("click", (e) => {
  const btn = e.target.closest(".menu-btn");
  if (!btn) return;
  const item = btn.closest("ytd-rich-item-renderer");
  popups.innerHTML = `<ytd-menu-popup-renderer><ytd-menu-service-item-renderer id="ni">Not interested</ytd-menu-service-item-renderer>
    <ytd-menu-service-item-renderer id="dc">Don’t recommend channel</ytd-menu-service-item-renderer></ytd-menu-popup-renderer>`;
  popups.querySelector("#ni").addEventListener("click", () => {
    popups.innerHTML = ""; item.innerHTML = "<div>Video removed</div><button>Undo</button>";
  });
  popups.querySelector("#dc").addEventListener("click", () => {
    popups.innerHTML = ""; item.innerHTML = "<div>We'll stop recommending videos from this channel</div><button>Undo</button>";
  });
});

// --- load the extension in manifest order ------------------------------------
const manifest = JSON.parse(fs.readFileSync(path.join(EXT, "manifest.json"), "utf8"));
const scripts = [manifest.content_scripts[0].js, manifest.content_scripts[1].js].flat();
for (const file of scripts) w.eval(fs.readFileSync(path.join(EXT, file), "utf8"));

const assert = (cond, msg) => { if (!cond) { console.error("FAIL:", msg); process.exitCode = 1; } else console.log("ok  :", msg); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  await sleep(300);
  const api = w.ytFeedCurator;
  assert(!!api, "window.ytFeedCurator exposed");
  assert(!!w.document.querySelector("#yfc-root .yfc-launcher"), "launcher rendered");
  assert(!!w.document.getElementById("yfc-agent-hint"), "DOM agent hint present");

  const profile = await api.getProfile();
  assert(profile.ok && profile.profile.length > 20 && profile.limits.maxPerCall === 10, "getProfile returns profile + limits");

  const feed = await api.getFeed({ limit: 10, scroll: false });
  assert(feed.ok && feed.count === 4, `getFeed returns 4 cards (got ${feed.count})`);
  const c0 = feed.cards[0];
  console.log("card0:", JSON.stringify(c0));
  assert(c0.id === "aaa11111111" && c0.title.startsWith("Understanding Rust"), "title extracted");
  assert(c0.channel === "Code Academy", `channel extracted (${c0.channel})`);
  assert(c0.duration === "12:06" && /1\.2M views/.test(c0.views) && /3 days ago/.test(c0.age), "duration/views/age extracted");
  assert(c0.keywordHint.type === "priority", "keyword hint: priority");
  assert(feed.cards[1].keywordHint.type === "avoid", "keyword hint: avoid");
  const dom1 = JSON.parse(w.document.getElementById("yfc-feed-data").textContent);
  assert(dom1.cards.length === 4, "DOM fallback JSON block written");

  const dry = await api.applyActions([{ id: "bbb22222222" }], { dryRun: true });
  assert(dry.ok && dry.wouldApply === 1 && dry.results[0].status === "dry_run", "dryRun reports would-apply, no click");
  assert(!!w.document.querySelector("[href*='bbb22222222']"), "dryRun left card untouched");

  const res = await api.applyActions([
    { id: "bbb22222222", action: "not_interested" },
    { id: "ddd44444444", action: "dont_recommend_channel" },
    { id: "zzz00000000" },
    { id: "bbb22222222" },
    { id: "ccc33333333", action: "bogus" }
  ]);
  console.log(JSON.stringify(res.results.map((r) => [r.id, r.action, r.status, r.reason])));
  assert(res.ok && res.applied === 2, `2 applied (got ${res.applied})`);
  assert(res.results.map((r) => r.id).join() === "bbb22222222,ddd44444444,zzz00000000,bbb22222222,ccc33333333", "results come back in request order");
  const byId = Object.fromEntries(res.results.filter((r) => r.status !== "skipped").map((r) => [r.id + r.action, r]));
  assert(byId["bbb22222222not_interested"].verified === true, "verified via Video removed notice");
  assert(byId["ddd44444444dont_recommend_channel"].status === "applied", "curly-apostrophe menu item matched");
  assert(byId["zzz00000000not_interested"].reason === "card_not_found", "unknown id fails cleanly");
  assert(res.results.some((r) => r.reason === "duplicate"), "duplicate id skipped");
  assert(res.results.some((r) => r.reason === "invalid_action"), "invalid action rejected");

  const log = await api.getLog();
  assert(log.entries.length >= 3, `log recorded entries (${log.entries.length})`);
  const status = await api.getStatus();
  assert(status.limits.remainingThisHour === 38, `hourly quota decremented (remaining ${status.limits.remainingThisHour})`);

  // per-call cap
  w.YFC.settings.maxPerCall = 1;
  const capped = await api.applyActions([{ id: "aaa11111111" }, { id: "ccc33333333" }], { dryRun: true });
  assert(capped.results.some((r) => r.reason === "per_call_cap"), "per-call cap enforced");
  w.YFC.settings.maxPerCall = 10;

  // agent control off
  w.YFC.settings.agentControl = false;
  const refused = await api.applyActions([{ id: "aaa11111111" }]);
  assert(refused.ok === false && refused.error === "agent_control_disabled", "agentControl=false refuses applyActions");
  assert((await api.getFeed({ scroll: false })).ok, "reads still work when agentControl is off");
  w.YFC.settings.agentControl = true;

  // hourly cap
  w.YFC.settings.maxPerHour = 2;
  const hourly = await api.applyActions([{ id: "aaa11111111" }]);
  assert(hourly.results[0].reason === "hourly_cap", "hourly cap enforced");

  // panel
  w.document.querySelector(".yfc-launcher").click();
  assert(!!w.document.querySelector(".yfc-panel"), "panel opens");
  console.log(w.document.querySelector(".yfc-activity").textContent.slice(0, 200));
  w.document.querySelector(".yfc-launcher").click();

  // setProfile
  const oldProfile = (await api.getProfile()).profile;
  const sp = await api.setProfile({ profile: "I am into systems programming, Rust and Japanese learning. Avoid reaction videos and drama.", avoidTopics: ["reaction", "drama"] });
  assert(sp.ok && (await api.getProfile()).profile.startsWith("I am into systems"), "setProfile saves the new profile");
  assert(w.YFC.settings.profileBackup === oldProfile && store.yfcSettings.profileBackup === oldProfile, "previous profile kept as backup (and persisted)");
  assert(JSON.stringify(w.YFC.settings.avoidTopics) === '["reaction","drama"]', "optional avoidTopics saved");
  assert((await api.setProfile({ profile: "short" })).error === "invalid_profile", "too-short profile rejected");
  w.YFC.settings.agentControl = false;
  assert((await api.setProfile({ profile: "x".repeat(40) })).error === "agent_control_disabled", "setProfile refused when agent control is off");
  w.YFC.settings.agentControl = true;
  assert(w.YFC.logEntries.some((e) => e.action === "set_profile"), "profile change is logged");
  const viaMsg = await new Promise((resolve) => w.__msgListener({ type: "yfc-api", method: "setProfile", params: { profile: "Back to the original interests: technology, science and finance." } }, { id: "x" }, resolve));
  assert(viaMsg.ok, "setProfile reachable through the tab-message relay");

  // searchVideos (read-only discovery)
  const initialData = {
    contents: { sectionListRenderer: { contents: [{ itemSectionRenderer: { contents: [
      { videoRenderer: { videoId: "s1", title: { runs: [{ text: "Rust ownership " }, { text: "explained" }] }, ownerText: { runs: [{ text: "Code Academy" }] }, lengthText: { simpleText: "14:02" }, viewCountText: { simpleText: "120K views" }, publishedTimeText: { simpleText: "2 days ago" }, detailedMetadataSnippets: [{ snippetText: { runs: [{ text: "A deep dive" }] } }] } },
      { videoRenderer: { videoId: "sh1", title: { simpleText: "A short" }, navigationEndpoint: { commandMetadata: { webCommandMetadata: { url: "/shorts/sh1" } } } } },
      { lockupViewModel: { contentId: "s2", contentType: "LOCKUP_CONTENT_TYPE_VIDEO", metadata: { lockupMetadataViewModel: { title: { content: "Japanese N4 grammar" }, metadata: { contentMetadataViewModel: { metadataRows: [{ metadataParts: [{ text: { content: "Nihongo Lab" } }] }, { metadataParts: [{ text: { content: "30K views" } }, { text: { content: "1 day ago" } }] }] } } } }, contentImage: { thumbnailViewModel: { overlays: [{ thumbnailBadgeViewModel: { text: "9:45" } }] } } } },
      { videoRenderer: { videoId: "s1", title: { simpleText: "dup" } } }
    ] } }] } }
  };
  const fetched = [];
  w.fetch = async (url) => { fetched.push(String(url)); return { ok: true, status: 200, text: async () => `<html><script>var ytInitialData = ${JSON.stringify(initialData)};</script></html>` }; };
  const found = await api.searchVideos({ queries: ["rust tutorial", "japanese grammar"], period: "week", limit: 5 });
  assert(found.ok && found.groups.length === 2, "searchVideos returns one group per query");
  assert(fetched[0].includes("search_query=rust+tutorial") && fetched[0].includes("sp=EgIIAw%3D%3D"), "search URL carries the query and the 'this week' filter");
  const g0 = found.groups[0].videos;
  assert(g0.length === 2 && g0[0].id === "s1" && g0[0].title === "Rust ownership explained" && g0[0].duration === "14:02" && g0[0].age === "2 days ago" && g0[0].url.endsWith("watch?v=s1"), "videoRenderer results parsed (title/channel/duration/age/url)");
  assert(!g0.some((v) => v.id === "sh1") && g0.filter((v) => v.id === "s1").length === 1, "Shorts and duplicates are filtered");
  assert(g0[1].id === "s2" && g0[1].channel === "Nihongo Lab" && g0[1].duration === "9:45" && /views/.test(g0[1].views), "lockupViewModel results parsed too");
  assert(found.groups[1].videos.length === 0, "a video already returned for an earlier query is not repeated");
  assert((await api.searchVideos({})).error === "invalid_request", "searchVideos validates its input");
  w.fetch = async () => ({ ok: false, status: 429, text: async () => "" });
  const failed = await api.searchVideos({ query: "x" });
  assert(failed.ok && failed.groups[0].error === "HTTP 429" && failed.total === 0, "fetch failures are reported per query");
  const viaPage = await w.ytFeedCurator.searchVideos("rust");
  assert(viaPage.ok, "window.ytFeedCurator.searchVideos accepts a plain string");

  // relayed call from background (chrome.runtime.onMessage)
  const relayed = await new Promise((resolve) => {
    const keep = w.__msgListener({ type: "yfc-api", method: "getFeed", params: { scroll: false, compact: true } }, { id: "x" }, resolve);
    assert(keep === true, "onMessage listener answers asynchronously");
  });
  assert(relayed.ok && relayed.cards[0].id === "aaa11111111" && relayed.cards[0].href === undefined && relayed.cards[0].hint, "relayed getFeed(compact) returns compact cards");
  const foreign = w.__msgListener({ type: "yfc-api", method: "getFeed" }, { id: "evil" }, () => {});
  assert(foreign === undefined, "onMessage ignores foreign senders");

  // copy/paste mode in the panel
  w.document.querySelector(".yfc-launcher").click();
  await api.getFeed({ scroll: false, includeShorts: true });
  let copied = "";
  Object.defineProperty(w.navigator, "clipboard", { value: { writeText: async (t) => { copied = t; } }, configurable: true });
  const detailsList = Array.from(w.document.querySelectorAll(".yfc-details"));
  const manual = detailsList.find((d) => /copy \/ paste/.test(d.textContent));
  manual.querySelectorAll("button")[0].click();
  await sleep(50);
  assert(/MY INTERESTS/.test(copied) && /ccc33333333|aaa11111111/.test(copied), "Copy prompt puts profile + cards on the clipboard");
  const ta = w.document.querySelector(".yfc-answer");
  ta.value = "Sure! Here you go:\n```json\n{\"actions\":[{\"id\":\"ccc33333333\",\"action\":\"not_interested\",\"reason\":\"off topic\"},{\"id\":\"nope\"}]}\n```";
  manual.querySelectorAll("button")[1].click();
  const marked = w.document.querySelectorAll(".yfc-candidate input[type=checkbox]:checked").length;
  assert(marked === 1 && /off topic/.test(w.document.querySelector(".yfc-list").textContent), "Review marks the matching video with the LLM reason");
  assert(/Ignored 1 id/.test(w.document.getElementById("yfc-status").textContent), "unknown ids in the answer are reported");
  w.document.querySelector(".yfc-launcher").click();

  // docked, draggable launcher
  const pill = w.document.querySelector(".yfc-launcher");
  assert(pill.classList.contains("yfc-dock-right") && /^\d+(\.\d+)?px$/.test(pill.style.top), "launcher starts docked to the right edge");
  assert(/YFC/.test(pill.textContent) && pill.querySelector(".yfc-pill-long").textContent === "Curate feed", "launcher shows short label with long label for hover");
  const ev = (type, x, y) => pill.dispatchEvent(new w.MouseEvent(type, { clientX: x, clientY: y, button: 0, bubbles: true }));
  w.innerWidth = 1000; w.innerHeight = 800;
  pill.getBoundingClientRect = () => ({ left: 20, top: 300, width: 40, height: 30, right: 60, bottom: 330 });
  ev("pointerdown", 900, 310); ev("pointermove", 905, 312); ev("pointermove", 100, 320); ev("pointerup", 100, 320);
  assert(pill.classList.contains("yfc-dock-left") && !pill.classList.contains("yfc-dragging"), "dragging to the left half docks the launcher on the left");
  assert(store.yfcPillPos?.side === "left" && store.yfcPillPos.top > 0.3 && store.yfcPillPos.top < 0.5, "position persisted");
  pill.click();
  assert(!w.document.querySelector(".yfc-panel"), "the click that ends a drag does not open the panel");
  await sleep(120);
  pill.click();
  assert(!!w.document.querySelector(".yfc-panel.yfc-panel-left") && pill.classList.contains("yfc-open"), "panel opens on the same side as the docked launcher");
  ev("pointerdown", 50, 300); ev("pointerup", 50, 300);
  pill.click();
  assert(!w.document.querySelector(".yfc-panel") && !pill.classList.contains("yfc-open"), "plain click toggles the panel closed");
  w.__keepStore = store;

  // other surfaces: video-page sidebar and search results (scoped, never the playing video)
  const cardHtml = (id, title, channel) => `<yt-lockup-view-model>
    <a href="/watch?v=${id}"><span>4:00</span></a>
    <div class="yt-lockup-metadata-view-model__title"><a href="/watch?v=${id}" aria-label="${title}">${title}</a></div>
    <div class="yt-content-metadata-view-model__metadata-row"><a href="/@${channel.replace(/ /g, "")}">${channel}</a></div>
    <button aria-label="More actions" class="menu-btn"></button></yt-lockup-view-model>`;
  const addSurface = (tag, cards) => {
    const holder = w.document.createElement(tag);
    for (const [id, title, channel] of cards) { const item = w.document.createElement("div"); item.innerHTML = cardHtml(id, title, channel); holder.appendChild(item); }
    grid.appendChild(holder); // inside the grid so the fake menu handler sees clicks
    return holder;
  };
  w.YFC.settings.maxPerHour = 500; w.YFC.logEntries.length = 0; // earlier checks lowered the cap
  dom.reconfigure({ url: "https://www.youtube.com/watch?v=own00000000" });
  const sidebar = addSurface("ytd-watch-next-secondary-results-renderer", [
    ["own00000000", "The video you are watching", "Owner"], ["side1111111", "Sidebar pick one", "Side Channel"], ["side2222222", "Sidebar pick two", "Other Channel"]]);
  const watchFeed = await api.getFeed({ scroll: false });
  assert(watchFeed.ok && watchFeed.surface === "watch" && watchFeed.cards.map((c) => c.id).join() === "side1111111,side2222222", "watch page: only sidebar cards, never the playing video or the Home grid");
  const watchApply = await api.applyActions([{ id: "side1111111" }]);
  assert(watchApply.applied === 1, "watch page: feedback can be sent for a sidebar card");
  assert((await api.applyActions([{ id: "own00000000" }])).results[0].reason === "card_not_found", "watch page: the playing video can never be acted on");
  assert((await api.getStatus()).surface === "watch", "getStatus reports the surface");
  sidebar.remove();
  dom.reconfigure({ url: "https://www.youtube.com/results?search_query=rust" });
  addSurface("ytd-search", [["res11111111", "Result one", "Chan A"], ["res22222222", "Result two", "Chan B"]]);
  const searchFeed = await api.getFeed({ scroll: false });
  assert(searchFeed.ok && searchFeed.surface === "search" && searchFeed.cards.length === 2, "search results: only result cards are returned");

  // not on home
  dom.reconfigure({ url: "https://www.youtube.com/feed/subscriptions" });
  assert((await api.getFeed()).error === "unsupported_page", "getFeed refuses on unsupported pages");
  assert((await api.applyActions([{ id: "x" }])).error === "unsupported_page", "applyActions refuses on unsupported pages");

  // WebMCP registration
  console.log("done");
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error("CRASH", e); process.exit(1); });
