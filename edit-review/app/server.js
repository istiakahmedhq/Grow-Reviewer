// Review app server: no dependencies. node server.js  ->  http://localhost:4190
// Projects live in ~/edit-review/projects/<id>/{manifest.json,notes.json,approval.json} ($REVIEW_HOME to move them). Media is streamed (with Range) from the paths in the manifest.
// One bad request never stops the app: every handler is guarded, and errors are logged.
const http = require("http"), fs = require("fs"), path = require("path"), { pipeline } = require("stream");
// the workspace: REVIEW_HOME, else the folder the creator chose in Grow Reviewer (~/.grow-reviewer/workspace.json), else ~/edit-review
const chosenWorkspace = () => { try { const p = JSON.parse(require("fs").readFileSync(require("path").join(require("os").homedir(), ".grow-reviewer", "workspace.json"), "utf8")).path; return typeof p === "string" && p ? p : null; } catch { return null; } };
const HOME = process.env.REVIEW_HOME || chosenWorkspace() || require("path").join(require("os").homedir(), "edit-review"), PORT = +process.env.PORT || 4190;
const PROJ = path.join(HOME, "projects"), PUB = path.join(__dirname, "public");
fs.mkdirSync(PROJ, { recursive: true });
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".mp4": "video/mp4", ".svg": "image/svg+xml", ".png": "image/png" };
const log = (...a) => console.error(new Date().toISOString(), ...a);
process.on("uncaughtException", e => log("uncaught:", e && e.stack || e));
process.on("unhandledRejection", e => log("unhandled:", e && e.stack || e));

const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, "utf8")); } catch { return d; } };
const arr = v => Array.isArray(v) ? v : [], obj = v => v && typeof v === "object" && !Array.isArray(v) ? v : {};
const projects = () => { try { return fs.readdirSync(PROJ).filter(d => fs.existsSync(path.join(PROJ, d, "manifest.json"))); } catch { return []; } };
const send = (res, code, body, type = "application/json", headers) => {
  if (res.headersSent || res.destroyed) { if (!res.writableEnded) res.destroy(); return; }   // never answer twice: end that one response instead
  res.writeHead(code, { "Content-Type": type, "Cache-Control": "no-store", ...headers }); res.end(typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body));
};
const fmt = t => { t = Math.max(0, +t || 0); const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = Math.floor(t % 60); return (h ? h + ":" + String(m).padStart(2, "0") : m) + ":" + String(s).padStart(2, "0"); };
// notes.json is an array; an older hand-edit may have left {"notes": [...]} or a dict keyed by id: read those too (a save writes the array back)
const ODD = new Set();
const noteList = n => (Array.isArray(n) ? n : Array.isArray(obj(n).notes) ? n.notes : Object.entries(obj(n)).map(([k, v]) => v && typeof v === "object" && !Array.isArray(v) ? { id: k, ...v } : null))
  .filter(x => x && typeof x === "object" && !Array.isArray(x));
