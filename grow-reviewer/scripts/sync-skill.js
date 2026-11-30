// Copies ../edit-review (the skill + review app: the one source of truth) into ./bundle/edit-review, which the app packs inside itself.
const fs = require("fs"), path = require("path");
const src = path.join(__dirname, "..", "..", "edit-review"), dst = path.join(__dirname, "..", "bundle", "edit-review");
if (!fs.existsSync(path.join(src, "SKILL.md"))) { console.error("edit-review/ not found next to grow-reviewer/"); process.exit(1); }
fs.rmSync(dst, { recursive: true, force: true });
fs.cpSync(src, dst, { recursive: true, filter: s => !/(\.orig|\.pre-compare|\.DS_Store|__pycache__|\.part)$/.test(s) });
console.log("bundled edit-review ->", dst);
