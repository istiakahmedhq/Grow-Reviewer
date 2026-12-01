// Grow Reviewer: the Edit Review app as a normal Mac app. It runs the review server inside itself (so nothing else needs installing for the
// review screen), shows it in its own window, keeps the Claude skill in step with the app, and checks GitHub for updates.
const { app, BrowserWindow, Menu, dialog, shell } = require("electron");
const path = require("path"), fs = require("fs"), os = require("os"), http = require("http"), { fork, execFileSync } = require("child_process");
const { installSkill, bundled } = require("./skill-install"), updater = require("./updater"), cc = require("./claude-connect"), cd = require("./claude-desktop-connect");
const PORT = +process.env.PORT || 4190, URL_ = `http://localhost:${PORT}/v2/`;
let HOME = process.env.REVIEW_HOME || path.join(os.homedir(), "edit-review");   // the workspace: the folder the creator chose (see chooseWorkspace)
let win = null, server = null, quitting = false;

if (!app.requestSingleInstanceLock()) { app.quit(); }
else app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); } });

const getJSON = p => new Promise(res => { const r = http.get({ host: "127.0.0.1", port: PORT, path: p, timeout: 1500 }, x => { let s = ""; x.on("data", c => s += c); x.on("end", () => { try { res(JSON.parse(s)); } catch { res(null); } }); }); r.on("error", () => res(null)); r.on("timeout", () => { r.destroy(); res(null); }); });
const isReview = async () => { const s = await getJSON("/api/status"); return !!s && typeof s === "object" && "claude" in s; };
const log = m => { try { fs.mkdirSync(HOME, { recursive: true }); fs.appendFileSync(path.join(HOME, "server.log"), `[${new Date().toISOString()}] ${m}\n`); } catch {} };

