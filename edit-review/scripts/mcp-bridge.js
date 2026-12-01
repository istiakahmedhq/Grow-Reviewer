#!/usr/bin/env node
// Grow Reviewer MCP bridge. Claude Code starts this (stdio); it passes every message to the Grow Reviewer app (http://127.0.0.1:4190/mcp) and
// returns the answer. If the app isn't running it opens it first, so the connection always works with nothing for the creator to start.
const http = require("http"), { spawnSync, spawn } = require("child_process"), fs = require("fs"), path = require("path"), os = require("os");
const PORT = +process.env.PORT || 4190;
const post = body => new Promise((res, rej) => {
  const r = http.request({ host: "127.0.0.1", port: PORT, path: "/mcp", method: "POST", headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body) }, timeout: 130000 }, x => {
    let s = ""; x.setEncoding("utf8"); x.on("data", c => s += c); x.on("end", () => res({ status: x.statusCode, body: s }));
  }); r.on("error", rej); r.on("timeout", () => r.destroy(new Error("timeout"))); r.end(body);
});
let launching = null;
function launchApp() {
  if (launching) return launching;
  launching = (async () => {
    const apps = ["/Applications/Grow Reviewer.app", path.join(os.homedir(), "Applications", "Grow Reviewer.app")];
    const app = apps.find(p => fs.existsSync(p));
    // This bridge runs on the app's own runtime with ELECTRON_RUN_AS_NODE=1. If that leaks into the app we open, it starts as a bare Node and quits at once.
    const env = { ...process.env }; delete env.ELECTRON_RUN_AS_NODE;
    if (app && process.platform === "darwin") spawnSync("open", ["-g", app], { env });
    else { const sh = path.join(__dirname, "start_review.sh"); if (fs.existsSync(sh)) spawn("bash", [sh, "--no-open"], { detached: true, stdio: "ignore", env }).unref(); }
    for (let i = 0; i < 60; i++) { await new Promise(r => setTimeout(r, 500)); try { const r = await post(JSON.stringify({ jsonrpc: "2.0", id: 0, method: "ping" })); if (r.status === 200) return true; } catch {} }
    return false;
  })();
  return launching.finally(() => { launching = null; });
}
let inflight = 0, ended = false; const maybeExit = () => { if (ended && inflight === 0) setTimeout(() => process.exit(0), 100); };
async function forward(line) { inflight++; try { await forward1(line); } finally { inflight--; maybeExit(); } }
async function forward1(line) {
  let msg; try { msg = JSON.parse(line); } catch { return; }
  const answer = (id, error) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", id: id ?? null, error }) + "\n");
  for (let attempt = 0; attempt < 2; attempt++) {
    try { const r = await post(line); if (r.body && r.status !== 202) process.stdout.write(r.body.replace(/\n/g, " ") + "\n"); return; }
    catch (e) { if (attempt === 0 && await launchApp()) continue; if (msg && msg.id !== undefined) answer(msg.id, { code: -32000, message: "Grow Reviewer isn't running and couldn't be opened. Open the Grow Reviewer app, then try again." }); return; }
  }
}
let buf = ""; process.stdin.setEncoding("utf8");
process.stdin.on("data", c => { buf += c; let i; while ((i = buf.indexOf("\n")) >= 0) { const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1); if (l) forward(l); } });
process.stdin.on("end", () => { ended = true; maybeExit(); });
