# Privacy Policy — YouTube Feed Curator

_Last updated: 2026-12-08_

YouTube Feed Curator is a browser extension that lets an AI chat assistant or agent that **you** choose help curate **your** YouTube recommendations.

## What the extension does not do
- It does not send any data to the developer or to any server operated by the developer. There is no backend.
- It contains no analytics, tracking, advertising or telemetry.
- It does not sell or share data, and it does not load or run remote code.
- It contains no AI model. It never contacts an AI service itself.

## Data stored on your device
Stored with `chrome.storage.local` (and `sessionStorage` for chat sessions), only on your computer:
- your settings, your interest profile text and keyword lists;
- a log of recent actions the extension performed (video id, title, channel, result), capped at 300 entries;
- short-lived technical state: the position of its on-page buttons, a one-time start token for scheduled runs (5 minutes), and a chat session token and list of finished calls (per browser tab, cleared when the tab closes).

You can clear the log and edit or remove everything in the extension's Settings page, or by removing the extension.

## Data that reaches your chosen AI service
The extension works by exchanging text with the AI chat service **you** open (for example Claude, ChatGPT or Gemini):
- It reads the AI assistant's latest message on supported chat sites only to find tool calls addressed to it (they carry a random per-session token); all other chat content is ignored and never stored or transmitted.
- It writes text into that chat's message box: instructions, your interest profile on request, and results. Results contain information from your YouTube page: video titles, channel names, durations, view counts, ages and YouTube search results.
- Because that text is typed into the chat, it is processed by that chat service under **its** privacy policy. Do not start a session on a service you do not trust with this information.

## What it reads on YouTube
On youtube.com the extension reads the recommendation cards on the Home page, on video pages (sidebar) and on search results, and can fetch YouTube search results pages from your own session. Its actions (clicking YouTube's own "Not interested" and "Don't recommend channel" menu items) change your YouTube recommendations exactly as if you had clicked them. It does not read your watch history, comments, account details or passwords.

## Permissions
See `store/permissions.md` for the purpose of each permission. Access to additional chat sites is optional and is granted by you, one site at a time.

## Contact
<add your contact email or issue-tracker URL here before publishing>
