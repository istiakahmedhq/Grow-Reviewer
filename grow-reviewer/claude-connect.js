// Connects Grow Reviewer to Claude Code as an MCP server named "grow-reviewer" (user scope: every chat, every folder), using Claude Code's own
// `claude mcp add`. Claude Code then starts scripts/mcp-bridge.js, which talks to this app (and opens it if it isn't running).
const fs = require("fs"), path = require("path"), os = require("os"), { execFile } = require("child_process");
const NAME = "grow-reviewer";
function findClaude() {
  const home = os.homedir(), c = [process.env.CLAUDE_BIN, path.join(home, ".local/bin/claude"), "/opt/homebrew/bin/claude", "/usr/local/bin/claude", path.join(home, ".claude/local/claude"), path.join(home, ".npm-global/bin/claude")].filter(Boolean);
  try { const base = path.join(home, "Library/Application Support/Claude/claude-code"); for (const v of fs.readdirSync(base).sort().reverse()) { const d = path.join(base, v); for (const w of fs.readdirSync(d)) c.push(path.join(d, w, "claude.app/Contents/MacOS/claude")); } } catch {}
  return c.find(f => { try { fs.accessSync(f, fs.constants.X_OK); return fs.statSync(f).isFile(); } catch { return false; } }) || null;
}
const run = (bin, args) => new Promise((res, rej) => execFile(bin, args, { encoding: "utf8", timeout: 25000, env: { ...process.env, PATH: ["/opt/homebrew/bin", "/usr/local/bin", process.env.PATH || "/usr/bin:/bin"].join(":") } }, (e, out, err) => e ? rej(Object.assign(e, { stderr: err })) : res(out)));
// is it registered, and does it point at THIS app's runtime and bridge? (an app that moved or a bridge that changed gets registered again)
async function status(bin, exec, bridge) {
  let out; try { out = await run(bin, ["mcp", "get", NAME]); } catch { return { registered: false, current: false }; }
  return { registered: true, current: out.includes(exec) && out.includes(bridge) };
}
async function connect(bin, exec, bridge) {
  try { await run(bin, ["mcp", "remove", NAME, "--scope", "user"]); } catch {}
  await run(bin, ["mcp", "add", "--scope", "user", NAME, "-e", "ELECTRON_RUN_AS_NODE=1", "--", exec, bridge]);
  return status(bin, exec, bridge);
}
async function disconnect(bin) { try { await run(bin, ["mcp", "remove", NAME, "--scope", "user"]); return true; } catch { return false; } }
module.exports = { findClaude, status, connect, disconnect, NAME };
