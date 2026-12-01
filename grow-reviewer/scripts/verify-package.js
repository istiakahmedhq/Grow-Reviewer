// Stops a release that would crash on launch: every local file the app's code requires (or loads) must be in package.json "build.files".
const fs = require("fs"), path = require("path"), root = path.join(__dirname, ".."), pkg = require(path.join(root, "package.json"));
const files = new Set(pkg.build.files), seen = new Set(), missing = [];
function walk(f) {
  if (seen.has(f)) return; seen.add(f);
  if (!files.has(f)) { missing.push(f); return; }
  const full = path.join(root, f); if (!fs.existsSync(full)) { missing.push(f + " (file not found)"); return; }
  if (!f.endsWith(".js")) return;
  const src = fs.readFileSync(full, "utf8");
  for (const m of src.matchAll(/require\(\s*["'](\.{1,2}\/[^"']+)["']\s*\)/g)) { let r = path.normalize(path.join(path.dirname(f), m[1])); if (!/\.\w+$/.test(r)) r += ".js"; walk(r); }
  for (const m of src.matchAll(/(?:loadFile|path\.join\(__dirname,\s*)["']([\w.-]+\.(?:html|png|js))["']/g)) walk(m[1]);
}
walk(pkg.main || "main.js"); walk("preload.js");
for (const f of files) if (!fs.existsSync(path.join(root, f))) missing.push(f + " (listed but not found)");
if (missing.length) { console.error("PACKAGE CHECK FAILED - the app would crash on launch. Missing from build.files:\n  " + missing.join("\n  ")); process.exit(1); }
console.log("package check ok (" + seen.size + " files)");
