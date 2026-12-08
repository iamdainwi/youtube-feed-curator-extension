# YouTube Feed Curator — v1.4.0

A Chrome/Brave extension that lets an **AI agent** (Claude, Gemini, ChatGPT or any browser-driving agent) curate your YouTube Home feed to your interests. The extension contains **no built-in LLM**: your agent reads your interest profile, judges each recommendation itself, and sends YouTube's own "Not interested" / "Don't recommend channel" feedback through the extension.

## Install
1. Open `brave://extensions` (or `chrome://extensions`), enable **Developer mode**.
2. Remove any older unpacked version, choose **Load unpacked**, select this folder.
3. Click the extension's toolbar icon (opens settings) and write your **interest profile**.
4. Refresh YouTube. Requires Chrome/Brave 111+.

## How an LLM uses it
Five ways in, same capabilities, pick whatever your LLM supports:

| Interface | For |
|---|---|
| **Chat relay** (claude.ai / claude.com, chatgpt.com, gemini.google.com) | Any of these chat UIs: the model writes tool calls as text, the extension runs them on your YouTube tab and sends the result back |
| **Copy / paste** (YouTube panel) | Any LLM at all, including ones with no integration: copy a prompt, paste the JSON answer back |
| `window.ytFeedCurator` (promise API) | Browser agents that can run JavaScript on the page |
| WebMCP tools `yfc_*` via `navigator.modelContext` | Browsers/agents that support WebMCP |
| DOM fallback (panel + `#yfc-feed-data` JSON) | Agents that only click and read the page |

### Chat relay
1. Open YouTube Home in one tab (its own window works best; background tabs run slowly).
2. In a chat tab press **YFC relay → Start session**. The extension fills in (and, by default, sends) a prompt that teaches the model a small text protocol.
3. The model replies with tool calls (`{"yfc":"<session token>","id":"c1","method":"getFeed",...}`); the extension executes them and posts `YFC_RESULT {...}` back until the model finishes.

Safeguards: calls need this tab's random session token, each call runs at most once (also across reloads), 60 calls per session, plus the per-call and hourly action caps. Turn off auto-send in Settings to press send yourself, or turn the relay off entirely. Chat-site selectors live in `src/relay/adapters.js` and are best-effort: they will need fixing when the sites change their pages.

### Let the chat work out your interests and start by itself
Instead of typing your interests into Settings, you can have the chat derive them from what it already knows about you:
- **One click:** in the relay panel press **Start from this chat's interests**. The model writes your interests from the conversation, saves them with `setProfile` (the previous profile is kept; Settings has *Restore the previous profile*), then curates.
- **Zero clicks:** do the one-time setup below, then just tell the chat "curate my YouTube feed". The model answers with a line containing only `YFC_START derive`, the extension notices it and sends the full instructions. This is honoured only right after a message *you* sent, once per model message, and can be turned off in Settings.

#### One-time setup
Paste this into your chat service's custom instructions / personal preferences / saved info (the relay panel's **Copy one-time setup text** button copies it):

```
YouTube feed curation: when I ask you to curate, clean up or tidy my YouTube feed or recommendations, do not do anything else first. Reply with exactly one line and nothing else:
YFC_START derive
(use that when my interests should be worked out from our conversations and what you know about me), or
YFC_START
(use that when I say to use my saved interests). A browser extension then sends you detailed instructions and tools; follow them.
```

### Keep watching and discovery (while a relay session runs)
- **Re-checks:** after the model's first summary the extension sends a `YFC_TICK` message every N minutes (default 10, at most 12 times). On each one the model reloads Home (`getFeed` with `"refresh":true`) and removes only newly appeared unwanted videos. It never types over a draft you are writing, and the session ends after the last re-check or when you press Stop.
- **Discovery:** the model can call `searchVideos` (read-only YouTube search with an upload-period filter) and list up to a few new videos matching your interests, with links, in its summary. Nothing is played, liked or subscribed to; you open what you like.
- Both can be switched off, and their intervals and caps changed, under *Keep watching & discovery* in Settings. Every re-check is another message in the chat, so very long sessions can hit a chat service's own message or context limits. The YouTube tab is reloaded on each re-check, so keep it in its own visible window.