// ---------- the workspace: ONE folder the creator chooses (this Mac or an external SSD) that holds every project ----------
// <workspace>/projects/<video-id>/ ... Its path is remembered in ~/.grow-reviewer/workspace.json, which the server, the scripts and Claude all read.
// Choosing it is a required step of the setup screen (setup.html): the app does not open without it. Earlier or moved projects are CONNECTED
// (see workspace.js), so changing the folder never loses them.
const { ipcMain } = require("electron"), wsx = require("./workspace");
const POINTER_DIR = path.join(os.homedir(), ".grow-reviewer"), POINTER = path.join(POINTER_DIR, "workspace.json");
const readPointer = () => { try { const p = JSON.parse(fs.readFileSync(POINTER, "utf8")).path; return typeof p === "string" && p ? p : null; } catch { return null; } };
const writePointer = p => { fs.mkdirSync(POINTER_DIR, { recursive: true }); fs.writeFileSync(POINTER, JSON.stringify({ path: p, setAt: new Date().toISOString() }, null, 1)); };
const legacyDir = () => path.join(os.homedir(), "edit-review");
const countIn = p => { try { return wsx.scan(p).length; } catch { return 0; } };
const bridgePath = () => path.join(os.homedir(), ".claude", "skills", "edit-review", "scripts", "mcp-bridge.js");
const canConnectClaude = () => app.isPackaged || !!process.env.GROW_REVIEWER_FORCE_MCP;
async function claudeState() {
  const bin = cc.findClaude(); if (!bin) return { found: false, packaged: canConnectClaude() };
  const st = await cc.status(bin, process.execPath, bridgePath()); return { found: true, packaged: canConnectClaude(), ...st };
}
const desktopState = () => ({ ...cd.status(process.execPath, bridgePath()), packaged: canConnectClaude() });
let setupWin = null, setupCtx = null, setupResolve = null;
const localApi = (method, p, body) => new Promise(res => {   // the review server on this Mac (no browser, so no page origin)
  const data = body ? JSON.stringify(body) : null;
  const r = http.request({ host: "127.0.0.1", port: PORT, path: p, method, timeout: 25000, headers: data ? { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(data) } : {} }, x => { let s = ""; x.on("data", c => s += c); x.on("end", () => { try { res(JSON.parse(s)); } catch { res(null); } }); });
  r.on("error", () => res(null)); r.on("timeout", () => { r.destroy(); res(null); }); if (data) r.write(data); r.end();
});
const fromSetup = e => { try { return !!setupWin && e.sender === setupWin.webContents; } catch { return false; } };
function openSetup(mode, ctx = {}) {   // mode "first": required (closing it quits) | "settings": from the menu
  if (setupWin) { setupWin.show(); setupWin.focus(); return setupCtx.promise; }
  setupCtx = { mode, ...ctx }; setupCtx.promise = new Promise(res => { setupResolve = res; });
  setupWin = new BrowserWindow({ width: 800, height: mode === "first" ? 780 : 820, minWidth: 560, minHeight: 520, backgroundColor: "#0B0E13", title: mode === "first" ? "Welcome to Grow Reviewer" : "Grow Reviewer Settings", show: false, autoHideMenuBar: true,
    parent: mode === "settings" && win ? win : undefined, webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true } });
  setupWin.once("ready-to-show", () => setupWin.show());
  setupWin.on("closed", () => { const r = setupResolve; setupWin = null; setupResolve = null; if (r) r(null); });   // closed without finishing: null
  setupWin.loadFile(path.join(__dirname, "setup.html")); return setupCtx.promise;
}
const finishSetup = v => { const r = setupResolve; setupResolve = null; if (setupWin) setupWin.close(); if (r) r(v); };
async function restartServer() {
  quitting = true; if (server) try { server.kill(); } catch {} await new Promise(r => setTimeout(r, 600)); quitting = false;
  if (!(await startServer())) { dialog.showErrorBox("Grow Reviewer", "The review server didn't restart. See " + path.join(HOME, "server.log")); return false; }
  if (win) win.loadURL(URL_); return true;
}
function targetFor(base) { return fs.existsSync(path.join(base, wsx.MARK)) || path.basename(base) === "Grow Reviewer" ? base : path.join(base, "Grow Reviewer"); }
ipcMain.handle("gr:state", async e => {
  if (!fromSetup(e)) return null; const mode = setupCtx.mode, lg = legacyDir();
  return { mode, version: app.getVersion(), workspace: mode === "settings" ? HOME : null, missing: setupCtx.missing || null, suggested: path.join(app.getPath("documents"), "Grow Reviewer"),
    legacy: countIn(lg) > 0 ? { path: lg, count: countIn(lg) } : null, projects: mode === "settings" ? wsx.list(HOME) : [], claude: await claudeState(), desktop: desktopState() };
});
ipcMain.handle("gr:choose", async (e, kind) => {
  if (!fromSetup(e)) return null;
  const r = await dialog.showOpenDialog(setupWin, { title: kind === "global" ? "Choose your team animations folder" : kind === "workspace" ? "Choose a folder for your Grow Reviewer projects" : kind === "project" ? "Choose the project's folder" : "Choose a folder that has your projects",
    message: kind === "workspace" ? "Grow Reviewer will make a \"Grow Reviewer\" folder inside the one you choose." : undefined, buttonLabel: "Choose", properties: ["openDirectory", "createDirectory"] });
  if (r.canceled || !r.filePaths[0]) return null; const base = r.filePaths[0];
  return kind === "workspace" ? { base, target: targetFor(base) } : base;
});
ipcMain.handle("gr:finish", async (e, o = {}) => {
  if (!fromSetup(e)) return { ok: false };
  if (setupCtx.mode === "settings") { finishSetup(HOME); return { ok: true }; }
  const ws = o.workspace; if (typeof ws !== "string" || !path.isAbsolute(ws)) return { ok: false, error: "Choose the folder first." };
  try { wsx.prepare(ws); } catch (err) { return { ok: false, error: `Grow Reviewer can't save in that folder (${err.code || err.message}). Choose another one.` }; }
  writePointer(ws); const prev = HOME; HOME = ws;
  try { if (o.linkLegacy && path.resolve(legacyDir()) !== path.resolve(ws) && countIn(legacyDir())) wsx.connect(ws, wsx.scan(legacyDir())); } catch (err) { log("connect earlier projects: " + err.message); }
  if (o.connectDesktop && canConnectClaude()) { try { cd.connect(process.execPath, bridgePath()); } catch (err) { log("claude desktop connect: " + err.message); } }
  if (o.connectClaude && canConnectClaude()) { try { const bin = cc.findClaude(); if (bin) await cc.connect(bin, process.execPath, bridgePath()); } catch (err) { log("claude connect: " + err.message); } }
  finishSetup(ws); return { ok: true };
});
ipcMain.handle("gr:tryAgain", async e => { if (!fromSetup(e)) return { ok: false }; const p = readPointer(); if (p && fs.existsSync(p)) { try { wsx.prepare(p); HOME = p; finishSetup(p); return { ok: true }; } catch {} } return { ok: false }; });
ipcMain.handle("gr:setWorkspace", async (e, o = {}) => {   // Settings: use another folder; the old projects are connected, copied or left
  if (!fromSetup(e) || typeof o.path !== "string" || !path.isAbsolute(o.path)) return { ok: false, error: "Bad folder." };
  const old = HOME, nw = o.path; if (path.resolve(old) === path.resolve(nw)) return { ok: true };
  try {
    wsx.prepare(nw); const ids = wsx.scan(old).map(p => p.id);
    if (o.old === "copy") { if (setupWin) setupWin.setProgressBar(2); await wsx.copyProjects(old, nw, ids); }
    else if (o.old !== "none") wsx.connect(nw, wsx.scan(old));
  } catch (err) { return { ok: false, error: `That didn't work: ${err.message}` }; } finally { if (setupWin) setupWin.setProgressBar(-1); }
  writePointer(nw); HOME = nw; await restartServer(); return { ok: true };
});
ipcMain.handle("gr:wakeState", async e => {   // can this Mac open a Claude chat for the creator? (Claude Code found, signed in) and is the switch on?
  if (!fromSetup(e)) return null; const w = await localApi("GET", "/api/wake?fresh=1"), s = await localApi("GET", "/api/settings");
  return { claudeFound: !!(w && w.claudeFound), signedIn: !!(w && w.signedIn), autoWake: !!(s && s.autoWake) };
});
ipcMain.handle("gr:setAutoWake", async (e, on) => { if (!fromSetup(e)) return null; const r = await localApi("PUT", "/api/settings", { autoWake: !!on }); return r ? { autoWake: !!r.autoWake } : { error: "The review server didn't answer." }; });
ipcMain.handle("gr:claudeSignIn", async (e, o = {}) => {   // a one-click version of the one-time terminal sign-in: a small script that Terminal opens
  if (!fromSetup(e)) return null; const bin = cc.findClaude(); if (!bin) return { error: "Claude Code wasn't found on this Mac." };
  const f = path.join(POINTER_DIR, "sign-in-to-claude.command"); fs.mkdirSync(POINTER_DIR, { recursive: true });
  fs.writeFileSync(f, `#!/bin/bash\nclear\necho "Signing in to Claude, so Grow Reviewer can reach your chats..."\necho\n"${bin.replace(/"/g, '\\"')}" auth login\necho\necho "All done. You can close this window and go back to Grow Reviewer."\nread -n 1 -s -r -p "Press any key to close..."\n`, { mode: 0o755 });
  if (!o.dry) shell.openPath(f); return { ok: true, file: f };
});
ipcMain.handle("gr:globalState", async e => fromSetup(e) ? await localApi("GET", "/api/global?sync=1") : null);
ipcMain.handle("gr:setGlobal", async (e, p) => {   // the team animations folder: a path, or "" to stop using one
  if (!fromSetup(e)) return null; if (p !== "" && (typeof p !== "string" || !path.isAbsolute(p) || !fs.existsSync(p))) return { error: "That folder isn't available right now." };
  const r = await localApi("PUT", "/api/settings", { globalFolder: p }); if (!r) return { error: "The review server didn't answer." };
  return await localApi("GET", "/api/global?sync=1");
});
ipcMain.handle("gr:connectFolder", async (e, p) => {
  if (!fromSetup(e) || typeof p !== "string") return { error: "Bad folder." };
  try { const found = wsx.scan(p); if (!found.length) return { linked: [], relinked: [], already: [], clash: [] }; return wsx.connect(HOME, found); } catch (err) { return { error: err.message }; }
});
ipcMain.handle("gr:relink", async (e, id, p) => { if (!fromSetup(e)) return { ok: false }; try { wsx.relink(HOME, String(id), String(p)); return { ok: true }; } catch (err) { return { ok: false, error: err.message }; } });
ipcMain.handle("gr:connectClaude", async e => {
  if (!fromSetup(e)) return { ok: false }; if (!canConnectClaude()) return { ok: false, error: "Open the installed Grow Reviewer app to connect Claude Code.", claude: await claudeState() };
  const bin = cc.findClaude(); if (!bin) return { ok: false, error: "Claude Code wasn't found on this Mac.", claude: await claudeState() };
  try { await cc.connect(bin, process.execPath, bridgePath()); return { ok: true, claude: await claudeState() }; } catch (err) { return { ok: false, error: String(err.stderr || err.message).slice(0, 300), claude: await claudeState() }; }
});
ipcMain.handle("gr:disconnectClaude", async e => { if (!fromSetup(e)) return { ok: false }; const bin = cc.findClaude(); return { ok: bin ? await cc.disconnect(bin) : false }; });
ipcMain.handle("gr:connectDesktop", async e => {
  if (!fromSetup(e)) return { ok: false }; if (!canConnectClaude()) return { ok: false, error: "Open the installed Grow Reviewer app to connect Claude.", desktop: desktopState() };
  if (!cd.found()) return { ok: false, error: "The Claude app wasn't found on this Mac. Install it from claude.ai/download, open it once, then connect again.", desktop: desktopState() };
  try { cd.connect(process.execPath, bridgePath()); return { ok: true, desktop: desktopState() }; } catch (err) { return { ok: false, error: err.message, desktop: desktopState() }; }
});
ipcMain.handle("gr:disconnectDesktop", async e => { if (!fromSetup(e)) return { ok: false }; try { cd.disconnect(); return { ok: true, desktop: desktopState() }; } catch (err) { return { ok: false, error: err.message }; } });
ipcMain.handle("gr:reveal", (e, p) => { if (fromSetup(e) && typeof p === "string") shell.showItemInFolder(p); });
ipcMain.handle("gr:checkUpdates", async e => { if (!fromSetup(e)) return { ok: false }; await updater.check({ manual: true, win: setupWin }); return { ok: true }; });
ipcMain.handle("gr:quit", e => { if (fromSetup(e)) app.quit(); });
ipcMain.handle("gr:openSettings", e => { try { if (/^http:\/\/(localhost|127\.0\.0\.1):\d+\//.test(e.senderFrame.url) || fromSetup(e)) openSetup("settings"); } catch {} });
async function resolveWorkspace() {
  if (process.env.REVIEW_HOME) { wsx.prepare(process.env.REVIEW_HOME); return process.env.REVIEW_HOME; }
  const p = readPointer(); if (p && fs.existsSync(p)) { try { wsx.prepare(p); return p; } catch (e) { return await openSetup("first", { missing: p + "\n(" + (e.code || e.message) + ")" }); } }
  return await openSetup("first", { missing: p || null });   // first launch, or the folder isn't there (an external drive that is unplugged)
}
// the menu's Settings / Claude items open the same screen
function openSettings() { return openSetup("settings"); }
// Keep Claude Code pointing at this app: a moved or updated app is silently registered again (only if it was connected before; never nags)
async function ensureClaude() {
  if (!canConnectClaude()) return;
  try { const d = cd.status(process.execPath, bridgePath()); if (d.registered && !d.current) { cd.connect(process.execPath, bridgePath()); log("reconnected the Claude app connector (the app moved or was updated)"); } } catch (e) { log("Claude app check failed: " + e.message); } const bin = cc.findClaude(); if (!bin) return;
  try { const st = await cc.status(bin, process.execPath, bridgePath()); if (st.registered && !st.current) { await cc.connect(bin, process.execPath, bridgePath()); log("reconnected the Claude Code MCP (the app moved or was updated)"); } } catch (e) { log("MCP check failed: " + e.message); }
}

// An Edit Review server left running from the old install (a terminal, start_review.sh) would show the old screen: stop it, ours replaces it.
function stopStaleServer() {
  try {
    const pids = execFileSync("/usr/sbin/lsof", ["-nP", `-iTCP:${PORT}`, "-sTCP:LISTEN", "-t"], { encoding: "utf8" }).split(/\s+/).filter(Boolean);
    for (const pid of pids) { const cmd = execFileSync("/bin/ps", ["-o", "command=", "-p", pid], { encoding: "utf8" }); if (/edit-review[\/\\]app[\/\\]server\.js|Grow Reviewer/.test(cmd) || /server\.js/.test(cmd)) { process.kill(+pid, "SIGTERM"); log("stopped an old review server, pid " + pid); } }
  } catch {}
}
async function startServer() {
  if (await isReview()) { stopStaleServer(); await new Promise(r => setTimeout(r, 700)); }
  const js = path.join(bundled(), "app", "server.js");
  server = fork(js, [], { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", PORT: String(PORT), REVIEW_HOME: HOME, GROW_REVIEWER_VERSION: app.getVersion() }, stdio: ["ignore", "pipe", "pipe", "ipc"] });
  server.stdout.on("data", d => log(String(d).trim())); server.stderr.on("data", d => log("ERR " + String(d).trim()));
  server.on("exit", c => { log("server exited " + c); if (!quitting && c) { dialog.showErrorBox("Grow Reviewer", "The review server stopped (code " + c + "). Another app may be using port " + PORT + ". See " + path.join(HOME, "server.log")); } });
  for (let i = 0; i < 40; i++) { if (await isReview()) return true; await new Promise(r => setTimeout(r, 250)); }
  return false;
}
const stateFile = () => path.join(app.getPath("userData"), "window.json");
function loadState() { try { const s = JSON.parse(fs.readFileSync(stateFile(), "utf8")); if (s && s.width >= 900 && s.height >= 600) return s; } catch {} return { width: 1440, height: 900 }; }
function createWindow() {
  const st = loadState();
  win = new BrowserWindow({ ...st, minWidth: 900, minHeight: 600, backgroundColor: "#0B0E13", title: "Grow Reviewer", show: false, webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, sandbox: true, spellcheck: false } });
  win.once("ready-to-show", () => win.show());
  win.on("close", () => { try { fs.writeFileSync(stateFile(), JSON.stringify(win.getBounds())); } catch {} });
  win.on("closed", () => { win = null; });
  win.webContents.setWindowOpenHandler(({ url }) => { if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", (e, url) => { if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//.test(url)) { e.preventDefault(); shell.openExternal(url); } });
  win.webContents.on("did-finish-load", () => log("window loaded " + win.webContents.getURL() + " (" + win.getSize().join("x") + ")"));
  win.webContents.on("did-fail-load", (_e, code, desc, url) => log("window failed to load " + url + ": " + desc + " (" + code + ")"));
  win.loadURL(URL_);
}
function menu() {
  const mac = process.platform === "darwin";
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    ...(mac ? [{ label: "Grow Reviewer", submenu: [{ role: "about" }, { label: "Check for Updates…", click: () => updater.check({ manual: true, win }) }, { label: "Settings…", accelerator: "CmdOrCtrl+,", click: () => openSettings() }, { type: "separator" }, { role: "hide" }, { role: "hideOthers" }, { role: "unhide" }, { type: "separator" }, { role: "quit" }] }] : []),
    { label: "File", submenu: [{ label: "Open Projects Folder", click: () => shell.openPath(path.join(HOME, "projects")) }, { label: "Settings: Folders & Claude Code…", click: () => openSettings() }, { label: "Open Animation Library Folder", click: () => { const d = path.join(HOME, "presets"); fs.mkdirSync(d, { recursive: true }); shell.openPath(d); } }, ...(mac ? [] : [{ type: "separator" }, { role: "quit" }])] },
    { role: "editMenu" },
    { label: "View", submenu: [{ role: "reload" }, { role: "forceReload" }, { type: "separator" }, { role: "resetZoom" }, { role: "zoomIn" }, { role: "zoomOut" }, { type: "separator" }, { role: "togglefullscreen" }, { role: "toggleDevTools" }] },
    { role: "windowMenu" },
    { label: "Help", submenu: [...(mac ? [] : [{ label: "Check for Updates…", click: () => updater.check({ manual: true, win }) }]), { label: "Open server log", click: () => shell.openPath(path.join(HOME, "server.log")) }] },
  ]));
}
// Claude's editing tools (ffmpeg, Python 3) live outside this app; say so once if they're missing.
function toolsNote() {
  const flag = path.join(app.getPath("userData"), "tools-checked"); if (fs.existsSync(flag)) return;
  const dirs = ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin", ...(process.env.PATH || "").split(":")], has = n => dirs.some(d => { try { fs.accessSync(path.join(d, n), fs.constants.X_OK); return true; } catch { return false; } });
  const miss = ["ffmpeg", "ffprobe", "python3"].filter(n => !has(n)); try { fs.writeFileSync(flag, "1"); } catch {}
  if (miss.length) dialog.showMessageBox(win || undefined, { type: "info", message: "One more thing for Claude's editing", detail: `Reviewing works already. To let Claude build previews it also needs: ${miss.join(", ")}.\n\nIn Terminal:  brew install ffmpeg python3\n(Homebrew: https://brew.sh)` });
}
app.whenReady().then(async () => {
  if (!app.requestSingleInstanceLock()) return;
  menu(); const ws = await resolveWorkspace(); if (!ws) return app.quit(); HOME = ws;
  const sk = installSkill(); if (!sk.ok) log("skill install: " + sk.why);
  const ok = await startServer();
  if (!ok) { dialog.showErrorBox("Grow Reviewer", "The review server didn't start. Look at " + path.join(HOME, "server.log")); return app.quit(); }
  createWindow(); setTimeout(toolsNote, 1500); setTimeout(ensureClaude, 3500);
  setTimeout(() => updater.check({ win }), 6000); setInterval(() => updater.check({ win }), 6 * 3600 * 1000);
  app.on("activate", () => { if (!win) createWindow(); else win.show(); });
});
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });   // on a Mac the app keeps running (Claude can still reach the review server)
app.on("before-quit", () => { quitting = true; if (server) try { server.kill(); } catch {} });
