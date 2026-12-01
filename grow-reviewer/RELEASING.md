# Grow Reviewer: building and releasing

Grow Reviewer is the Edit Review app packaged as a Mac app (Electron). It carries the review server **and** the `edit-review` Claude skill inside
it. On every launch it makes sure `~/.claude/skills/edit-review` matches the app's version (the old copy is backed up to `~/.claude/skill-backups/`),
and it checks GitHub for a newer release. Reviews (`~/edit-review/projects`) and animation presets people added (`~/edit-review/presets`) are never touched.

The source of truth for the app and skill is `../edit-review/`. Change things there, then release.

## One-time setup
1. The releases live in the GitHub repo `istiakahmedhq/Grow-Reviewer` (**public**, so the app can read releases without a token).
2. Its name is set in `package.json`: `"growReviewer": { "githubRepo": "istiakahmedhq/Grow-Reviewer" }`.
3. `npm install` in this folder (then `node node_modules/electron/install.js` if Electron's download was skipped).

## Every release
```bash
cd grow-reviewer
npm run bump          # 1.0.1 -> 1.0.2 -> 1.0.3 -> 1.0.4 -> 1.1.0 ... 1.4.4 -> 2.0.0 (patch 1-4, minor 0-4, then the major)
npm run dist          # ONE file: dist/Grow-Reviewer-<version>.dmg (universal: Apple Silicon and Intel)
gh release create v1.0.2 dist/Grow-Reviewer-1.0.2.dmg --title "Grow Reviewer 1.0.2" --notes "What's new: ..."
```
Editors then see "Grow Reviewer 1.0.2 is available" (checked 6 seconds after launch and every 6 hours, or Grow Reviewer menu > Check for Updates).
**Install update** downloads the right `.dmg` for their Mac, quits, replaces the app, and reopens it. The release notes text is shown in that dialog.

## First install (each editor, once)
Open the `.dmg`, drag **Grow Reviewer** into **Applications**. The app is not signed with an Apple Developer ID, so the first time macOS says it
can't verify it: right-click the app > **Open** > **Open** (or System Settings > Privacy & Security > **Open Anyway**). Updates installed by the app itself
don't ask again. To remove the first-time prompt for good, sign and notarize with an Apple Developer ID (a paid account), then the updater can stay as it is.

Claude's editing tools are separate from the app: `ffmpeg` and `python3` (the app mentions it once if they're missing).

## Notes
- `npm start` runs the app from source (it stops any old Edit Review server on port 4190 and replaces it).
- Test an update without publishing: set `GROW_REVIEWER_FEED=file:///path/feed.json` (GitHub's "latest release" JSON shape) and `GROW_REVIEWER_YES=1`.
- Windows later: the app code is cross-platform (`npm run dist -- --win` on a Windows machine or CI); the skill's scripts still assume macOS (VideoToolbox, `open`), and the installer part of the updater is Mac-only.

## Workspace and Claude Code connection (what the app does on a new Mac)
- **First launch:** a setup screen (not a dialog) where choosing the projects folder is REQUIRED (this Mac or an external SSD); the app doesn't open without it.
  It is remembered in `~/.grow-reviewer/workspace.json`, which the server, the scripts and Claude's tools all read. It also offers to connect Claude Code and to
  show earlier projects found in `~/edit-review`. Change it later: Grow Reviewer menu > Settings (Cmd+,). Earlier or moved projects are CONNECTED (links that
  stay where they are), so nothing is lost; "Connect a Folder of Projects" re-points moved ones. If the folder is on a drive that isn't plugged in, the setup
  screen says so (Try Again / choose another) instead of starting empty.
- **Each video = one folder** in `<workspace>/projects/<id>/`: `versions/`, `original/`, `attachments/`, `drawings/`, notes, `PROJECT.md` (what it is, every
  version, every round of notes, what Claude did) and `project-log.md`. It is self-contained: copy it to another disk and choose that folder again.
- **Claude app (chat):** for people whose Claude can't touch their computer (e.g. a Team plan with computer access off). `claude-desktop-connect.js` adds a local
  connector `grow-reviewer` to Claude's own `~/Library/Application Support/Claude/claude_desktop_config.json` (everything else in that file is kept; a copy is saved once as
  `.grow-reviewer-backup`). It runs the same `mcp-bridge.js`, so Claude gets ONLY Grow Reviewer's tools: no files, no terminal. Offered (ticked) in first-run setup, buttons in Settings;
  re-pointed automatically if the app moves or updates. Claude must be restarted (Cmd+Q) once after connecting. A chat can read and answer notes; applying them to the video
  still needs a Claude that can run ffmpeg (Claude Code / Cowork).
- **Claude Code:** the app asks once ("Connect Grow Reviewer to Claude Code?") and runs `claude mcp add --scope user grow-reviewer ...`. Claude Code then
  starts `~/.claude/skills/edit-review/scripts/mcp-bridge.js` (run by the app's own runtime, no Node needed), which opens the app if it isn't running.
  Tools: projects, project, notes, reply, log, preview_settings, register. Remove with `claude mcp remove grow-reviewer`.

## Team animations (shared library)
Settings > Team animations: a folder anyone can point at (a NAS folder, or any folder). The app only READS it (copying what it finds into `<workspace>/presets-global`, so
animations still work when the NAS is off, and Claude can always read their code) and re-checks it every 5 minutes and whenever the Animations tab opens. It finds
animations in category sub-folders (`<category>/<id>/preset.json + preview.gif|mp4 [+ breakdown.md]`) or flat. **Share with team** copies one personal animation into
`<team folder>/<category>/<id>/` (never overwrites, refuses when the folder is read-only). Who can add is decided by the folder's own permissions on the NAS.

## How editors get updates
Grow Reviewer checks the newest GitHub release 6 seconds after opening and every 6 hours. When it is newer, the .dmg is downloaded in the background
(into the app's own `updates` folder, checked against GitHub's size and sha256, reused and never downloaded twice). Then a popup offers **Update now** or **Later**
("Later" asks again at the next launch). Update now quits, copies the new app over the old one and reopens it. The menu has **Grow Reviewer > Check for Updates...**
and Settings has a **Check for updates** button. Releases must keep exactly one `.dmg` asset (`Grow-Reviewer-<version>.dmg`).