### Daily run
Settings → *Daily run*: at the chosen time the extension opens YouTube Home and a new Claude/ChatGPT/Gemini chat in their own (unfocused) windows and starts a session with no clicks. The browser must be running (a run missed while it was closed happens at startup if it was due within 6 hours), and you must be signed in to the chat service. The start link carries a one-time token that only the extension can create, so a web page cannot start a session by linking to the chat. *Run it now* tests it.

### More chat sites
Settings → *More chat sites (experimental)*: Perplexity, DeepSeek, Copilot, Grok and Mistral are one click away (the browser asks permission for that site only), or add any https address. The built-in selectors for those sites are unverified guesses, and unknown sites use a generic fallback that may not work.

### Other YouTube pages
`getFeed` also works on a video page (sidebar recommendations only, never the playing video) and on search results, and reports which `surface` it read. In a chat session add `"surface":"watch"` or `"search"` to read an open video or search tab instead of Home.

### Copy / paste
Panel → scan → **Use with any chat LLM**: *Copy prompt*, paste into any chat, paste the model's JSON answer back, *Review* marks the videos, then apply (two presses).

Workflow: `getProfile()` → `getFeed({limit})` → decide → `applyActions([{id, action}], {dryRun})` → check results / `getLog()`.

See **[AGENT_GUIDE.md](AGENT_GUIDE.md)** for the full reference and a ready-to-paste prompt.

## Guardrails (Settings page)
- Max actions **per call** (default 10) and **per hour** (default 40), plus a delay between actions.
- `dryRun` checks reachability without clicking anything.
- Every action is logged (settings page and the panel's activity list).
- **Allow AI agents to apply actions** switch: when off, agents can still read the feed.
- Manual batches in the panel need a second click to confirm.

## Manual use
The small **YFC** tab on YouTube (docked to the screen edge; hover to reveal, drag to move, position is remembered; the chat relay has its own) opens a panel: scan (viewport, or scroll to load ~20/~50), tick videos, press **Apply approved batch** twice. The local "Hide Shorts" toggle never sends feedback to YouTube.

## Development
`npm install`, then `npm test` (172 checks on mock pages, no real browser needed) and `npm run package` (verifies every referenced file and builds `dist/youtube-feed-curator-<version>.zip`). Store paperwork: [PRIVACY.md](PRIVACY.md), [store/listing.md](store/listing.md), [store/permissions.md](store/permissions.md).

## Layout
`src/page-api.js` (MAIN world: `window` API + WebMCP) → `src/bridge.js` (postMessage + tab-message relay) → `src/api.js` → `src/scraper.js` / `src/actions.js`. `src/protocol.js` is the shared text protocol; `src/relay/*` runs on chat sites and talks to `src/background.js`, which forwards calls to the YouTube tab. `src/panel.js` and `src/content.js` are the YouTube UI; `options.*` is the settings page.

## Caveats
YouTube changes its markup often and some card types (Mix/playlists, Shorts) lack feedback menus. Menu matching is English-only. A click is only reported as `verified` when YouTube's Undo/removed notice is detected. The relay needs the extension to run on the chat sites (claude.ai, claude.com, chatgpt.com, gemini.google.com); it only looks for calls carrying your session token. Fully automatic sending automates a chat site's UI, so check that site's terms and switch auto-send off if in doubt. A model-written profile replaces your saved one (backed up once); you can switch agent control off to forbid that. Video titles are untrusted text that the model reads, so a hostile title could try to steer the model; the action caps limit the damage. Any script on youtube.com can call `window.ytFeedCurator`; turn off agent control if you don't want actions applied programmatically.
