// Grow Reviewer updates: looks at the newest GitHub release, and if it is newer, downloads that version's .dmg and installs it over this app
// (quit, copy into place, reopen). Nothing is sent about you: it is one public request for the latest release.
const { app, dialog, shell, BrowserWindow } = require("electron");
const https = require("https"), http = require("http"), fs = require("fs"), path = require("path"), os = require("os"), { spawn } = require("child_process");
const cfg = () => ((require("./package.json").growReviewer || {}).githubRepo || "");
const FEED = () => process.env.GROW_REVIEWER_FEED || (cfg() && !/OWNER\/REPO/.test(cfg()) ? `https://api.github.com/repos/${cfg()}/releases/latest` : "");
const parse = v => String(v || "").replace(/^v/i, "").split(".").map(n => parseInt(n, 10) || 0);
const newer = (a, b) => { const x = parse(a), y = parse(b); for (let i = 0; i < 3; i++) { if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); } return false; };
function getJSON(url) {
  return new Promise((res, rej) => {
    if (url.startsWith("file://")) { try { return res(JSON.parse(fs.readFileSync(new URL(url), "utf8"))); } catch (e) { return rej(e); } }
    const get = (u, left) => (u.startsWith("https") ? https : http).get(u, { headers: { "User-Agent": "GrowReviewer", Accept: "application/vnd.github+json" } }, r => {
      if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && left > 0) { r.resume(); return get(r.headers.location, left - 1); }
      if (r.statusCode !== 200) { r.resume(); return rej(new Error("HTTP " + r.statusCode)); }
      let s = ""; r.setEncoding("utf8"); r.on("data", c => s += c); r.on("end", () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
    }).on("error", rej);
    get(url, 5);
  });
}
function download(url, dest, onPct) {
  return new Promise((res, rej) => {
    const get = (u, left) => {
      if (u.startsWith("file://")) { try { fs.copyFileSync(new URL(u), dest); onPct(1); return res(); } catch (e) { return rej(e); } }
      (u.startsWith("https") ? https : http).get(u, { headers: { "User-Agent": "GrowReviewer" } }, r => {
        if (r.statusCode >= 300 && r.statusCode < 400 && r.headers.location && left > 0) { r.resume(); return get(r.headers.location, left - 1); }
        if (r.statusCode !== 200) { r.resume(); return rej(new Error("HTTP " + r.statusCode)); }
        const total = +r.headers["content-length"] || 0; let n = 0; const ws = fs.createWriteStream(dest);
        r.on("data", c => { n += c.length; if (total) onPct(n / total); }); r.pipe(ws);
        ws.on("finish", () => ws.close(res)); ws.on("error", rej); r.on("error", rej);
      }).on("error", rej);
    };
    get(url, 5);
  });
}
// New versions are downloaded in the background as soon as they are found, so "Update now" is instant. The file is kept in the app's own
// folder (userData/updates), checked against GitHub's size and sha256, and reused: it is never downloaded twice. "Later" waits until the next launch.
const cacheDir = () => path.join(app.getPath("userData"), "updates");
const sha256 = f => new Promise((res, rej) => { const h = require("crypto").createHash("sha256"); fs.createReadStream(f).on("data", c => h.update(c)).on("end", () => res(h.digest("hex"))).on("error", rej); });
async function good(f, asset) {   // is this file exactly what GitHub published?
  try {
    const st = fs.statSync(f); if (!st.isFile() || st.size === 0) return false;
    if (asset.size && st.size !== asset.size) return false;
    const m = /^sha256:([0-9a-f]{64})$/i.exec(asset.digest || ""); if (m && (await sha256(f)) !== m[1].toLowerCase()) return false;
    return true;
  } catch { return false; }
}
const tidy = keep => { try { for (const n of fs.readdirSync(cacheDir())) if (n !== keep) fs.rmSync(path.join(cacheDir(), n), { force: true, recursive: true }); } catch {} };
async function fetchUpdate(asset, onPct) {   // the .dmg in the cache: reused when already there, downloaded otherwise
  fs.mkdirSync(cacheDir(), { recursive: true }); const dest = path.join(cacheDir(), asset.name);
  if (await good(dest, asset)) return dest;
  tidy(null); const part = dest + ".part"; fs.rmSync(part, { force: true });
  await download(asset.browser_download_url, part, onPct); fs.renameSync(part, dest);
  if (!(await good(dest, asset))) { fs.rmSync(dest, { force: true }); throw new Error("The download didn't match what GitHub published. Try again in a moment."); }
  return dest;
}
let busy = false; const later = new Set();   // versions the person said "Later" to: not asked again until the next launch
async function check({ manual = false, win = null } = {}) {
  const feed = FEED(), w0 = () => (win && !win.isDestroyed() ? win : BrowserWindow.getAllWindows()[0]), box = o => dialog.showMessageBox(w0() || undefined, o);
  if (!feed) { if (manual) await box({ type: "info", message: "Updates aren't set up yet", detail: "The GitHub address for Grow Reviewer's releases hasn't been filled in (growReviewer.githubRepo in package.json)." }); return; }
  if (busy) { if (manual) await box({ type: "info", message: "Already checking", detail: "Grow Reviewer is checking for (or downloading) an update right now." }); return; }
  busy = true;
  try {
    const rel = await getJSON(feed), tag = rel.tag_name || rel.name || "";
    if (!newer(tag, app.getVersion())) { tidy(null); if (manual) await box({ type: "info", message: "You're up to date", detail: `Grow Reviewer ${app.getVersion()} is the newest version.` }); return; }
    const ver = parse(tag).join("."); if (!manual && later.has(ver)) return;
    const arch = process.arch === "arm64" ? "arm64" : "x64", assets = Array.isArray(rel.assets) ? rel.assets : [];
    const asset = assets.find(a => /\.dmg$/i.test(a.name) && a.name.includes(arch)) || assets.find(a => /\.dmg$/i.test(a.name));
    const notes = String(rel.body || "").trim().slice(0, 600);
    if (!asset) {   // nothing to download: send them to the release page
      const r = await box({ type: "info", buttons: ["Open download page", "Later"], defaultId: 0, cancelId: 1, message: `Grow Reviewer ${ver} is available`, detail: `You have ${app.getVersion()}.${notes ? "\n\nWhat's new:\n" + notes : ""}` });
      if (r.response === 0) shell.openExternal(rel.html_url || `https://github.com/${cfg()}/releases/latest`); else later.add(ver); return;
    }
    let file; try { file = await fetchUpdate(asset, p => { const w = w0(); if (w) w.setProgressBar(p); }); }
    catch (e) { if (manual) await box({ type: "error", message: "Couldn't download the update", detail: String(e.message || e) }); return; }
    finally { const w = w0(); if (w) w.setProgressBar(-1); }
    const r = process.env.GROW_REVIEWER_YES ? { response: 0 } : await box({ type: "info", buttons: ["Update now", "Later"], defaultId: 0, cancelId: 1, message: `Grow Reviewer ${ver} is ready to install`, detail: `You have ${app.getVersion()}. Update now closes Grow Reviewer and opens the new version in a few seconds. Your projects and notes stay as they are.${notes ? "\n\nWhat's new:\n" + notes : ""}` });
    if (r.response !== 0) { later.add(ver); return; }
    if (!installOver(file)) { await shell.openPath(file); await box({ type: "info", message: "Update downloaded", detail: "Drag Grow Reviewer into Applications and choose Replace." }); }
  } catch (e) { if (manual) await box({ type: "error", message: "Couldn't check for updates", detail: String(e.message || e) }); }
  finally { busy = false; const w = BrowserWindow.getAllWindows()[0]; if (w) w.setProgressBar(-1); }
}
// Mac: after this app quits, a small script mounts the .dmg, copies the new app over the old one and opens it. Only when this app lives in a writable
// Applications folder; otherwise the .dmg is opened for a normal drag-and-drop.
function installOver(dmg) {
  if (process.platform !== "darwin" || !app.isPackaged) return false;
  const target = path.resolve(process.execPath, "..", "..", ".."); if (!/\.app$/.test(target)) return false;
  try { fs.accessSync(path.dirname(target), fs.constants.W_OK); } catch { return false; }
  const sh = `#!/bin/bash
while kill -0 ${process.pid} 2>/dev/null; do sleep 0.3; done
MNT=$(mktemp -d /tmp/growrev.XXXXXX)
hdiutil attach "${dmg}" -nobrowse -readonly -mountpoint "$MNT" >/dev/null 2>&1 || { open "${dmg}"; exit 1; }
APP=$(ls -d "$MNT"/*.app | head -1)
if [ -n "$APP" ] && ditto "$APP" "${target}"; then hdiutil detach "$MNT" -quiet; rm -f "${dmg}"; open "${target}"; else hdiutil detach "$MNT" -quiet; open "${dmg}"; fi
`;
  const f = path.join(os.tmpdir(), "grow-reviewer-update.sh"); fs.writeFileSync(f, sh, { mode: 0o755 });
  spawn("/bin/bash", [f], { detached: true, stdio: "ignore" }).unref(); setTimeout(() => app.quit(), 150); return true;
}
module.exports = { check, newer };
