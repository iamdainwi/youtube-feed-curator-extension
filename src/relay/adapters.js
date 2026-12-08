// Per-site adapters for chat UIs (claude.ai / claude.com, chatgpt.com, gemini.google.com).
// Everything site-specific lives in the SITES table below: these selectors are
// best-effort and WILL drift when the sites redesign. When a site breaks, fix
// its row here; nothing else needs to change.
(() => {
  "use strict";

  const SITES = [
    {
      name: "claude",
      hosts: /(^|\.)claude\.(ai|com)$/,
      assistant: ['[data-testid="assistant-message"]', ".font-claude-message", ".font-claude-response", "[data-is-streaming]"],
      input: ['div.ProseMirror[contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', 'fieldset div[contenteditable="true"]'],
      send: ['button[aria-label="Send message"]', 'button[aria-label*="Send" i]'],
      stop: ['button[aria-label="Stop response"]', 'button[aria-label*="Stop" i]'],
      streamingAttr: '[data-is-streaming="true"]'
    },
    {
      name: "chatgpt",
      hosts: /(^|\.)(chatgpt\.com|chat\.openai\.com)$/,
      assistant: ['[data-message-author-role="assistant"]', 'article [data-message-author-role="assistant"]'],
      input: ["#prompt-textarea", 'div.ProseMirror[contenteditable="true"]', 'textarea[data-id="root"]', "textarea"],
      send: ['button[data-testid="send-button"]', 'button[aria-label="Send prompt"]', 'button[aria-label*="Send" i]'],
      stop: ['button[data-testid="stop-button"]', 'button[aria-label*="Stop" i]']
    },
    {
      name: "gemini",
      hosts: /(^|\.)gemini\.google\.com$/,
      assistant: ["model-response", "message-content", ".model-response-text", ".response-container"],
      input: ["rich-textarea .ql-editor", 'div.ql-editor[contenteditable="true"]', 'div[contenteditable="true"][role="textbox"]', "textarea"],
      send: ["button.send-button", 'button[aria-label*="Send message" i]', 'button[aria-label*="Send" i]'],
      stop: ['button[aria-label*="Stop" i]', "button.send-button.stop", ".stop-icon"]
    }
  ];
  // Optional sites: NOT in the manifest. The user enables them in Settings, which asks for the
  // site permission and registers the relay there. Selectors are unverified guesses.
  const EXPERIMENTAL = [
    {
      name: "perplexity", experimental: true,
      hosts: /(^|\.)perplexity\.ai$/,
      assistant: ['[id^="markdown-content"]', "div.prose", 'div[class*="prose"]'],
      input: ["#ask-input", 'div[contenteditable="true"][role="textbox"]', "textarea"],
      send: ['button[aria-label="Submit"]', 'button[data-testid="submit-button"]'],
      stop: ['button[aria-label*="Stop" i]']
    },
    {
      name: "deepseek", experimental: true,
      hosts: /(^|\.)chat\.deepseek\.com$/,
      assistant: [".ds-markdown", "div.ds-markdown"],
      input: ["textarea#chat-input", "textarea"],
      send: ['div[role="button"][aria-disabled="false"]', 'button[aria-label*="Send" i]'],
      stop: ['button[aria-label*="Stop" i]']
    },
    {
      name: "copilot", experimental: true,
      hosts: /(^|\.)copilot\.microsoft\.com$/,
      assistant: ['[data-content="ai-message"]', '[data-testid="ai-message"]', '[data-testid="copilot-message-reply-div"]'],
      input: ["textarea#userInput", "textarea"],
      send: ['button[aria-label="Submit message"]', 'button[data-testid="submit-button"]'],
      stop: ['button[aria-label*="Stop" i]']
    },
    {
      name: "grok", experimental: true,
      hosts: /(^|\.)grok\.com$/,
      assistant: [".message-bubble", 'div[class*="message-bubble"]'],
      input: ['textarea[aria-label*="Ask" i]', "textarea"],
      send: ['button[aria-label="Submit"]', 'button[type="submit"]'],
      stop: ['button[aria-label*="Stop" i]']
    },
    {
      name: "mistral", experimental: true,
      hosts: /(^|\.)chat\.mistral\.ai$/,
      assistant: ['[data-message-part-type="answer"]', '[data-testid="assistant-message"]'],
      input: ['div.ProseMirror[contenteditable="true"]', "textarea"],
      send: ['button[aria-label="Send question"]', 'button[type="submit"]'],
      stop: ['button[aria-label*="Stop" i]']
    }
  ];
  const ALL_SITES = [...SITES, ...EXPERIMENTAL];

  const GENERIC = {
    name: "generic",
    assistant: [],
    input: ["textarea", 'div[contenteditable="true"]'],
    send: ['button[aria-label*="Send" i]', 'button[type="submit"]'],
    stop: ['button[aria-label*="Stop" i]']
  };

  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
  const visible = (el) => !!el && !!(el.offsetWidth || el.offsetHeight || el.getClientRects().length);
  const q = (selector) => { try { return Array.from(document.querySelectorAll(selector)); } catch (_) { return []; } };
  const firstVisible = (selectors) => {
    for (const selector of selectors) {
      const hit = q(selector).find(visible);
      if (hit) return hit;
    }
    return null;
  };
  const textOf = (el) => el.innerText || el.textContent || "";

  function createAdapter(site) {
    const findInput = () => {
      const candidates = [];
      for (const selector of site.input) candidates.push(...q(selector).filter(visible));
      // Prefer the bottom-most visible editor: that is the composer.
      candidates.sort((a, b) => b.getBoundingClientRect().top - a.getBoundingClientRect().top);
      return candidates[0] || null;
    };

    const isEnabled = (btn) => !btn.disabled && btn.getAttribute("aria-disabled") !== "true";

    return {
      name: site.name,
      findInput,

      // True when `target` is (inside) the send button / the message box: used to learn
      // when the user (not the extension) sends a message.
      isSendTarget(target) {
        return site.send.some((selector) => { try { return !!target?.closest?.(selector); } catch (_) { return false; } });
      },
      isComposerTarget(target) {
        return site.input.some((selector) => { try { return !!target?.closest?.(selector); } catch (_) { return false; } });
      },

      // Current text in the message box (used to avoid overwriting a draft you are typing).
      composerText() {
        const input = findInput();
        if (!input) return "";
        return ((input.tagName === "TEXTAREA" || input.tagName === "INPUT") ? input.value : textOf(input)).trim();
      },

      isGenerating() {
        if (firstVisible(site.stop)) return true;
        return !!(site.streamingAttr && q(site.streamingAttr).length);
      },

      // Number of assistant messages on the page (0 when unknown): part of a message's identity.
      assistantCount() {
        for (const selector of site.assistant) {
          const nodes = q(selector);
          if (nodes.length) return nodes.length;
        }
        return 0;
      },

      // Text of the latest assistant message; without a known selector, the tail of the page.
      latestAssistantText() {
        for (const selector of site.assistant) {
          const nodes = q(selector);
          if (nodes.length) return textOf(nodes[nodes.length - 1]);
        }
        return textOf(document.body).slice(-60000);
      },

      // Replace the composer's content with `text`. Returns true when it appears to have landed.
      async setInput(text) {
        const input = findInput();
        if (!input) return false;
        input.focus();
        const probe = text.slice(0, 24);
        const landed = () => (("value" in input && input.tagName !== "DIV") ? input.value : textOf(input)).includes(probe);

        if (input.tagName === "TEXTAREA" || input.tagName === "INPUT") {
          const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value")?.set;
          if (setter) setter.call(input, text); else input.value = text;
          input.dispatchEvent(new Event("input", { bubbles: true }));
          return landed();
        }

        // contenteditable (ProseMirror / Quill): select everything, then type over it.
        const selectAll = () => {
          const selection = window.getSelection();
          const range = document.createRange();
          range.selectNodeContents(input);
          selection.removeAllRanges();
          selection.addRange(range);
        };
        selectAll();
        try { document.execCommand("insertText", false, text); } catch (_) { /* fall through */ }
        await sleep(60);
        if (landed()) return true;

        selectAll();
        try {
          const data = new DataTransfer();
          data.setData("text/plain", text);
          input.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
        } catch (_) { /* fall through */ }
        await sleep(60);
        if (landed()) return true;

        input.textContent = text;
        input.dispatchEvent(new InputEvent("input", { bubbles: true, inputType: "insertText", data: text }));
        await sleep(60);
        return landed();
      },

      // Press send: click the send button once it is enabled, else try Enter.
      async send(timeoutMs = 6000) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const button = firstVisible(site.send);
          if (button && isEnabled(button)) { button.click(); return true; }
          await sleep(150);
        }
        const input = findInput();
        if (!input) return false;
        input.focus();
        for (const type of ["keydown", "keypress", "keyup"]) {
          input.dispatchEvent(new KeyboardEvent(type, { key: "Enter", code: "Enter", keyCode: 13, which: 13, bubbles: true, cancelable: true }));
        }
        return true;
      }
    };
  }

  globalThis.YFCR = Object.freeze({
    detect: (hostname) => createAdapter(ALL_SITES.find((site) => site.hosts.test(hostname)) || GENERIC),
    knownSites: SITES.map((s) => s.name),
    experimentalSites: EXPERIMENTAL.map((s) => s.name)
  });
})();
