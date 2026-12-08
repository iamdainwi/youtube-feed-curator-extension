# Chrome Web Store listing (draft)

**Name:** YouTube Feed Curator

**Summary (≤132 chars):** Let your AI chat (Claude, ChatGPT, Gemini…) tidy your YouTube feed to match your interests. No API keys, no servers.

**Category:** Productivity

**Description**
YouTube Feed Curator turns the AI chat you already use into a feed curator.

• Tell your chat what you care about (or let it work that out from your conversations).
• It reviews your YouTube Home recommendations, video-page sidebar or search results and removes what clearly does not fit, using YouTube's own "Not interested" and "Don't recommend channel" buttons.
• It can look for new videos you might like and list them with links. It never plays, likes or subscribes.
• Keep it running: timed re-checks while a session is open, or a daily scheduled run.
• Works with any chat: a built-in relay for Claude, ChatGPT and Gemini, optional extra sites, copy/paste for everything else, plus a page API and WebMCP tools for browser agents.

Safety: per-call and hourly caps, dry run, a full action log, a switch to forbid agent actions, and manual two-click confirmation in the panel. The extension has no AI model and no server; your data stays in your browser except for the text the chat itself sees.

**Needs:** a signed-in YouTube and a signed-in AI chat in the same browser. The extension automates web pages and can break when those sites change.

## Reviewer notes
1. Sign in to YouTube and to claude.ai / chatgpt.com in the review browser.
2. Open https://www.youtube.com/ in one tab. In a chat tab, press the small "YFC" tab at the screen edge → "Start session". The extension types instructions into the chat; the model then writes JSON tool calls which the extension runs on the YouTube tab.
3. Without any chat: on YouTube open the "YFC" tab → "Scan feed", tick a video, press "Apply approved batch" twice.

## Screenshots to capture (1280×800)
1. YouTube Home with the panel open after a scan.
2. A chat with a running session and the relay panel.
3. The Settings page (profile, guardrails, daily run).
4. The action log after a run.

## Before submitting
- Fill the contact line in PRIVACY.md and host the policy at a public URL.
- Make a 128×128 icon check and a 440×280 promo tile.
- Re-test on each chat site: the selectors in src/relay/adapters.js can drift.