function notesOf(id) {
  const n = readJSON(path.join(PROJ, id, "notes.json"), []);
  if (!Array.isArray(n) && !ODD.has(id)) { ODD.add(id); log("notes.json for", id, "isn't a list: reading it as", Array.isArray(obj(n).notes) ? "{notes: [...]}" : "notes keyed by id"); }
  return noteList(n);
}
// notes.json for a merge: [] when there is none yet, null when it is there but isn't valid JSON (half-written by something that doesn't take
// the lock); any other read error (a folder in the way, no permission) is thrown, so nothing is written over it
function notesStrict(f) {
  let t; try { t = fs.readFileSync(f, "utf8"); } catch (e) { if (e.code === "ENOENT") return []; throw new Error("Couldn't read the notes (" + (e.code || e.message) + ")"); }
  try { return noteList(JSON.parse(t)); } catch { return null; }
}
const sleep = ms => new Promise(ok => setTimeout(ok, ms));
let tmpN = 0;   // a unique temp name per write
// a page asking for the notes while a writer that doesn't lock is mid-write: look again for up to 200 ms rather than answer "no notes"
async function notesSettled(id) {
  const f = path.join(PROJ, id, "notes.json");
  for (let i = 0; ; i++) { let n = null; try { n = notesStrict(f); } catch {} if (n || i >= 8) return n || notesOf(id); await sleep(25); }
}
// notes.json is shared with Claude (register_review.py --reply): every read-modify-write holds notes.json.lock beside it, made
// create-exclusive with "<pid> <unix seconds>" (Edit Studio's state.json.lock rule). A lock older than 5 s (its own mtime) is stale and removed;
// after 2 s of waiting (every 25 ms) the save goes ahead anyway, so the app never hangs. Only the lock this process made is removed.
async function lockFile(f, what) {
  const until = Date.now() + 2000, none = () => {};
  for (let fd; ;) {
    try { fd = fs.openSync(f, "wx"); } catch (e) {
      if (e.code !== "EEXIST") { log(what + ":", e.code || e.message); return none; }   // can't lock here (folder gone, read-only): go ahead
      let age = null; try { const ls = fs.lstatSync(f); age = ls.isFile() ? Date.now() - ls.mtimeMs : Infinity; } catch {}   // null: it was just removed
      if (age !== null && age > 5000) { try { fs.unlinkSync(f); } catch (e2) { if (e2.code !== "ENOENT") { log(what + ": stale lock stays:", e2.code); return none; } } continue; }
      if (Date.now() >= until) { log(what + ": still held after 2 s, going ahead"); return none; }
      await sleep(age === null ? 1 : 25);
      continue;
    }
    const token = `${process.pid} ${Math.floor(Date.now() / 1000)}`; let wrote = false;
    try { fs.writeSync(fd, token); wrote = true; } catch {} finally { try { fs.closeSync(fd); } catch {} }
    return () => { try { if (!wrote || (fs.lstatSync(f).isFile() && fs.readFileSync(f, "utf8") === token)) fs.unlinkSync(f); } catch {} };   // by content: on exFAT the inode changes once closed
  }
}
// Reference files on a note (images for a look, fonts for a typography style): POST /api/projects/<id>/attachments?name=<file name>
// with the file as the raw body. Kept in ~/edit-review/projects/<id>/attachments/<att-id>-<safe name>; the note stores {id,name,file,size,kind}.
const ATT_EXT = { ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif", ".webp": "image/webp", ".avif": "image/avif",
  ".heic": "image/heic", ".heif": "image/heif", ".bmp": "image/bmp", ".svg": "image/svg+xml", ".tif": "image/tiff", ".tiff": "image/tiff",
  ".ttf": "font/ttf", ".otf": "font/otf", ".woff": "font/woff", ".woff2": "font/woff2", ".pdf": "application/pdf",
  ".mp4": "video/mp4", ".m4v": "video/mp4", ".mov": "video/quicktime", ".webm": "video/webm", ".mkv": "video/x-matroska", ".avi": "video/x-msvideo",
  ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4", ".aac": "audio/aac", ".ogg": "audio/ogg", ".flac": "audio/flac" };
const attKind = ext => { const t = ATT_EXT[ext] || ""; return /^font\//.test(t) ? "font" : /^image\//.test(t) ? "image" : /^video\//.test(t) ? "video" : /^audio\//.test(t) ? "audio" : "file"; };   // anything can be attached: a file of any other type is kind "file"
const MAX_ATT = 800 * 1024 * 1024;
const attDir = id => path.join(PROJ, id, "attachments");
const attPath = (id, f) => typeof f === "string" && /^[\w.-]+$/.test(f) && !f.startsWith(".") ? path.join(attDir(id), f) : null;
// ---------- project memory: PROJECT.md + project-log.md in every project's own folder ----------
// So a video can be picked up again later (by a new chat, on another Mac): what it is, every version, every round of notes, what Claude did.
const stampNow = () => { const d = new Date(), z = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`; };
const safeId = id => typeof id === "string" && /^[\w-]+$/.test(id) ? id : null;
function writeAtomic(f, text) { const t = `${f}.${process.pid}.tmp`; fs.writeFileSync(t, text); fs.renameSync(t, f); }
function projectMd(id) {
  const d = path.join(PROJ, id), man = obj(readJSON(path.join(d, "manifest.json"), {})), ap = obj(readJSON(path.join(d, "approval.json"), {})), notes = notesOf(id);
  const open = notes.filter(n => n.status !== "done").sort((a, b) => a.t - b.t), done = notes.filter(n => n.status === "done").sort((a, b) => a.t - b.t);
  const when = t => t ? String(t).replace("T", " ").slice(0, 16) : "";
  const noteLine = n => `- [${fmt(n.t)}${n.t1 ? "-" + fmt(n.t1) : ""}] (${n.tag || "Other"}) ${String(n.text || "").replace(/\s+/g, " ").trim()}${notePresets(n).length ? ` | animation preset${notePresets(n).length > 1 ? "s" : ""}: ${notePresets(n).map(p => obj(p).name || obj(p).id).join(", ")}` : ""}${arr(n.attachments).length ? ` | ${arr(n.attachments).length} attachment(s)` : ""}${n.reply ? `\n    - Claude: ${String(n.reply).replace(/\s+/g, " ").trim()}` : ""}`;
  let log = ""; try { log = fs.readFileSync(path.join(d, "project-log.md"), "utf8").trim().split("\n").slice(-60).join("\n"); } catch {}
  return `# ${man.title || id}

This file is written by Grow Reviewer and kept up to date. Read it first when you come back to this video.

- Project id: ${id}
- Status: ${ap.status || "preview"}${ap.at ? " (" + when(ap.at) + ")" : ""}
- Folder: ${d}
- Claude chat that owns it: ${man.thread || "(none: made before chats were tracked)"}
- Preview: ${man.width || "?"}x${man.height || "?"}, ${Math.round((man.duration || 0) * 10) / 10}s, ${man.fps || "?"} fps${man.batch ? ", batch: " + man.batch : ""}
- Last registered: ${when(man.registeredAt)}${man.finalPath ? "\n- Final render (saved in this project): " + man.finalPath : ""}

## Versions
${arr(man.versions).length ? arr(man.versions).map(v => `- ${v.label || v.id} (${when(v.at)}): ${path.join(d, "versions", v.id + ".mp4")}`).join("\n") : "- (only the current preview)"}
- Latest preview file: ${obj(man.video).edited || "?"}
${obj(man.video).original ? "- Original footage (720p): " + obj(man.video).original : ""}

## Open notes (${open.length})
${open.length ? open.map(noteLine).join("\n") : "- none"}

## Done notes (${done.length})
${done.length ? done.map(noteLine).join("\n") : "- none"}

## History
${log || "- (nothing yet)"}

## Files in this folder
manifest.json (the preview and its edits), notes.json (every note), approval.json, versions/ (every preview ever registered), attachments/ (reference files on notes), drawings/ (pen marks), project-log.md (this history).
`;
}
function writeProjectMd(id) { id = safeId(id); if (!id || !fs.existsSync(path.join(PROJ, id, "manifest.json"))) return; try { writeAtomic(path.join(PROJ, id, "PROJECT.md"), projectMd(id)); } catch (e) { log("PROJECT.md", id, e.message); } }
function logEvent(id, text) {
  id = safeId(id); if (!id || !fs.existsSync(path.join(PROJ, id))) return;
  try { fs.appendFileSync(path.join(PROJ, id, "project-log.md"), `- ${stampNow()} ${String(text).replace(/\s+/g, " ").trim().slice(0, 1500)}\n`); } catch (e) { log("project-log", id, e.message); }
  writeProjectMd(id);
}

// ---------- MCP: Claude Code talks to this app (JSON-RPC over HTTP at POST /mcp; scripts/mcp-bridge.js is the stdio side Claude Code starts) ----------
const MCP_VERSION = process.env.GROW_REVIEWER_VERSION || "dev";   // the app passes its own version
const MCP_TOOLS = [
  { name: "projects", description: "List every video project in the Grow Reviewer workspace: id, title, status, open notes, and which Claude chat owns it. Call this first when the creator mentions a video, so you continue an existing project instead of starting a new one.", inputSchema: { type: "object", properties: {} } },
  { name: "project", description: "Everything about one video project: its PROJECT.md history (versions, every round of notes and what was done) plus the open notes with attachment and animation-preset paths. Read this when you come back to a video, in any chat.", inputSchema: { type: "object", properties: { id: { type: "string", description: "project id" } }, required: ["id"] } },
  { name: "notes", description: "The creator's OPEN notes on a video, with exact timestamps, which edit each is about, pen drawings, attachments and animation presets (a preset note means: copy that animation exactly). Use after the creator sends notes.", inputSchema: { type: "object", properties: { id: { type: "string" } }, required: ["id"] } },
  { name: "reply", description: "Answer a note after you handled it: marks it done and shows your reply in the app. Reply on EVERY note you handled, one line saying what you changed.", inputSchema: { type: "object", properties: { id: { type: "string" }, note: { type: "string", description: "note id" }, text: { type: "string", description: "what you changed, one line" }, status: { type: "string", enum: ["done", "open"], description: "default done" } }, required: ["id", "note", "text"] } },
  { name: "log", description: "Write down something future chats must know about this video (a decision, a style choice, why something was done). It is saved in the project's own folder and shown in PROJECT.md.", inputSchema: { type: "object", properties: { id: { type: "string" }, entry: { type: "string" } }, required: ["id", "entry"] } },
  { name: "preview_settings", description: "How to render the review PREVIEW (set by the creator in the app): short edge, bitrate, sizes and ffmpeg arguments. Never guess the quality and never ask the creator: read it here.", inputSchema: { type: "object", properties: {} } },
  { name: "final", description: "After the creator APPROVES a video in the app and you rendered the full-quality final: put it in the project. Saves the file in the project's own final/ folder and marks the project final. Use an absolute path.", inputSchema: { type: "object", properties: { id: { type: "string" }, path: { type: "string", description: "absolute path of the final render" } }, required: ["id", "path"] } },
  { name: "animations", description: "The creator's animation library, by category: motion-graphics, typography (text), b-roll (including how it appears on screen), on-screen. Each entry has the code breakdown path (HyperFrames) and the preview GIF path. Use it when the creator asks for a kind of animation (\"a typography pop-in\") or a note names a preset: read its breakdown and recreate that motion exactly.", inputSchema: { type: "object", properties: { category: { type: "string", enum: ["motion-graphics", "typography", "b-roll", "on-screen"], description: "optional filter" } } } },
  { name: "register", description: "Put a rendered preview in Grow Reviewer for the creator to review (creates the project folder, keeps every version, ties the video to this chat). Use absolute paths. Pass chat_id = the value of $CLAUDE_CODE_SESSION_ID (run: echo $CLAUDE_CODE_SESSION_ID) so notes and approvals come back to this chat. Use a NEW id for a new project; reuse an id to add a new version of the same project. After it, start the background listener: python3 ~/.claude/skills/edit-review/scripts/review_wait.py", inputSchema: { type: "object", properties: { id: { type: "string" }, title: { type: "string" }, preview: { type: "string", description: "absolute path of the 720p preview .mp4" }, original: { type: "string", description: "absolute path of the 720p untouched footage" }, events: { type: "string", description: "absolute path of events.json" }, words: { type: "string", description: "absolute path of words.json" }, batch: { type: "string" }, chat_id: { type: "string" }, adopt: { type: "boolean", description: "take over a video made in another chat (only when the creator says so)" } }, required: ["id", "title", "preview"] } },
];
const runPy = (script, args, env) => new Promise(res => {
  const py = require("child_process").spawn("python3", [path.join(__dirname, "..", "scripts", script), ...args], { env: { ...process.env, PATH: ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH || "/usr/bin:/bin"].join(":"), REVIEW_HOME: HOME, PORT: String(PORT), ...env } });
  let out = ""; const add = d => { if (out.length < 20000) out += d; }; py.stdout.on("data", add); py.stderr.on("data", add);
  const kill = setTimeout(() => { try { py.kill("SIGTERM"); } catch {} }, 120000);
  py.on("error", e => { clearTimeout(kill); res({ code: -1, out: "Couldn't run python3: " + e.message }); }); py.on("close", c => { clearTimeout(kill); res({ code: c, out: out.trim() }); });
});
function specText() { const s = settings(), e = s.previewShortEdge, m = s.previewMbps, w = Math.round(e * 16 / 9 / 2) * 2, h45 = Math.round(e * 5 / 4 / 2) * 2;
  return JSON.stringify({ shortEdge: e, videoMbps: m, codec: "h264", audio: "aac 128k", sameFrameRateAsTheEdit: true, sizes: { "landscape 16:9": `${w}x${e}`, "vertical 9:16": `${e}x${w}`, "4:5": `${e}x${h45}`, square: `${e}x${e}` },
    ffmpegPreviewArgs: ["-c:v", "libx264", "-b:v", m + "M", "-maxrate", Math.round(m * 15) / 10 + "M", "-bufsize", Math.round(m * 30) / 10 + "M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
    scaleFilter: `scale='if(gt(iw,ih),-2,${e})':'if(gt(iw,ih),${e},-2)'`, note: "The final render is NEVER done at this quality: only after the creator approves in the app." }, null, 1); }
async function mcpTool(name, a) {
  a = obj(a); const txt = (t, err) => ({ content: [{ type: "text", text: String(t) }], ...(err ? { isError: true } : {}) });
  const need = k => { if (typeof a[k] !== "string" || !a[k].trim()) throw new Error(`"${k}" is required`); return a[k]; };
  const pid = () => { const id = safeId(need("id")); if (!id || !fs.existsSync(path.join(PROJ, id, "manifest.json"))) throw new Error(`No project "${a.id}". Call projects to see them.`); return id; };
  try {
    if (name === "projects") {
      const rows = projects().map(id => { const m = obj(readJSON(path.join(PROJ, id, "manifest.json"), {})), ap = obj(readJSON(path.join(PROJ, id, "approval.json"), {})), n = notesOf(id).filter(x => x.status !== "done").length; return { id, title: m.title || id, status: ap.status || "preview", openNotes: n, versions: arr(m.versions).length || 1, chat: m.thread ? m.thread.slice(0, 8) : null, lastRegistered: m.registeredAt || null }; });
      return txt(`Workspace: ${HOME}\n${rows.length} project(s)\n\n` + (rows.map(r => `- ${r.id}: "${r.title}" | ${r.status} | ${r.openNotes} open note(s) | ${r.versions} version(s)${r.chat ? " | chat " + r.chat : ""}`).join("\n") || "(none yet)"));
    }
    if (name === "project") { const id = pid(); writeProjectMd(id); return txt(fs.readFileSync(path.join(PROJ, id, "PROJECT.md"), "utf8") + "\n---\n" + brief(id)); }
    if (name === "notes") return txt(brief(pid(), true));
    if (name === "preview_settings") return txt(specText());
    if (name === "final") { const id = pid(), f = need("path"); if (!path.isAbsolute(f) || !fs.existsSync(f)) throw new Error('"path" must be an absolute path to an existing file'); const r = await runPy("register_review.py", ["--id", id, "--mark-final", f]); return txt(r.out || "ok", r.code !== 0); }
    if (name === "animations") {
      const L = presetList().filter(x => !a.category || x.category === a.category);
      return txt(L.length ? L.map(x => { let hb = false; try { hb = !!fs.readFileSync(x.breakdownFile, "utf8").trim(); } catch {} return `- ${x.id}: "${x.name}" | ${catLabel(x.category) || "no category"} | ${x.source === "team" ? "team" : x.source === "builtin" ? "starter" : "mine"}${x.description ? " | " + x.description : ""}\n    breakdown: ${hb ? x.breakdownFile : "NONE YET (break the preview down and save it to " + x.breakdownFile + ")"}\n    preview: ${path.join(x.dir, x.media)}`; }).join("\n") : "No animations in the library" + (a.category ? " for that category" : "") + " yet.");
    }
    if (name === "log") { const id = pid(); logEvent(id, "Claude: " + need("entry")); return txt("Saved to " + path.join(PROJ, id, "project-log.md")); }
    if (name === "reply") { const id = pid(), r = await runPy("register_review.py", ["--id", id, "--reply", need("note"), need("text"), ...(a.status ? ["--status", String(a.status)] : [])]); return txt(r.out || "ok", r.code !== 0); }
    if (name === "register") {
      const id = safeId(need("id")); if (!id) throw new Error("id may only contain letters, numbers, - and _"); const isAbs = p => typeof p === "string" && path.isAbsolute(p) && fs.existsSync(p);
      for (const k of ["preview", "original", "events", "words"]) if (a[k] && !isAbs(a[k])) throw new Error(`"${k}" must be an absolute path to an existing file`);
      if (!isAbs(a.preview)) throw new Error('"preview" must be an absolute path to an existing file');
      const args = ["--id", id, "--title", need("title"), "--preview", a.preview, ...(a.original ? ["--original", a.original] : []), ...(a.events ? ["--events", a.events] : []), ...(a.words ? ["--words", a.words] : []), ...(a.batch ? ["--batch", String(a.batch)] : []), ...(a.adopt ? ["--adopt"] : [])];
      const r = await runPy("register_review.py", args, a.chat_id ? { CLAUDE_CODE_SESSION_ID: String(a.chat_id).replace(/[^\w-]/g, "") } : {});
      return txt((r.out || "(no output)") + (r.code === 0 && !a.chat_id ? "\n\nNote: no chat_id was passed, so this video is not tied to this chat (notes can't be woken back into it). Run `echo $CLAUDE_CODE_SESSION_ID` and register again with chat_id." : ""), r.code !== 0);
    }
    return txt(`Unknown tool ${name}`, true);
  } catch (e) { return txt(String(e.message || e), true); }
}
async function mcpHandle(msg) {
  const id = msg && msg.id, ok = result => ({ jsonrpc: "2.0", id, result }), bad = (code, message) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });
  if (!msg || msg.jsonrpc !== "2.0" || typeof msg.method !== "string") return bad(-32600, "Invalid request");
  if (id === undefined) return null;                                   // a notification (e.g. notifications/initialized): nothing to answer
  switch (msg.method) {
    case "initialize": { const v = obj(msg.params).protocolVersion; return ok({ protocolVersion: ["2025-06-18", "2025-03-26", "2024-11-05"].includes(v) ? v : "2025-03-26", capabilities: { tools: { listChanged: false } }, serverInfo: { name: "grow-reviewer", version: MCP_VERSION },
      instructions: "Grow Reviewer keeps each video as its own project folder with its history. Call projects first. Use register to put a preview up for review, notes to read what the creator wants changed, reply on every note you handled, log to record decisions, project to catch up on a video from an earlier chat." }); }
    case "ping": return ok({});
    case "tools/list": return ok({ tools: MCP_TOOLS });
    case "tools/call": { const p = obj(msg.params); if (!MCP_TOOLS.some(t => t.name === p.name)) return bad(-32602, "Unknown tool " + p.name); return ok(await mcpTool(p.name, p.arguments)); }
    case "resources/list": return ok({ resources: [] });
    case "prompts/list": return ok({ prompts: [] });
    default: return bad(-32601, "Method not found: " + msg.method);
  }
}

// ---------- settings: how Claude must make previews (read by Claude with scripts/review_spec.py; set in the app) ----------
const SETTINGS_DEF = { previewShortEdge: 720, previewMbps: 3, autoWake: false, globalFolder: "" }, SHORT_EDGES = [360, 480, 540, 720, 1080];
function settings() {
  const s = obj(readJSON(path.join(HOME, "settings.json"), {})), out = { ...SETTINGS_DEF };
  if (SHORT_EDGES.includes(+s.previewShortEdge)) out.previewShortEdge = +s.previewShortEdge;
  if (+s.previewMbps >= 1 && +s.previewMbps <= 20) out.previewMbps = Math.round(+s.previewMbps * 10) / 10;
  out.autoWake = s.autoWake === true;
  out.globalFolder = typeof s.globalFolder === "string" && path.isAbsolute(s.globalFolder) ? s.globalFolder : "";
  if (typeof s.wakeTools === "string" && s.wakeTools.trim()) out.wakeTools = s.wakeTools.trim().slice(0, 600);   // advanced: edit settings.json
  return out;
}
// ---------- wake: when nobody is listening in a video's chat, reopen THAT chat (opt-in, Settings) ----------
// Claude Code can resume a chat by its id and run one turn in it (`claude --resume <id> -p ...`). The press is already in the queue; the resumed
// chat reads it with review_wait.py, applies the notes (or renders the final) and answers on every note. One wake per chat at a time.
const WAKE = new Map(), LASTWAKE = new Map();   // chat id -> { pid, since } while it runs; chat id -> { ok, why, at } after
let signedInAt = 0, signedIn = false;
function claudeSignedIn(bin) {   // the headless `claude` signs in on its own, apart from the desktop app: ask it (cached for a minute)
  if (Date.now() - signedInAt < 60000) return signedIn;
  try { const o = JSON.parse(require("child_process").execFileSync(bin, ["auth", "status"], { encoding: "utf8", timeout: 8000, stdio: ["ignore", "pipe", "ignore"] })); signedIn = !!o.loggedIn; } catch { signedIn = false; }
  signedInAt = Date.now(); return signedIn;
}
const NOT_SIGNED_IN = "Claude Code isn't signed in for background use. Open Terminal, type claude, and sign in once (/login).";
const WAKE_TOOLS = "mcp__grow-reviewer,Read,Edit,Write,Glob,Grep,Bash(python3 *),Bash(ffmpeg *),Bash(ffprobe *),Bash(node *),Bash(npx *),Bash(ls *),Bash(cat *),Bash(mkdir *),Bash(cp *),Bash(mv *)";
function claudeBin() {
  const os_ = require("os"), cands = [process.env.CLAUDE_BIN, path.join(os_.homedir(), ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", path.join(os_.homedir(), ".claude/local/claude"), path.join(os_.homedir(), ".npm-global/bin/claude")].filter(Boolean);
  try { const base = path.join(os_.homedir(), "Library/Application Support/Claude/claude-code"); for (const v of fs.readdirSync(base).sort().reverse()) { const d = path.join(base, v); for (const w of fs.readdirSync(d)) cands.push(path.join(d, w, "claude.app/Contents/MacOS/claude")); } } catch {}
  return cands.find(f => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } }) || null;
}
// where that chat lives: Claude Code keeps each chat in ~/.claude/projects/<folder>/<id>.jsonl, and resume only works from the chat's own folder
function chatCwd(thread) {
  const root = path.join(require("os").homedir(), ".claude", "projects");
  try { for (const d of fs.readdirSync(root)) { const f = path.join(root, d, thread + ".jsonl"); if (!fs.existsSync(f)) continue;
    const fd = fs.openSync(f, "r"), buf = Buffer.alloc(65536), n = fs.readSync(fd, buf, 0, buf.length, 0); fs.closeSync(fd);
    const m = /"cwd":"((?:[^"\\]|\\.)*)"/.exec(buf.slice(0, n).toString("utf8")); if (m) { try { return JSON.parse('"' + m[1] + '"'); } catch {} } } } catch {}
  return null;
}
function wakeChat(thread, project, action) {
  if (!thread || !/^[\w-]+$/.test(thread)) return { started: false, why: "This video isn't tied to a Claude chat." };
  const w = WAKE.get(thread); if (w) { try { process.kill(w.pid, 0); return { started: false, why: "Claude is already being woken in that chat.", already: true }; } catch { WAKE.delete(thread); } }
  const bin = claudeBin(); if (!bin) return { started: false, why: "Claude Code wasn't found on this computer." };
  if (!claudeSignedIn(bin)) { LASTWAKE.set(thread, { ok: false, why: NOT_SIGNED_IN, at: Date.now() }); return { started: false, why: NOT_SIGNED_IN }; }
  const cwd = chatCwd(thread) || obj(readJSON(path.join(PROJ, project, "manifest.json"), {})).threadCwd; if (!cwd || !fs.existsSync(cwd)) return { started: false, why: "That chat's folder couldn't be found." };
  const man = obj(readJSON(path.join(PROJ, project, "manifest.json"), {})), st = settings(), os_ = require("os");
  const prompt = `The creator just pressed "${action === "approved" ? "Approve & render final" : "Send notes to Claude"}" in the Grow Reviewer app for the video "${man.title || project}" (id ${project}). ` +
    `You are being woken up in this chat by the app, with nobody typing. Use the edit-review skill. This chat's id is ${thread}: pass --thread ${thread} to its scripts. ` +
    `First run: python3 ~/.claude/skills/edit-review/scripts/review_wait.py --thread ${thread} --timeout 0.01   (it prints the pending press and the open notes). ` +
    `Then do exactly what the skill says for that press: apply every open note, re-render the preview, register it again with --thread ${thread}, and reply on every note with register_review.py --reply; ` +
    `for an approval render the full-quality final. Read the preview settings with review_spec.py. Do NOT start review_wait.py in the background at the end (this run ends when you finish). Finish with one short line saying what you did.`;
  const args = ["--resume", thread, "-p", prompt, "--allowedTools", st.wakeTools || WAKE_TOOLS, "--output-format", "text"];
  const logf = path.join(HOME, "wake.log"); fs.mkdirSync(HOME, { recursive: true });
  const fd = fs.openSync(logf, "a"); fs.writeSync(fd, `\n[${new Date().toISOString()}] waking chat ${thread} for ${project} (${action}) in ${cwd}\n`);
  const env = { ...process.env, PATH: ["/opt/homebrew/bin", "/usr/local/bin", path.join(os_.homedir(), ".local/bin"), process.env.PATH || "/usr/bin:/bin"].join(":"), REVIEW_HOME: HOME, PORT: String(PORT) };
  const cp = require("child_process").spawn(bin, args, { cwd, env, stdio: ["ignore", fd, fd] });
  WAKE.set(thread, { pid: cp.pid, since: Date.now() });
  const kill = setTimeout(() => { try { cp.kill("SIGTERM"); } catch {} }, 45 * 60 * 1000);
  cp.on("exit", c => { clearTimeout(kill); WAKE.delete(thread); LASTWAKE.set(thread, { ok: c === 0, why: c === 0 ? "" : "The woken chat stopped with an error (see wake.log in the review folder).", at: Date.now() }); try { fs.writeSync(fd, `[${new Date().toISOString()}] woken chat ${thread} finished (exit ${c})\n`); fs.closeSync(fd); } catch {} });
  cp.on("error", e => { clearTimeout(kill); WAKE.delete(thread); log("wake", e.message); });
  return { started: true };
}

// ---------- the TEAM library: a folder the creator points at (a NAS folder or any folder) ----------
// The app only READS that folder (it never edits what is in it) and keeps a local copy in <workspace>/presets-global, so the animations still work when the
// NAS is off and Claude can always read their code. The one thing it writes there is "Share with team": a new animation copied in under <category>/<id>/.
const TEAM_CACHE = () => path.join(HOME, "presets-global");
const globalState = { folder: "", reachable: null, writable: false, count: 0, cats: {}, error: "", syncedAt: 0 };
const globalFolder = () => { const g = settings().globalFolder; return typeof g === "string" && g && path.isAbsolute(g) ? g : ""; };
const isPresetDir = d => { try { return fs.existsSync(path.join(d, "preset.json")) && [".gif", ".mp4"].some(e => fs.existsSync(path.join(d, "preview" + e))); } catch { return false; } };
function scanTeam(root) {   // every animation folder inside the team folder (category sub-folders or flat, up to 3 levels deep)
  const out = [], used = new Set();
  const walk = (d, depth, parent) => {
    let ents = []; try { ents = fs.readdirSync(d, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name)); } catch { return; }
    for (const e of ents) {
      if (!e.isDirectory() && !e.isSymbolicLink()) continue; if (e.name.startsWith(".")) continue; const p = path.join(d, e.name);
      if (isPresetDir(p)) {
        let id = e.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "animation", base = id, i = 2; while (used.has(id)) id = base + "-" + i++; used.add(id);
        const meta = obj(readJSON(path.join(p, "preset.json"), {})); out.push({ id, dir: p, category: catId(meta.category) || catId(parent) });
      } else if (depth < 3) walk(p, depth + 1, e.name);
    }
  };
  walk(root, 1, ""); return out;
}
const fileSig = f => { try { const s = fs.statSync(f); return s.size + ":" + Math.floor(s.mtimeMs); } catch { return "-"; } };
let syncing = null;
function syncGlobal() {
  if (syncing) return syncing;
  syncing = (async () => {
    const st = globalState, dir = globalFolder(), cache = TEAM_CACHE(); st.folder = dir; st.syncedAt = Date.now(); st.error = "";
    if (!dir) { try { fs.rmSync(cache, { recursive: true, force: true }); } catch {} Object.assign(st, { reachable: null, writable: false, count: 0, cats: {} }); return st; }
    let ok = false; try { ok = fs.statSync(dir).isDirectory(); fs.readdirSync(dir); } catch {}
    if (!ok) { st.reachable = false; st.error = "Can't reach that folder right now (is the NAS connected?). Showing the last copy."; try { st.count = fs.readdirSync(cache).length; } catch { st.count = 0; } return st; }
    st.reachable = true; try { fs.accessSync(dir, fs.constants.W_OK); st.writable = true; } catch { st.writable = false; }
    const found = scanTeam(dir), keep = new Set(); st.cats = {}; fs.mkdirSync(cache, { recursive: true });
    for (const f of found) {
      keep.add(f.id); st.cats[f.category || "none"] = (st.cats[f.category || "none"] || 0) + 1;
      const dest = path.join(cache, f.id), media = [".gif", ".mp4"].map(e => "preview" + e).find(n => fs.existsSync(path.join(f.dir, n)));
      const sig = ["preset.json", media, "breakdown.md"].map(n => fileSig(path.join(f.dir, n))).join("|"); let old = ""; try { old = fs.readFileSync(path.join(dest, ".team-sig"), "utf8"); } catch {}
      if (old === sig) continue;
      try {
        fs.mkdirSync(dest, { recursive: true });
        for (const n of ["preset.json", media, "breakdown.md"]) if (fs.existsSync(path.join(f.dir, n))) await fs.promises.copyFile(path.join(f.dir, n), path.join(dest, n));   // a breakdown Claude wrote into the copy stays if the team folder has none
        for (const e of [".gif", ".mp4"]) if ("preview" + e !== media) fs.rmSync(path.join(dest, "preview" + e), { force: true });
        { const mp = path.join(dest, "preset.json"), meta = obj(readJSON(mp, {})); if (f.category && catId(meta.category) !== f.category) { meta.category = f.category; fs.writeFileSync(mp, JSON.stringify(meta, null, 1)); } }   // the category can come from the sub-folder it sits in
        fs.writeFileSync(path.join(dest, ".team-sig"), sig);
      } catch (e) { log("team sync", f.id, e.message); }
    }
    try { for (const d of fs.readdirSync(cache)) if (!keep.has(d)) fs.rmSync(path.join(cache, d), { recursive: true, force: true }); } catch {}   // only our own copy is ever removed
    st.count = found.length; return st;
  })().finally(() => { syncing = null; });
  return syncing;
}
async function shareToTeam(id) {
  const x = presetFind(id); if (!x) return { code: 404, error: "not found" };
  if (x.source !== "mine") return { code: 400, error: x.source === "team" ? "That one is already a team animation." : "Only your own animations can be shared." };
  const dir = globalFolder(); if (!dir) return { code: 400, error: "No team folder is set. Choose one in Settings first." };
  await syncGlobal(); if (!globalState.reachable) return { code: 503, error: "The team folder isn't reachable right now." };
  if (!globalState.writable) return { code: 403, error: "The team folder is read-only for you, so you can use its animations but not add new ones." };
  if (!x.category) return { code: 400, error: "Choose a category for this animation first (open it and pick one), then share." };
  if (scanTeam(dir).some(f => f.id === id)) return { code: 409, error: "An animation with that name is already in the team folder." };
  const dest = path.join(dir, x.category, id);
  try {
    fs.mkdirSync(dest, { recursive: true });
    const meta = obj(readJSON(path.join(x.dir, "preset.json"), {})); delete meta.sharedAt; fs.writeFileSync(path.join(dest, "preset.json"), JSON.stringify({ name: meta.name || x.name, description: meta.description || "", category: x.category, created: meta.created || new Date().toISOString() }, null, 1));
    fs.copyFileSync(path.join(x.dir, x.media), path.join(dest, x.media)); if (fs.existsSync(x.breakdownFile)) fs.copyFileSync(x.breakdownFile, path.join(dest, "breakdown.md"));
    fs.writeFileSync(path.join(x.dir, "preset.json"), JSON.stringify({ ...meta, sharedAt: new Date().toISOString() }, null, 1));
  } catch (e) { try { fs.rmSync(dest, { recursive: true, force: true }); } catch {} return { code: 500, error: "Couldn't copy it there: " + (e.code || e.message) }; }
  await syncGlobal(); return { code: 200, ok: true, id, category: x.category };
}

// ---------- animation presets: the reference library ----------
// A preset is a folder: preset.json {name, description}, preview.gif (or preview.mp4), breakdown.md (the code breakdown Claude copies from).
// Starter presets ship with the skill (<skill>/presets, replaced on update); the ones people add live in ~/edit-review/presets (kept on update).
const PRESET_ROOTS = () => [{ dir: path.join(__dirname, "..", "presets"), builtin: true, source: "builtin" }, { dir: TEAM_CACHE(), builtin: true, source: "team" }, { dir: path.join(HOME, "presets"), builtin: false, source: "mine" }];
const PRESET_MEDIA = { ".gif": "image/gif", ".mp4": "video/mp4" }, MAX_PRESET = 40 * 1024 * 1024;
// the four kinds of animation in the library
const PRESET_CATS = [{ id: "motion-graphics", label: "Motion graphics" }, { id: "typography", label: "Text & typography" }, { id: "b-roll", label: "B-roll (and how it appears)" }, { id: "on-screen", label: "On-screen animation" }];
const catId = c => PRESET_CATS.some(x => x.id === c) ? c : "", catLabel = c => (PRESET_CATS.find(x => x.id === c) || {}).label || "";
const presetId = s => typeof s === "string" && /^[a-z0-9][a-z0-9-]{0,60}$/.test(s) ? s : null;
function presetFind(id) {
  if (!presetId(id)) return null;
  for (const r of PRESET_ROOTS()) {
    const d = path.join(r.dir, id); if (!fs.existsSync(path.join(d, "preset.json"))) continue;
    const meta = obj(readJSON(path.join(d, "preset.json"), {})), media = [".gif", ".mp4"].map(e => "preview" + e).find(f => fs.existsSync(path.join(d, f)));
    if (media) return { id, dir: d, builtin: r.builtin, source: r.source, name: String(meta.name || id).slice(0, 80), description: String(meta.description || "").slice(0, 400), category: catId(meta.category), media, kind: media.endsWith(".mp4") ? "mp4" : "gif", breakdownFile: path.join(d, "breakdown.md") };
  }
  return null;
}
function presetList() {
  const seen = new Set(), out = [];
  for (const r of PRESET_ROOTS()) { let ds = []; try { ds = fs.readdirSync(r.dir).sort(); } catch {} for (const id of ds) { if (seen.has(id)) continue; const x = presetFind(id); if (x) { seen.add(id); out.push(x); } } }
  return out;
}
function presetPub(x) { let b = ""; try { b = fs.readFileSync(x.breakdownFile, "utf8"); } catch {} return { id: x.id, name: x.name, description: x.description, category: x.category, categoryLabel: catLabel(x.category), kind: x.kind, builtin: x.builtin, source: x.source, shared: !!(x.source === "mine" && obj(readJSON(path.join(x.dir, "preset.json"), {})).sharedAt), hasBreakdown: !!b.trim(), breakdown: b }; }
const jline = o => JSON.stringify(o).replace(/[\u2028\u2029\u0085]/g, c => "\\u" + c.charCodeAt(0).toString(16).padStart(4, "0"));   // one line, whatever the text holds
const MAX_BODY = 8 * 1024 * 1024;
const readBody = (req, done) => { const parts = []; let n = 0, over = false;
  req.on("data", c => { if (over) return; n += c.length; if (n > MAX_BODY) { over = true; done(new Error("too big")); } else parts.push(c); });
  req.on("end", () => { if (!over) done(null, Buffer.concat(parts).toString("utf8")); }); req.on("error", e => { if (!over) { over = true; done(e); } }); };

// The creator's accent colour from creator setup (~/.claude/creator-profile/profile.json "accent"), so the review page wears it the way the
// Studio's Preview does; null when none is set (the page keeps its default). Only a plain hex or rgb()/hsl() colour is passed on.
function accent() {
  const a = obj(readJSON(path.join(require("os").homedir(), ".claude/creator-profile/profile.json"), {})).accent;
  if (typeof a !== "string") return null; const c = a.trim();
  return /^#?([0-9a-f]{3}|[0-9a-f]{6})$/i.test(c) ? (c.startsWith("#") ? c : "#" + c) : /^(rgb|hsl)a?\([\d\s.,%/+-]{3,60}\)$/i.test(c) ? c : null;
}
// Is Claude listening? review_wait.py writes listening.json {pid, since} while it waits for an approval or notes.
// One chat = one project: a video belongs to the Claude chat that registered it (manifest.thread), and that chat has its own listening file.
function listening(thread) {
  const l = obj(readJSON(thread && /^[\w-]+$/.test(thread) ? path.join(HOME, "listening", thread + ".json") : path.join(HOME, "listening.json"), null)); if (!l.pid) return { on: false };
  try { process.kill(+l.pid, 0); return { on: true, since: l.since }; } catch { return { on: false }; }
}
const threadOf = id => { const t = obj(readJSON(path.join(PROJ, String(id).replace(/[^\w-]/g, ""), "manifest.json"), {})).thread; return typeof t === "string" && /^[\w-]+$/.test(t) ? t : ""; };
// how the creator wants an attached file used: exactly that file in the video, only as a reference for the look, or "auto" (Claude reads the note's wording)
const useWords = u => u === "exact" ? "USE EXACTLY THIS FILE in the video" : u === "reference" ? "reference only: match its look, don't place it" : "auto: decide from the note's wording";
const notePresets = n => Array.isArray(n && n.presets) ? n.presets : n && n.preset && n.preset.id ? [n.preset] : [];
function brief(id, viaTools) {
  const man = obj(readJSON(path.join(PROJ, id, "manifest.json"), {})), notes = notesOf(id);
  const open = notes.filter(n => n.status !== "done").sort((a, b) => a.t - b.t);
  const ev = i => arr(man.events).find(e => e && e.id === i);
  let out = `# Review notes: ${man.title || id}\nProject id: ${id}. Notes file: ${path.join(PROJ, id, "notes.json")}\n\n${open.length} open note(s).` +
    (open.length ? (viaTools ? ` Answer each one with the grow-reviewer "reply" tool (id: "${id}", note: <note-id>, text: what you did or what should change; never edit notes.json).` : ` Answer each one by its id (never edit notes.json): register_review.py --id ${id} --reply <note-id> "what you did"`) : "") + `\n\n`;
  open.forEach((n, i) => {
    const ids = (Array.isArray(n.eventIds) && n.eventIds.length ? n.eventIds : n.eventId ? [n.eventId] : []).filter(x => typeof x === "string"), es = ids.map(ev).filter(Boolean), e = es[0];
    out += `${i + 1}. note ${n.id != null && String(n.id).trim() ? n.id : "(no id)"} [${fmt(n.t)}${n.t1 ? "-" + fmt(n.t1) : ""}] (${n.tag || "Other"})${es.length === 1 ? ` on ${e.type} ${e.id}: "${String(e.text || e.label || "").slice(0, 90)}"` : ""}${es.length > 1 ? ` on ${es.length} edits in this stretch: ${es.map(x => `${x.type} ${x.id} "${String(x.text || x.label || "").slice(0, 50)}"`).join("; ")}` : ""}\n   ${String(n.text || "").replace(/\n/g, "\n   ")}\n`;
    for (const np of notePresets(n)) { const pr = presetFind(obj(np).id);
    if (pr) { let hb = false; try { hb = !!fs.readFileSync(pr.breakdownFile, "utf8").trim(); } catch {} out += `   animation preset: ${pr.name}${pr.category ? " [" + catLabel(pr.category) + "]" : ""} -> ${hb ? "breakdown: " + pr.breakdownFile : "NO BREAKDOWN YET (break the preview down, then save it to " + pr.breakdownFile + ")"} | preview: ${path.join(pr.dir, pr.media)}\n`; } }
    for (const a of arr(n.attachments)) { const f = a && attPath(id, a.file); if (f) out += `   attached ${a.kind || "file"} [${useWords(a.use)}]: ${a.name || a.file} -> ${f}\n`; }
  });
  return out;
}
// notes: merged by id, so a save in the app and Claude's replies / done marks never wipe each other (same rule as Edit Studio)
const stamp = n => { const t = Date.parse(n && n.updatedAt || ""); return isNaN(t) ? 0 : t; };
function mergeNotes(disk, incoming, deleted) {
  const del = new Set(arr(deleted).map(String)), byId = new Map(disk.filter(n => n.id != null).map(n => [String(n.id), n])), out = [], seen = new Set();
  for (const r of incoming) {
    if (!r || typeof r !== "object" || Array.isArray(r) || r.id == null) continue;
    const id = String(r.id); if (seen.has(id) || del.has(id)) continue; seen.add(id);
    const d = byId.get(id); if (!d) { out.push(r); continue; }
    // a newer edit wins; the same updatedAt is the same edit sent again (a retry), so it changes nothing (and can't undo Claude's done mark).
    // Neither stamped (an old page): the request's, as before
    const n = { ...d }, fresh = stamp(r) > stamp(d) || (!stamp(r) && !stamp(d));
    if (fresh) { for (const k of ["text", "t", "t1", "tag", "eventId", "eventIds", "version", "status", "drawing", "attachments", "preset", "presets"]) if (k in r) n[k] = r[k]; if (r.updatedAt) n.updatedAt = r.updatedAt; }
    if ("reply" in d) n.reply = d.reply; else delete n.reply;
    if ("repliedAt" in d) n.repliedAt = d.repliedAt; else delete n.repliedAt;
    if (d.repliedAt && Date.parse(d.repliedAt) > stamp(r)) n.status = d.status;   // Claude marked it done after this edit was made
    out.push(n);
  }
  for (const d of disk) if (d.id == null || (!seen.has(String(d.id)) && !del.has(String(d.id)))) out.push(d);
  return out;
}
// Send a file with Range. A bad or unsatisfiable range gets 416 (several ranges or other units: the whole file); a read error ends only that
// response; an aborted request closes the file.
function stream(req, res, f, type) {
  let size; try { const st = fs.statSync(f); if (!st.isFile()) return send(res, 404, { error: "media not available" }); size = st.size; } catch { return send(res, 404, { error: "media not available" }); }
  const r = req.headers.range, m = typeof r === "string" ? /^\s*bytes\s*=\s*(\d*)\s*-\s*(\d*)\s*$/i.exec(r) : null;
  let s = 0, e = size - 1, part = false;
  if (m && (m[1] || m[2])) {
    if (m[1]) { s = +m[1]; e = m[2] ? Math.min(+m[2], size - 1) : Math.min(size - 1, s + 8 * 1024 * 1024 - 1); } else { s = Math.max(0, size - +m[2]); e = size - 1; if (!+m[2]) s = size; }
    if (!size || s >= size || e < s) return send(res, 416, { error: "range not satisfiable" }, "application/json", { "Content-Range": `bytes */${size}`, "Accept-Ranges": "bytes" });
    part = true;
  }
  // no-store: a new render written over the same file is played fresh, never a cached copy of the last one
  const h = { "Content-Length": part ? e - s + 1 : size, "Accept-Ranges": "bytes", "Content-Type": type, "Cache-Control": "no-store", ...(part ? { "Content-Range": `bytes ${s}-${e}/${size}` } : {}) };
  if (req.method === "HEAD" || !size) { res.writeHead(part ? 206 : 200, h); return res.end(); }
  const rs = fs.createReadStream(f, { start: s, end: e }), want = e - s + 1;
  res.on("close", () => rs.destroy());
  rs.once("error", err => { if (!res.headersSent) send(res, err.code === "EACCES" || err.code === "EPERM" ? 403 : 404, { error: "Couldn't read that file (" + (err.code || err.message) + ")" }); else res.destroy(); });
  rs.once("open", () => {
    if (res.headersSent || res.destroyed) return rs.destroy();
    res.writeHead(part ? 206 : 200, h);
    pipeline(rs, res, err => { if (err && err.code !== "ERR_STREAM_PREMATURE_CLOSE") log("stream", f, err.code || err.message); else if (!err && rs.bytesRead < want) res.destroy(); });
  });
}
// only this computer's own page may talk to the app (no other web page, no DNS-rebinding name)
const LOCAL_HOST = /^(localhost|([a-z0-9-]+\.)+localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i;
function guard(req) {
  const h = req.headers.host; if (h && !LOCAL_HOST.test(h)) return "The review app only answers on localhost.";
  const site = req.headers["sec-fetch-site"], mode = req.headers["sec-fetch-mode"];
  if ((site === "cross-site" || site === "same-site") && mode !== "navigate") return "Only the review page itself can do that.";
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const o = req.headers.origin; if (!o) return null;
    try { const u = new URL(o); if (u.protocol === "http:" && LOCAL_HOST.test(u.host) && (+u.port || 80) === PORT) return null; } catch {}
    return "Only the review page itself can do that.";
  }
  return null;
}

async function handle(req, res) {
  const no = guard(req); if (no) return send(res, 403, { error: no });
  // the WHATWG URL API (url.parse is deprecated); the address is always read as a path on this app, never as another host
  let u, p; try { const raw = String(req.url || "/"); u = new URL("http://localhost" + (raw.startsWith("/") ? raw : "/" + raw)); p = decodeURIComponent(u.pathname || "/"); } catch { return send(res, 400, { error: "That address isn't valid." }); }
  if (p.includes("\0")) return send(res, 400, { error: "That address isn't valid." });
  let m;
  if (p === "/api/projects") {
    return send(res, 200, projects().map(id => {
      try {
        const man = obj(readJSON(path.join(PROJ, id, "manifest.json"), {})), notes = notesOf(id);
        const ap = obj(readJSON(path.join(PROJ, id, "approval.json"), { status: "preview" }));
        const updated = Math.max(...["manifest.json", "notes.json", "approval.json"].map(f => { try { return fs.statSync(path.join(PROJ, id, f)).mtimeMs; } catch { return 0; } }));
        return { id, title: man.title || id, duration: man.duration, events: arr(man.events).length, notes: notes.length, open: notes.filter(n => n.status !== "done").length, status: ap.status, batch: man.batch || null, aspect: man.aspect || null, updated };
      } catch (e) { log("left", id, "out of the list:", e.message); return null; }
    }).filter(Boolean));
  }
  if ((m = p.match(/^\/api\/projects\/([\w-]+)$/))) {
    const dir = path.join(PROJ, m[1]); if (!fs.existsSync(dir)) return send(res, 404, { error: "no such project" });
    const man = obj(readJSON(path.join(dir, "manifest.json"), {})); man.media = {};
    for (const k of Object.keys(obj(man.video))) man.media[k] = typeof man.video[k] === "string" && fs.existsSync(man.video[k]);
    return send(res, 200, { manifest: man, notes: await notesSettled(m[1]), approval: obj(readJSON(path.join(dir, "approval.json"), { status: "preview" })) });
  }
  if ((m = p.match(/^\/api\/projects\/([\w-]+)\/notes$/)) && req.method === "PUT") {   // {notes, deleted} (or a bare array = notes): merged by id with notes.json
    if (!fs.existsSync(path.join(PROJ, m[1]))) { req.resume(); return send(res, 404, { error: "no such project" }); }
    // The read-merge-write holds notes.json.lock (register_review.py --reply takes the same lock), so a reply written meanwhile is never lost
    // and a note saved here is never written over. A file that doesn't parse is read again for up to 200 ms; one that still doesn't is never
    // merged into: a fresh one (changed in the last 5 s) answers 503 and the page sends again, an old one is kept as notes.json.unreadable-<time>.
    return readBody(req, (err, b) => {
      if (err) return send(res, err.message === "too big" ? 413 : 400, { error: String(err.message || err) });
      let j; try { j = JSON.parse(b); } catch (e) { return send(res, 400, { error: String(e) }); }
      const incoming = Array.isArray(j) ? j : arr(obj(j).notes), deleted = Array.isArray(j) ? [] : arr(obj(j).deleted), f = path.join(PROJ, m[1], "notes.json");
      (async () => {
        const release = await lockFile(f + ".lock", "notes lock " + m[1]);
        try {
          let disk = notesStrict(f);
          for (let i = 0; disk === null && i < 8; i++) { await sleep(25); disk = notesStrict(f); }
          if (disk === null) {
            let age = 0; try { age = Date.now() - fs.statSync(f).mtimeMs; } catch {}
            if (age < 5000) return send(res, 503, { error: "The notes are being written right now. They'll save in a moment.", retry: true });
            const aside = `${f}.unreadable-${Date.now()}`; fs.renameSync(f, aside); log("notes.json for", m[1], "isn't valid JSON: kept as", path.basename(aside)); disk = [];
          }
          const merged = mergeNotes(disk, incoming, deleted);
          const t = `${f}.${process.pid}.${++tmpN}.tmp`; fs.writeFileSync(t, JSON.stringify(merged, null, 1)); fs.renameSync(t, f); ODD.delete(m[1]); send(res, 200, { ok: true, notes: merged, saved: merged.length });
        } finally { release(); }
      })().catch(e => { log("notes", m[1], e && e.stack || e); send(res, 500, { error: String(e && e.message || e) }); });
    });
  }
  if ((m = p.match(/^\/api\/projects\/([\w-]+)\/approval$/)) && req.method === "PUT") {
    if (!fs.existsSync(path.join(PROJ, m[1]))) { req.resume(); return send(res, 404, { error: "no such project" }); }
    return readBody(req, (err, b) => {
      if (err) return send(res, err.message === "too big" ? 413 : 400, { error: String(err.message || err) });
      try { const a = JSON.parse(b); if (!a || typeof a !== "object" || Array.isArray(a)) throw new Error("expected an object"); a.at = new Date().toISOString(); const f = path.join(PROJ, m[1], "approval.json"); fs.writeFileSync(f, JSON.stringify(a, null, 1));
        // hand it to Claude: review_wait.py (running in the background in Claude's session) wakes on this line
        const man = obj(readJSON(path.join(PROJ, m[1], "manifest.json"), {})), notes = notesOf(m[1]);
        fs.appendFileSync(path.join(HOME, "handoff.jsonl"), jline({ project: m[1], thread: threadOf(m[1]), title: man.title || m[1], action: a.status, applyToBatch: !!a.applyToBatch, openNotes: notes.filter(n => n.status !== "done").length, at: a.at }) + "\n");
        logEvent(m[1], a.status === "approved" ? "The creator approved it: render the final." : a.status === "changes" ? `The creator sent notes to Claude (${notes.filter(n => n.status !== "done").length} open).` : `Status set to ${a.status}.`);
        const th = threadOf(m[1]), ls = listening(th); let wake = null;
        if (!ls.on && th && (a.status === "changes" || a.status === "approved") && settings().autoWake) wake = wakeChat(th, m[1], a.status);
        send(res, 200, { ...a, claude: { ...ls, bound: !!th }, ...(wake ? { wake } : {}) }); }
      catch (e) { send(res, 400, { error: String(e) }); }
    });
  }
  if ((m = p.match(/^\/api\/projects\/([\w-]+)\/attachments$/)) && req.method === "POST") {
    if (!fs.existsSync(path.join(PROJ, m[1], "manifest.json"))) { req.resume(); return send(res, 404, { error: "no such project" }); }
    const name = path.basename(String(u.searchParams.get("name") || "file")).slice(0, 120), ext = path.extname(name).toLowerCase();
    if (+req.headers["content-length"] > MAX_ATT) { req.resume(); return send(res, 413, { error: "That file is over 800 MB." }); }
    const aid = "a" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
    const safe = name.replace(/[^\w.-]+/g, "_").replace(/^[._]+/, "").slice(-80) || "file" + ext, file = `${aid}-${safe}`;
    fs.mkdirSync(attDir(m[1]), { recursive: true });
    const dest = path.join(attDir(m[1]), file), tmp = dest + ".part", ws = fs.createWriteStream(tmp); let n = 0, over = false;
    req.on("data", c => { n += c.length; if (n > MAX_ATT && !over) { over = true; req.unpipe(ws); ws.destroy(); fs.rm(tmp, { force: true }, () => {}); send(res, 413, { error: "That file is over 800 MB." }); req.resume(); } });
    req.pipe(ws);
    ws.on("finish", () => { if (over) return; if (!n) { fs.rm(tmp, { force: true }, () => {}); return send(res, 400, { error: "That file is empty." }); }
      try { fs.renameSync(tmp, dest); } catch (e) { return send(res, 500, { error: String(e.message || e) }); }
      send(res, 200, { id: aid, name, file, size: n, kind: attKind(ext), type: ATT_EXT[ext] }); });
    ws.on("error", e => { if (!over) { log("attachment", m[1], e.message); send(res, 500, { error: "Couldn't save that file (" + (e.code || e.message) + ")" }); } });
    req.on("error", () => { ws.destroy(); fs.rm(tmp, { force: true }, () => {}); });
    return;
  }
  if ((m = p.match(/^\/att\/([\w-]+)\/([\w.-]+)$/))) {
    const f = attPath(m[1], m[2]), ext = path.extname(m[2]).toLowerCase();
    if (!f) return send(res, 404, { error: "not found" });
    // shown as a picture or a font, never run as a page (an SVG can hold script)
    res.setHeader("Content-Security-Policy", "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'; sandbox");
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!ATT_EXT[ext]) res.setHeader("Content-Disposition", "attachment");   // a file of another type is downloaded, never opened as a page
    return stream(req, res, f, ATT_EXT[ext] || "application/octet-stream");
  }
  if (p === "/mcp") {
    if (req.method !== "POST") { req.resume(); return send(res, 405, { error: "POST JSON-RPC to /mcp" }, "application/json", { Allow: "POST" }); }
    return readBody(req, async (err, b) => {
      if (err) return send(res, 413, { jsonrpc: "2.0", id: null, error: { code: -32600, message: "too big" } });
      let msg; try { msg = JSON.parse(b); } catch { return send(res, 400, { jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } }); }
      try { if (Array.isArray(msg)) { const out = (await Promise.all(msg.map(mcpHandle))).filter(Boolean); return out.length ? send(res, 200, out) : (res.writeHead(202), res.end()); }
        const r = await mcpHandle(msg); return r ? send(res, 200, r) : (res.writeHead(202), res.end()); } catch (e) { log("mcp", e && e.stack || e); send(res, 500, { jsonrpc: "2.0", id: null, error: { code: -32603, message: String(e && e.message || e) } }); }
    });
  }
  if ((m = p.match(/^\/api\/projects\/([\w-]+)\/touch$/)) && req.method === "POST") {   // register_review.py tells the app something happened: refresh PROJECT.md, add a history line
    return readBody(req, (err, b) => { let o = {}; try { o = JSON.parse(b || "{}"); } catch {} if (!fs.existsSync(path.join(PROJ, m[1], "manifest.json"))) return send(res, 404, { error: "no such project" });
      if (typeof o.event === "string" && o.event.trim()) logEvent(m[1], o.event); else writeProjectMd(m[1]); send(res, 200, { ok: true }); });
  }
  if ((m = p.match(/^\/api\/projects\/([\w-]+)\/project-md$/))) { writeProjectMd(m[1]); try { return send(res, 200, fs.readFileSync(path.join(PROJ, m[1], "PROJECT.md"), "utf8"), "text/plain; charset=utf-8"); } catch { return send(res, 404, { error: "no such project" }); } }
  if (p === "/api/settings" && req.method === "GET") return send(res, 200, settings());
  if (p === "/api/settings" && req.method === "PUT") return readBody(req, (err, b) => {
    if (err) return send(res, 413, { error: "That's too big." });
    try { const o = JSON.parse(b), cur = settings(), nx = { previewShortEdge: SHORT_EDGES.includes(+o.previewShortEdge) ? +o.previewShortEdge : cur.previewShortEdge, previewMbps: +o.previewMbps >= 1 && +o.previewMbps <= 20 ? Math.round(+o.previewMbps * 10) / 10 : cur.previewMbps, autoWake: typeof o.autoWake === "boolean" ? o.autoWake : cur.autoWake, globalFolder: typeof o.globalFolder === "string" ? (o.globalFolder === "" ? "" : path.isAbsolute(o.globalFolder) && fs.existsSync(o.globalFolder) ? o.globalFolder : cur.globalFolder) : cur.globalFolder, ...(cur.wakeTools ? { wakeTools: cur.wakeTools } : {}) };
      fs.mkdirSync(HOME, { recursive: true }); fs.writeFileSync(path.join(HOME, "settings.json"), JSON.stringify(nx, null, 1)); syncGlobal().catch(() => {}); send(res, 200, nx); } catch (e) { send(res, 400, { error: "That didn't save." }); }
  });
  if (p === "/api/global" && req.method === "GET") { if (u.searchParams.get("sync")) await syncGlobal(); return send(res, 200, { ...globalState, configured: !!globalFolder() }); }
  if (p === "/api/global/sync" && req.method === "POST") { req.resume(); await syncGlobal(); return send(res, 200, { ...globalState, configured: !!globalFolder() }); }
  if ((m = p.match(/^\/api\/presets\/([a-z0-9-]+)\/share$/)) && req.method === "POST") { req.resume(); const r = await shareToTeam(m[1]); return send(res, r.code, r.ok ? r : { error: r.error }); }
  if (p === "/api/presets/categories" && req.method === "GET") return send(res, 200, PRESET_CATS);
  if (p === "/api/presets" && req.method === "GET") return send(res, 200, presetList().map(presetPub));
  if ((m = p.match(/^\/api\/presets\/([a-z0-9-]+)\/media$/))) { const x = presetFind(m[1]); if (!x) return send(res, 404, { error: "not found" }); return stream(req, res, path.join(x.dir, x.media), PRESET_MEDIA[path.extname(x.media)]); }
  if (p === "/api/presets" && req.method === "POST") {   // ?name=<name>&file=<file name>&description=<text>, the GIF / MP4 as the raw body
    const name = String(u.searchParams.get("name") || "").trim().slice(0, 80), ext = path.extname(String(u.searchParams.get("file") || "")).toLowerCase(), desc = String(u.searchParams.get("description") || "").trim().slice(0, 400), cat = catId(u.searchParams.get("category"));
    if (!name) { req.resume(); return send(res, 400, { error: "Give the animation a name." }); }
    if (!PRESET_MEDIA[ext]) { req.resume(); return send(res, 415, { error: "Add a GIF (or an MP4)." }); }
    if (+req.headers["content-length"] > MAX_PRESET) { req.resume(); return send(res, 413, { error: "That file is over 40 MB." }); }
    const base = name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 50) || "animation"; let id = base, i = 2;
    while (presetFind(id) || fs.existsSync(path.join(PRESET_ROOTS()[2].dir, id))) id = base + "-" + i++;
    const dir = path.join(PRESET_ROOTS()[2].dir, id), dest = path.join(dir, "preview" + ext), tmp = dest + ".part";
    fs.mkdirSync(dir, { recursive: true }); const ws = fs.createWriteStream(tmp); let n = 0, over = false;
    const drop = () => fs.rm(dir, { recursive: true, force: true }, () => {});
    req.on("data", c => { n += c.length; if (n > MAX_PRESET && !over) { over = true; req.unpipe(ws); ws.destroy(); drop(); send(res, 413, { error: "That file is over 40 MB." }); req.resume(); } });
    req.pipe(ws);
    ws.on("finish", () => { if (over) return; if (!n) { drop(); return send(res, 400, { error: "That file is empty." }); }
      try { fs.renameSync(tmp, dest); fs.writeFileSync(path.join(dir, "preset.json"), JSON.stringify({ name, description: desc, category: cat, created: new Date().toISOString() }, null, 1)); } catch (e) { drop(); return send(res, 500, { error: String(e.message || e) }); }
      send(res, 200, presetPub(presetFind(id))); });
    ws.on("error", e => { if (!over) { log("preset", e.message); drop(); send(res, 500, { error: "Couldn't save that file (" + (e.code || e.message) + ")" }); } });
    req.on("error", () => { ws.destroy(); drop(); });
    return;
  }
  if ((m = p.match(/^\/api\/presets\/([a-z0-9-]+)$/)) && (req.method === "PUT" || req.method === "DELETE")) {
    const x = presetFind(m[1]); if (!x) { req.resume(); return send(res, 404, { error: "not found" }); }
    if (x.builtin) { req.resume(); return send(res, 403, { error: x.source === "team" ? "That is a team animation: it is read-only here. Only the owner of the team folder changes it." : "That one ships with Edit Review: add your own copy instead." }); }
    if (req.method === "DELETE") { req.resume(); fs.rmSync(x.dir, { recursive: true, force: true }); return send(res, 200, { ok: true }); }
    return readBody(req, (err, b) => {
      if (err) return send(res, 413, { error: "That's too big." });
      try { const o = JSON.parse(b), meta = obj(readJSON(path.join(x.dir, "preset.json"), {}));
        if (typeof o.name === "string" && o.name.trim()) meta.name = o.name.trim().slice(0, 80); if (typeof o.description === "string") meta.description = o.description.trim().slice(0, 400);
        if (typeof o.category === "string") meta.category = catId(o.category);
        fs.writeFileSync(path.join(x.dir, "preset.json"), JSON.stringify(meta, null, 1));
        if (typeof o.breakdown === "string") fs.writeFileSync(x.breakdownFile, o.breakdown.slice(0, 200000));
        send(res, 200, presetPub(presetFind(m[1]))); } catch (e) { send(res, 400, { error: "That didn't save: " + (e.message || e) }); }
    });
  }
  if ((m = p.match(/^\/api\/projects\/([\w-]+)\/brief$/))) return send(res, 200, brief(m[1]), "text/plain; charset=utf-8");
  if (p === "/api/wake" && req.method === "GET") { if (u.searchParams.get("fresh")) signedInAt = 0; }
  if (p === "/api/wake" && req.method === "GET") return send(res, 200, { thread: String(u.searchParams.get("project") || "") ? threadOf(u.searchParams.get("project")) : "", waking: [...WAKE.keys()], claudeFound: !!claudeBin(), signedIn: (() => { const b = claudeBin(); return b ? claudeSignedIn(b) : false; })() });
  if (p === "/api/status") { const pr = String(u.searchParams.get("project") || ""), th = pr ? threadOf(pr) : ""; const lw = th && LASTWAKE.get(th); return send(res, 200, { claude: { ...listening(th), bound: !!th }, ...(lw && !lw.ok && Date.now() - lw.at < 15 * 60 * 1000 ? { wakeFailed: lw.why } : {}), accent: accent() }); }
  if (p === "/api/brand") return send(res, 200, { accent: accent() });
  if ((m = p.match(/^\/media\/([\w-]+)\/(\w+)$/))) {
    const man = obj(readJSON(path.join(PROJ, m[1], "manifest.json"), {})), f = obj(man.video)[m[2]];
    if (typeof f !== "string" || !f || !fs.existsSync(f)) return send(res, 404, { error: "media not available" });
    return stream(req, res, f, "video/mp4");
  }
  if (p === "/" || p === "/v2") { res.writeHead(302, { Location: "/v2/" + (u.search || "") }); return res.end(); }   // v2 is the review screen
  const file = path.join(PUB, p.endsWith("/") ? p + "index.html" : p);
  if (file.startsWith(PUB + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile()) return send(res, 200, fs.readFileSync(file), MIME[path.extname(file)] || "application/octet-stream");
  send(res, 404, { error: "not found" });
}

const server = http.createServer((req, res) => {
  handle(req, res).catch(e => { log(req.method, req.url, e && e.stack || e); send(res, 500, { error: String(e && e.message || e) }); });
});
server.on("error", e => { log("server:", e.message); process.exit(1); });   // e.g. the port is taken: stop, don't linger
server.listen(PORT, "127.0.0.1", () => { console.log(`Review app: http://localhost:${PORT}  (projects in ${PROJ})`); syncGlobal().catch(e => log("team sync", e.message)); setInterval(() => syncGlobal().catch(() => {}), 5 * 60 * 1000).unref(); });
