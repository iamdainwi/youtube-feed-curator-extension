# Agent guide — YouTube Feed Curator

You are curating the user's YouTube **Home** feed. You make every judgement yourself; the extension only exposes data and performs YouTube's own feedback actions.

## Prompt to paste into your agent
> Open https://www.youtube.com/ (Home). The "YouTube Feed Curator" extension is installed. Call `window.ytFeedCurator.getProfile()` and read my interest profile. Call `getFeed({limit: 30})`. For every card, decide from title, channel, duration, views, age and badges whether it clearly conflicts with my profile (`keywordHint` is only a weak hint). Run `applyActions` with `dryRun: true` for your selection, review the result, then run it for real, using `not_interested` for single videos and `dont_recommend_channel` only when the whole channel is unwanted. Respect `limits`; send at most `maxPerCall` items per call. Report what you removed and why, and anything that failed. When unsure, leave the video alone.

If your agent can't run JavaScript, use the WebMCP tools (`yfc_*`) or the DOM fallback below.

## `window.ytFeedCurator`
All methods return Promises resolving to JSON.

| Method | Purpose |
|---|---|
| `getProfile()` | `{profile, keywordFallback, hideShortsLocally, agentControl, actions, limits, instructions}` |
| `setProfile({profile, priorityTopics?, avoidTopics?})` | Saves a new interest profile (≥20 chars). The old one is backed up in settings. Refused when agent control is off |
| `searchVideos({queries, period='week', limit=8})` | Read-only discovery: YouTube search for 1-5 queries (`period`: hour, today, week, month, year, any). Returns `groups[{query, videos[{id,title,channel,duration,views,age,snippet,url}]}]`; Shorts and duplicates removed. Does not need Home |
| `getFeed({limit=20, scroll=true, viewportOnly=false, includeShorts=false})` | Loads Home cards (scrolls to load more, then restores scroll). Returns `{surface, count, cards[], notes[], limits}`; works on Home, a video page (sidebar only) and search results |
| `applyActions([{id, action}], {dryRun=false})` | Sends feedback. `action`: `not_interested` (default) or `dont_recommend_channel` |
| `getStatus()` | Page, busy flags, agent-control switch, remaining hourly quota |
| `getLog({limit=20})` | Recent actions, newest first |
| `describe()` | Local tool list + JSON schemas |

`applyActions` also accepts a single object: `{actions: [...], dryRun}`.

### Card
```json
{ "id": "aaa11111111", "title": "…", "titleAvailable": true, "channel": "…", "channelAvailable": true,
  "href": "https://www.youtube.com/watch?v=aaa11111111", "isShort": false, "isPlaylist": false,
  "duration": "12:06", "views": "1.2M views", "age": "3 days ago", "badges": [],
  "keywordHint": { "type": "priority|avoid|neutral|short|unknown", "label": "…", "hits": ["…"] } }
```
Don't act on cards with `titleAvailable: false`, or on `isPlaylist` cards (Mix menus often lack feedback options).

### `applyActions` result
```json
{ "ok": true, "dryRun": false, "applied": 2, "failed": 1, "skipped": 0, "wouldApply": 0, "remainingThisHour": 37,
  "results": [ { "id": "…", "action": "not_interested", "status": "applied|failed|skipped|dry_run",
                 "reason": "confirmed|unverified|card_not_found|menu_button_not_found|menu_item_not_found|menu_stayed_open|per_call_cap|hourly_cap|duplicate|invalid_action|short_not_supported|channel_not_detected",
                 "verified": true, "message": "…" } ] }
```
`status: "applied"` with `verified: false` means the menu item was clicked but YouTube's Undo notice wasn't seen — don't retry blindly.

Top-level errors (`ok: false`): `unsupported_page`, `busy`, `agent_control_disabled`, `invalid_request`.

## WebMCP tools
Registered through `navigator.modelContext` when available: `yfc_get_profile`, `yfc_set_profile`, `yfc_search_videos`, `yfc_get_feed`, `yfc_apply_actions`, `yfc_get_status`, `yfc_get_log` (same arguments as above; results are JSON text).

## DOM fallback (click/read-only agents)
1. Click **Curate feed** (bottom-right), choose how many cards to load, click **Scan feed**.
2. Read the JSON in `<script id="yfc-feed-data">` (or the panel list) — same card fields as above.
3. Tick the checkbox of each unwanted video (optionally change its action dropdown).
4. Click **Apply approved batch**, then click it again within 8 seconds to confirm.
5. Read per-card result messages in the panel.

## Limits & behaviour
- Home, video-page sidebar and search results (`surface`: `home`, `watch`, `search`); the YouTube tab must stay open and visible.
- Defaults: 10 actions per call, 40 per rolling hour, 600 ms between actions (user-configurable; the user can also disable `applyActions`).
- Menu matching is English-only.
- Shorts are hidden locally and never receive account feedback.

## Chat relay protocol (claude.ai, chatgpt.com, gemini.google.com)
You normally don't write this by hand: pressing **YFC relay → Start session** on the chat page sends the model the full instructions. In short:
- A call is one JSON object in a code block: `{"yfc":"<session token>","id":"c1","method":"getFeed","params":{"limit":30}}`. Methods: `getProfile`, `setProfile`, `searchVideos`, `getFeed` (through the chat relay only, `"refresh":true` makes the extension reload YouTube Home first), `applyActions`, `getStatus`, `getLog` (same params as the `window` API). `getFeed` returns compact cards (`id,title,channel,duration,views,age,badges,short,playlist,hint`).
- Use a new `id` per call, one call per message, then wait for the reply `YFC_RESULT {"yfc":…,"id":…,"ok":true,"result":…}`.
- Calls with a wrong or missing token are ignored; an identical call (same id and params) is never executed twice.

## Copy / paste answer format
The prompt copied from the panel asks the model to reply with `{"actions":[{"id":"<video id>","action":"not_interested|dont_recommend_channel","reason":"…"}]}`. The panel finds that JSON anywhere in the reply (fences and prose are fine) and marks the matching videos for your review.

## Keep watching
In a relay session the extension may send `YFC_TICK {"yfc":…,"cycle":n,"of":m}` messages on a timer. Answer each with a fresh `getFeed {"refresh":true}`, handle only newly unwanted videos (and, if discovery is enabled, up to 3 new `searchVideos` finds you have not listed), then reply briefly or `No changes.` A `YFC_TICK` is not a tool call and needs no `yfc` call object.
