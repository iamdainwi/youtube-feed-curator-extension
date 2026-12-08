// Runs every tests/*.test.js in its own process and reports a summary.
const { spawnSync } = require("child_process");
const fs = require("fs");
const path = require("path");

const files = fs.readdirSync(__dirname).filter((f) => f.endsWith(".test.js")).sort();
let failed = 0;
let passed = 0;
for (const file of files) {
  const run = spawnSync(process.execPath, [path.join(__dirname, file)], { encoding: "utf8", timeout: 240000 });
  const out = `${run.stdout}${run.stderr}`;
  const ok = (out.match(/^ok /gm) || []).length;
  const bad = (out.match(/^(FAIL|CRASH)/gm) || []).length + (run.status === 0 ? 0 : 1);
  passed += ok;
  failed += bad;
  console.log(`${bad ? "FAIL" : "ok  "} ${file}: ${ok} checks${bad ? `, ${bad} problem(s)` : ""}`);
  if (bad) console.log(out.split("\n").filter((l) => /^(FAIL|CRASH)|Error/.test(l)).map((l) => "   " + l).join("\n"));
}
console.log(`\n${passed} checks passed, ${failed} failed across ${files.length} files`);
process.exit(failed ? 1 : 0);
