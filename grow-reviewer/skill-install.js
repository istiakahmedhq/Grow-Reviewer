// Puts the bundled edit-review skill (the part Claude reads) into ~/.claude/skills/edit-review, so updating the app updates the skill too.
// The old copy is backed up first. Reviews (~/edit-review) and the presets people added are never touched.
const { app } = require("electron"), fs = require("fs"), path = require("path"), os = require("os");
const SKIP = /(\.orig|\.pre-compare|\.DS_Store|__pycache__|\.part)$/;
const bundled = () => app.isPackaged ? path.join(process.resourcesPath, "edit-review") : path.join(__dirname, "bundle", "edit-review");
// a fingerprint of the files (paths and sizes), so the copy is refreshed whenever the bundled skill differs, not only when the version number does
function fingerprint(dir) {
  const out = []; const walk = d => { for (const e of fs.readdirSync(d, { withFileTypes: true }).sort((x, y) => x.name.localeCompare(y.name))) { const p = path.join(d, e.name); if (SKIP.test(p) || e.name === ".grow-reviewer-version") continue; if (e.isDirectory()) walk(p); else out.push(path.relative(dir, p) + ":" + fs.statSync(p).size); } };
  try { walk(dir); } catch {} return require("crypto").createHash("sha1").update(out.join("\n")).digest("hex").slice(0, 12);
}
function installSkill() {
  const src = bundled(), dst = path.join(os.homedir(), ".claude", "skills", "edit-review"), mark = path.join(dst, ".grow-reviewer-version");
  if (!fs.existsSync(path.join(src, "SKILL.md"))) return { ok: false, why: "bundled skill missing" };
  const want = app.getVersion() + ":" + fingerprint(src);
  try { if (fs.readFileSync(mark, "utf8").trim() === want && fs.existsSync(path.join(dst, "SKILL.md"))) return { ok: true, changed: false }; } catch {}
  try {
    if (fs.existsSync(dst)) {
      const bk = path.join(os.homedir(), ".claude", "skill-backups", "edit-review-" + new Date().toISOString().replace(/[-:T]/g, "").slice(0, 14));
      fs.mkdirSync(path.dirname(bk), { recursive: true }); fs.cpSync(dst, bk, { recursive: true });
      fs.rmSync(dst, { recursive: true, force: true });
    }
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.cpSync(src, dst, { recursive: true, filter: s => !SKIP.test(s) });
    fs.writeFileSync(mark, want + "\n");
    return { ok: true, changed: true };
  } catch (e) { return { ok: false, why: String(e.message || e) }; }
}
module.exports = { installSkill, bundled };
