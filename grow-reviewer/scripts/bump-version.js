// Grow Reviewer's version rule:  1.0.1 -> 1.0.2 -> 1.0.3 -> 1.0.4 -> 1.1.0 -> 1.1.1 ... 1.1.4 -> 1.2.0 ... 1.4.4 -> 2.0.0
// (patch counts 1-4, then the minor goes up; minor counts 0-4, then the major goes up)   node scripts/bump-version.js [--dry]
const fs = require("fs"), path = require("path"), f = path.join(__dirname, "..", "package.json");
const pkg = JSON.parse(fs.readFileSync(f, "utf8")); let [maj, min, pat] = pkg.version.split(".").map(Number);
if (pat < 4) pat++; else if (min < 4) { min++; pat = 0; } else { maj++; min = 0; pat = 0; }
const next = `${maj}.${min}.${pat}`; console.log(`${pkg.version} -> ${next}`);
if (!process.argv.includes("--dry")) { pkg.version = next; fs.writeFileSync(f, JSON.stringify(pkg, null, 2) + "\n"); }
