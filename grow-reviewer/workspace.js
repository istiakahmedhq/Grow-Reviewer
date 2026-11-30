// The workspace: ONE folder that holds <workspace>/projects/<video-id>/ . Earlier or moved projects are CONNECTED, never copied by surprise: a connected project
// is a link (symlink) inside <workspace>/projects/ that points at the real folder, so the app, the scripts and Claude all see it as a normal project, and
// anything saved goes to the real folder. If the real folder is moved or its drive is unplugged the project shows "can't find it" and can be pointed at its
// new place. No Electron here: it is plain file logic, tested on its own.
const fs = require("fs"), path = require("path"), os = require("os");
const MARK = ".grow-reviewer-workspace", SAFE = /^[\w][\w.-]*$/;
const isProject = d => { try { return fs.statSync(path.join(d, "manifest.json")).isFile(); } catch { return false; } };
const isDir = d => { try { return fs.statSync(d).isDirectory(); } catch { return false; } };
const readJSON = f => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return null; } };

function prepare(ws) {   // make the folder, prove it is writable, leave a marker and a short explanation
  fs.mkdirSync(path.join(ws, "projects"), { recursive: true });
  const t = path.join(ws, ".write-test"); fs.writeFileSync(t, "ok"); fs.unlinkSync(t);
  if (!fs.existsSync(path.join(ws, MARK))) fs.writeFileSync(path.join(ws, MARK), "This folder is a Grow Reviewer workspace.\n");
  const rd = path.join(ws, "README.txt");
  if (!fs.existsSync(rd)) fs.writeFileSync(rd, `Grow Reviewer workspace
======================
Every video is its own project folder inside "projects/". Nothing here is hidden or locked: you can copy this whole folder to another disk or Mac
and connect it again in Grow Reviewer (Settings > Projects folder).

projects/<video-id>/
    PROJECT.md        what this video is, every version, every round of notes and what was done (Claude reads this when you come back to it)
    project-log.md    the running history
    versions/         every preview ever sent for review (v1.mp4, v2.mp4, ...)
    original/         the untouched footage used for comparing
    attachments/      reference images, fonts and PDFs you put on notes
    drawings/         your pen marks on frames
    manifest.json, notes.json, approval.json   the review itself
presets/              the animation library you added
settings.json         preview quality and options

A project that shows a small arrow in Finder is CONNECTED: it lives somewhere else and this folder only points at it.
`);
}
// what is in a folder the creator points at: a workspace (projects/ inside), a projects folder (projects directly inside) or one project
function scan(folder) {
  const out = []; if (!isDir(folder)) return out;
  if (isProject(folder)) return [{ id: path.basename(folder), dir: folder }];
  for (const base of [path.join(folder, "projects"), folder]) {
    if (!isDir(base)) continue; const found = [];
    for (const d of fs.readdirSync(base).sort()) { const p = path.join(base, d); if (SAFE.test(d) && isDir(p) && isProject(p)) found.push({ id: d, dir: fs.realpathSync(p) }); }
    if (found.length) return found;
  }
  return out;
}
const linkOf = p => { try { return fs.lstatSync(p).isSymbolicLink() ? fs.readlinkSync(p) : null; } catch { return null; } };
// connect found projects into the workspace; an existing broken link with the same id is pointed at the new place
function connect(ws, found) {
  const res = { linked: [], relinked: [], already: [], clash: [] }, proj = path.join(ws, "projects"); fs.mkdirSync(proj, { recursive: true });
  for (const f of found) {
    const link = path.join(proj, f.id), real = fs.realpathSync(f.dir);
    let ex = null; try { ex = fs.lstatSync(link); } catch {}
    if (!ex) { fs.symlinkSync(real, link, "dir"); res.linked.push(f.id); continue; }
    if (ex.isSymbolicLink()) {
      if (isProject(link)) { (fs.realpathSync(link) === real ? res.already : res.clash).push(f.id); continue; }   // working link: same place or a different project with that id
      fs.unlinkSync(link); fs.symlinkSync(real, link, "dir"); res.relinked.push(f.id); continue;                   // broken link: the project moved
    }
    (fs.realpathSync(link) === real ? res.already : res.clash).push(f.id);                                            // a real folder with that name
  }
  return res;
}
function relink(ws, id, newDir) {   // point one project at its new place (newDir is the project folder, or a folder that has it inside)
  if (!SAFE.test(id)) throw new Error("bad project id");
  let dir = isProject(newDir) ? newDir : [path.join(newDir, id), path.join(newDir, "projects", id)].find(isProject);
  if (!dir) throw new Error("That folder doesn't contain this project (no manifest.json).");
  const link = path.join(ws, "projects", id), ex = linkOf(link);
  if (ex === null && fs.existsSync(link)) throw new Error("That project is stored in this folder itself, nothing to point.");
  if (ex !== null) fs.unlinkSync(link);
  fs.symlinkSync(fs.realpathSync(dir), link, "dir"); return dir;
}
function list(ws) {
  const proj = path.join(ws, "projects"), out = []; let names = []; try { names = fs.readdirSync(proj).sort(); } catch {}
  for (const d of names) {
    const p = path.join(proj, d), l = linkOf(p); if (l === null && !isDir(p)) continue;
    const ok = isProject(p); if (l === null && !ok) continue;                      // a normal folder that is not a project
    const man = ok ? readJSON(path.join(p, "manifest.json")) || {} : {}, ap = ok ? readJSON(path.join(p, "approval.json")) || {} : {};
    out.push({ id: d, title: man.title || d, status: ap.status || (ok ? "preview" : ""), connected: l !== null, target: l !== null ? path.resolve(path.dirname(p), l) : p, ok });
  }
  return out;
}
async function copyProjects(from, to, ids) {   // a real copy (originals stay): only projects not already there
  const done = []; fs.mkdirSync(path.join(to, "projects"), { recursive: true });
  for (const id of ids) { const src = path.join(from, "projects", id), dst = path.join(to, "projects", id); if (fs.existsSync(dst) || !isProject(src)) continue; await fs.promises.cp(src, dst, { recursive: true, dereference: true }); done.push(id); }
  for (const f of ["presets", "settings.json"]) { const s = path.join(from, f), d = path.join(to, f); if (fs.existsSync(s) && !fs.existsSync(d)) await fs.promises.cp(s, d, { recursive: true }); }
  return done;
}
module.exports = { prepare, scan, connect, relink, list, copyProjects, isProject, MARK };
