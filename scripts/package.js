// Builds dist/youtube-feed-curator-<version>.zip for the Chrome Web Store (also loads in Brave).
// Preflight: every file the manifest points at must exist; only runtime files are zipped.
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const root = path.resolve(__dirname, "..");
const manifest = JSON.parse(fs.readFileSync(path.join(root, "manifest.json"), "utf8"));

const referenced = new Set(["manifest.json"]);
for (const cs of manifest.content_scripts || []) [...(cs.js || []), ...(cs.css || [])].forEach((f) => referenced.add(f));
if (manifest.background?.service_worker) referenced.add(manifest.background.service_worker);
if (manifest.options_ui?.page) referenced.add(manifest.options_ui.page);
Object.values(manifest.icons || {}).forEach((f) => referenced.add(f));
// Files loaded indirectly (importScripts / dynamic registration / options page).
["src/defaults.js", "src/protocol.js", "src/pill.js", "src/relay/adapters.js", "src/relay/relay.js", "relay.css", "options.js", "options.css"].forEach((f) => referenced.add(f));

const missing = [...referenced].filter((f) => !fs.existsSync(path.join(root, f)));
if (missing.length) {
  console.error("Missing files referenced by the extension:\n  " + missing.join("\n  "));
  process.exit(1);
}

const include = ["manifest.json", "icons", "src", "styles.css", "relay.css", "options.html", "options.js", "options.css"];
const dist = path.join(root, "dist");
fs.mkdirSync(dist, { recursive: true });
const out = path.join(dist, `youtube-feed-curator-${manifest.version}.zip`);
fs.rmSync(out, { force: true });
const zip = spawnSync("zip", ["-r", "-X", out, ...include, "-x", "*.DS_Store"], { cwd: root, encoding: "utf8" });
if (zip.status !== 0) {
  console.error(zip.stderr || "zip failed (is the `zip` command installed?)");
  process.exit(1);
}
const kb = Math.round(fs.statSync(out).size / 1024);
console.log(`Built ${path.relative(root, out)} (${kb} KB), ${referenced.size} referenced files verified.`);
