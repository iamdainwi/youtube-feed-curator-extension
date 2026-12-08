// A fake `chrome` + sandbox for running src/background.js in Node.
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const EXT = path.resolve(__dirname, "..", "..");

function makeBackground() {
  const s = {
    tabs: [], sentToTabs: [], reloads: [], navigations: [], windows: [], alarms: {},
    store: {}, registered: new Map(), granted: new Set(), listeners: {}, updated: [], optionsOpened: false
  };
  const clone = (v) => JSON.parse(JSON.stringify(v));
  const fireUpdated = (id) => setTimeout(() => s.updated.slice().forEach((fn) => fn(id, { status: "complete" })), 15);

  const chrome = {
    runtime: {
      id: "me",
      getURL: (p) => `chrome-extension://me/${p}`,
      openOptionsPage() { s.optionsOpened = true; },
      onMessage: { addListener: (fn) => { s.listeners.message = fn; } },
      onInstalled: { addListener: (fn) => { s.listeners.installed = fn; } },
      onStartup: { addListener: (fn) => { s.listeners.startup = fn; } }
    },
    action: { onClicked: { addListener() {} } },
    alarms: {
      create: (name, info) => { s.alarms[name] = info; },
      clear: async (name) => { const had = name in s.alarms; delete s.alarms[name]; return had; },
      onAlarm: { addListener: (fn) => { s.listeners.alarm = fn; } }
    },
    storage: {
      local: {
        get: async (keys) => Object.fromEntries((Array.isArray(keys) ? keys : [keys]).filter((k) => k in s.store).map((k) => [k, clone(s.store[k])])),
        set: async (o) => { Object.assign(s.store, clone(o)); },
        remove: async (k) => { delete s.store[k]; }
      },
      onChanged: { addListener: (fn) => { s.listeners.changed = fn; } }
    },
    tabs: {
      query: async () => s.tabs,
      sendMessage: async (id, m) => { s.sentToTabs.push([id, m]); return { ok: true, onHome: true, count: 1 }; },
      onUpdated: { addListener: (fn) => { s.updated.push(fn); }, removeListener: (fn) => { s.updated.splice(s.updated.indexOf(fn), 1); } },
      reload: (id) => { s.reloads.push(id); fireUpdated(id); },
      update: (id, props) => { s.navigations.push([id, props.url]); fireUpdated(id); }
    },
    windows: {
      create: async (opts) => {
        s.windows.push(opts);
        const tab = { id: 100 + s.windows.length, url: opts.url };
        if (/^https:\/\/www\.youtube\.com/.test(opts.url)) s.tabs.push(tab);
        return { tabs: [tab] };
      }
    },
    permissions: { contains: async ({ origins }) => origins.every((o) => s.granted.has(o)) },
    scripting: {
      getRegisteredContentScripts: async ({ ids }) => ids.filter((id) => s.registered.has(id)).map((id) => ({ id })),
      registerContentScripts: async (list) => { list.forEach((x) => s.registered.set(x.id, x)); },
      unregisterContentScripts: async ({ ids }) => { ids.forEach((id) => s.registered.delete(id)); }
    }
  };

  const ctx = vm.createContext({
    chrome, URL, console, setTimeout, clearTimeout, crypto: require("crypto").webcrypto
  });
  ctx.importScripts = (file) => vm.runInContext(fs.readFileSync(path.join(EXT, "src", file), "utf8"), ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, "src", "background.js"), "utf8"), ctx);

  // Send a runtime message and wait for the response (rejects if the listener never answers).
  const call = (message, sender) => new Promise((resolve, reject) => {
    const keep = s.listeners.message(message, sender, resolve);
    if (keep !== true) setTimeout(() => reject(new Error("listener did not answer")), 50);
  });
  const ignored = (message, sender) => {
    let answered = false;
    const ret = s.listeners.message(message, sender, () => { answered = true; });
    return ret === undefined && !answered;
  };
  const settings = (patch) => { s.store.yfcSettings = patch; return s.listeners.changed({ yfcSettings: { newValue: patch } }, "local"); };

  return { s, call, ignored, settings, ctx };
}

module.exports = { makeBackground };
