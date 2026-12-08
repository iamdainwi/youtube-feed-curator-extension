# Permission justifications (for the Chrome Web Store form)

**Single purpose:** Let an AI chat assistant or agent chosen by the user curate that user's YouTube recommendations (choose "Not interested" / "Don't recommend channel", and discover videos) according to the user's stated interests.

| Permission | Why it is needed |
|---|---|
| `storage` | Saves the user's interest profile, settings, an action log and button positions locally. |
| `alarms` | Fires the optional daily scheduled run at the time the user chose. |
| `scripting` | Registers the relay on extra chat sites that the user explicitly enables in Settings. |
| Host `https://www.youtube.com/*` | Reads recommendation cards and presses YouTube's own feedback menu items on the user's behalf; fetches search results for discovery. |
| Content script on `claude.ai`, `claude.com`, `chatgpt.com`, `chat.openai.com`, `gemini.google.com` | Shows the relay panel, reads the assistant's latest message to find tool calls addressed to the extension (token-gated), and writes instructions/results into the message box. This is the core feature. |
| Optional host `https://*/*` | Only requested, one site at a time and after a click in Settings, to add the relay to another chat service the user wants to use. Nothing is requested at install time. |

**No remote code:** all JavaScript ships inside the package. No `eval`, no external scripts.

**Data handling disclosures:** processes "web content" (YouTube page text) and the user's own settings; transmits nothing to the developer; text is typed into the AI chat service the user selected (see PRIVACY.md).
