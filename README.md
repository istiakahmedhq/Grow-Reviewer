# Grow Reviewer

A Mac app for reviewing video edits made with Claude. You watch a 720p preview, leave timestamped notes (text, pen drawings, attached files, animations from your own library), and press **Send notes to Claude** or **Approve & render final**. Claude applies the notes and sends the next version back. Everything stays on your computer: no account, no upload.

## Install

1. Download **Grow-Reviewer-<version>.dmg** from the [latest release](../../releases/latest) (one file, works on Apple Silicon and Intel Macs).
2. Open it and drag **Grow Reviewer** into **Applications**.
3. The first time, macOS says it can't verify the app (it isn't signed with an Apple Developer ID): right-click the app, choose **Open**, then **Open** again. Later updates install themselves without this.
4. Follow the short setup: choose the folder where your projects are saved (required), and connect Claude Code.

Claude's editing tools are separate: `ffmpeg` and `python3` (`brew install ffmpeg python3`).

## What you get

- **Review screen:** timeline, timestamped notes, pen drawings, transcript, compare two versions side by side, drag-to-resize panels.
- **One folder per video:** `<your folder>/projects/<video-id>/` holds every version, the original, attachments, drawings, `PROJECT.md` and `project-log.md`. Move or reconnect folders any time (Settings).
- **Animation library:** GIF/MP4 references in four categories, each with a code breakdown Claude copies exactly. Press **+** on an animation to put it on a note at the timeline cursor.
- **Team animations:** in Settings, choose a shared folder (for example on your NAS). Everyone who chooses it sees the same animations, marked **Team**. The app only reads that folder; **Share with team** adds one of your own animations to it. Your own animations stay personal.
- **Attach anything:** drop B-roll, pictures, fonts, audio or PDFs on a note, and mark each as "use exactly" or "reference".
- **Claude Code connection:** the app registers itself as the `grow-reviewer` MCP server (tools: `projects`, `project`, `notes`, `reply`, `log`, `preview_settings`, `animations`, `register`). Each Claude chat owns its own videos, so notes never land in the wrong chat. Optional auto-wake reopens a chat when you press Send.
- **Updates:** the app checks this repo's releases and installs a newer version in one click.

## Versions

`1.0.1 → 1.0.2 → 1.0.3 → 1.0.4 → 1.1.0 → … → 1.4.4 → 2.0.0` (patch counts 1–4, then the minor goes up; minor counts 0–4, then the major goes up).

## Build from source

```bash
cd grow-reviewer
npm install
node node_modules/electron/install.js   # if Electron's download was skipped
npm start                               # run from source
npm run bump                            # next version number
npm run dist                            # dist/Grow-Reviewer-<version>.dmg (universal)
```

See [`grow-reviewer/RELEASING.md`](grow-reviewer/RELEASING.md) for publishing a release.

## Layout

| Folder | What it is |
|---|---|
| `grow-reviewer/` | the Mac app (Electron): window, setup, updater, Claude Code connection |
| `edit-review/` | the review server and web screen, the Claude skill, and the scripts Claude runs (the source of truth, bundled into the app) |
| `install.sh`, `uninstall.sh` | the older terminal installer, for people who don't use the app |
| `sample/` | a small demo review |
