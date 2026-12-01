// Connects Grow Reviewer to the Claude desktop app (the normal Claude chat) as a LOCAL connector named "grow-reviewer".
// It gives Claude only Grow Reviewer's own tools (projects, notes, reply, log...): no file access, no terminal, no "computer use" - so it works
// for team members whose Claude can't touch their computer. Claude starts scripts/mcp-bridge.js, which talks to this app (and opens it if needed).
// Written into Claude's own config file; everything else in that file is kept, and a copy is saved once before the first change.
const fs = require("fs"), path = require("path"), os = require("os");
const NAME = "grow-reviewer";
const dir = () => path.join(os.homedir(), "Library", "Application Support", "Claude");
const file = () => path.join(dir(), "claude_desktop_config.json");
const found = () => process.platform === "darwin" && (fs.existsSync(dir()) || fs.existsSync("/Applications/Claude.app") || fs.existsSync(path.join(os.homedir(), "Applications", "Claude.app")));
function read() {
  let txt; try { txt = fs.readFileSync(file(), "utf8"); } catch (e) { if (e.code === "ENOENT") return {}; throw e; }
  if (!txt.trim()) return {};
  let j; try { j = JSON.parse(txt); } catch { throw new Error("Claude's settings file isn't readable, so it was left alone."); }
  if (!j || typeof j !== "object" || Array.isArray(j)) throw new Error("Claude's settings file has an unexpected shape, so it was left alone.");
  return j;
}
function write(j) {
  fs.mkdirSync(dir(), { recursive: true });
  const bak = file() + ".grow-reviewer-backup"; if (fs.existsSync(file()) && !fs.existsSync(bak)) fs.copyFileSync(file(), bak);
  const tmp = file() + ".tmp-" + process.pid; fs.writeFileSync(tmp, JSON.stringify(j, null, 2) + "\n"); fs.renameSync(tmp, file());
}
function status(exec, bridge) {
  if (!found()) return { found: false, registered: false, current: false };
  let s; try { s = (read().mcpServers || {})[NAME]; } catch { return { found: true, registered: false, current: false, unreadable: true }; }
  return { found: true, registered: !!s, current: !!s && s.command === exec && Array.isArray(s.args) && s.args[0] === bridge };
}
function connect(exec, bridge) {
  const j = read(); if (!j.mcpServers || typeof j.mcpServers !== "object" || Array.isArray(j.mcpServers)) j.mcpServers = {};
  j.mcpServers[NAME] = { command: exec, args: [bridge], env: { ELECTRON_RUN_AS_NODE: "1" } }; write(j); return status(exec, bridge);
}
function disconnect() { const j = read(); if (j.mcpServers && j.mcpServers[NAME]) { delete j.mcpServers[NAME]; if (!Object.keys(j.mcpServers).length) delete j.mcpServers; write(j); } return true; }
module.exports = { found, status, connect, disconnect, NAME };
