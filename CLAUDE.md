# Edit Review installer: instructions for Claude

This folder installs **Edit Review**, a local web app (http://localhost:4190) where an editor reviews a 720p preview of a video
edit, leaves timestamped notes or pen drawings, and presses **Send notes to Claude** or **Approve & render final**. It comes
with the `edit-review` Claude skill, which Claude follows for every edit made from the chat.

## When the user asks to install (e.g. "install this", "set up the review app", "install Edit Review")

1. Run `bash install.sh` from this folder. It:
   - checks Python 3, Node.js 22+, ffmpeg/ffprobe, and offers to install any that are missing with Homebrew;
   - copies `edit-review/` to `~/.claude/skills/edit-review`, backing up an existing copy to `~/.claude/skill-backups/`;
   - makes `~/video-tools/.venv` with Pillow (used by `note_drawings.py`);
   - starts the app and registers a demo review called `edit-review-demo`.
   It asks y/N before installing tools. Pass `--yes` only if the user said to install everything without asking.
   Interactive prompts don't work through Claude's shell. If a tool is missing, tell the user which one and ask before
   re-running with `--yes`. Never install Homebrew yourself: point the user to https://brew.sh.
2. If it ends with "Done. Edit Review is installed.", open the demo address it printed in the built-in browser pane
   (or tell the user to open http://localhost:4190/v2/).
3. Tell the user it's installed, and that the `edit-review` skill loads in **new** Claude Code sessions. They should start a
   new session (or restart Claude Code) before using it.
4. If anything fails, read `~/edit-review/server.log`, explain the problem in plain words, and don't retry blindly.

## Other requests
- "check the install" → `bash install.sh --check` (changes nothing).
- "update it" → run `bash install.sh` again (it backs up the old copy and keeps all reviews).
- "uninstall" → `bash uninstall.sh` (keeps reviews). `--all` also deletes `~/edit-review`: ask the user first.
- "remove the demo" → delete `~/edit-review/projects/edit-review-demo` (only that folder), after confirming.

## Rules
- Don't edit files in `edit-review/`: it's the shipped copy. Changes belong in the installed skill.
- The app is local only. It uploads nothing and needs no account or API key.

## Grow Reviewer (the Mac app)
`grow-reviewer/` packages the review app and the `edit-review` skill as a normal Mac app ("Grow Reviewer", versions 1.0.1 -> 1.0.4 -> 1.1.0 ... 1.4.4 -> 2.0.0).
`edit-review/` stays the source of truth: change it, then build and release from `grow-reviewer/` (see `grow-reviewer/RELEASING.md`:
`npm run bump`, `npm run dist:all`, `gh release create`). The app installs its bundled skill into `~/.claude/skills/edit-review` on launch,
and `register_review.py` opens the installed Grow Reviewer app when nothing answers on port 4190. `install.sh` still works for people without the app.
Grow Reviewer also keeps every project in a workspace folder the creator chooses (`~/.grow-reviewer/workspace.json`), one self-contained folder per video
with `PROJECT.md` and `project-log.md`, and registers itself with Claude Code as the `grow-reviewer` MCP server (tools: projects, project, notes, reply, log,
preview_settings, register; the stdio side is `edit-review/scripts/mcp-bridge.js`, the endpoint is `POST /mcp` in `edit-review/app/server.js`).
