# SOP: Installing and using Edit Review on an editor's Mac

**What it is:** Edit Review is a small app that runs on your own Mac at `http://localhost:4190`. When Claude finishes an
edit, it puts a 720p preview there. You watch it, pin notes to exact moments (or draw on the frame), and press one button to
send the notes back to Claude, or to approve the final render. Nothing is uploaded and no account is needed.

**Time:** about 5 minutes. **Needs:** macOS, Claude Code (desktop app or terminal), internet for the first install.

---

## Part A: Install (once per Mac)

### Option 1: Through Claude (recommended)
1. Copy the whole **`Edit Review Installer`** folder to the editor's Mac, anywhere (Desktop, Documents, an external drive).
2. Open **Claude Code** and **attach/link this folder**: in the desktop app, choose the folder as the session's folder, or add it
   to the session. In a terminal, `cd` into the folder and run `claude`.
3. Type: **`Install Edit Review from this folder`**
4. Claude reads `CLAUDE.md`, runs the installer, and opens the demo review in its browser pane.
   - If it says Node.js or ffmpeg is missing, answer **yes** when Claude asks to install them.
     This needs Homebrew; if Homebrew isn't installed, get it from https://brew.sh first.
5. **Start a new Claude Code session**, or restart the app. The review skill only loads in new sessions.

### Option 2: By hand in Terminal
```bash
cd "/path/to/Edit Review Installer"
```
```bash
bash install.sh
```
Answer `y` if it offers to install Node.js or ffmpeg. It should end with **"Done. Edit Review is installed."**

### Check it worked
- Open **http://localhost:4190/v2/**. You should see **"Edit Review demo (safe to delete)"** with a colour-bar test clip.
- Or run `bash install.sh --check`. Every line should show ✓.

---

## Part B: Daily use

1. **Ask Claude for an edit** as usual (for example "edit this video in the Devin Jatho style").
   Claude renders a **preview** first, not the final.
2. Claude opens the review in its **browser pane**. To open it yourself, ask *"open the review app"* or go to
   `http://localhost:4190/v2/`.
3. **Review:**
   - Play the video. **Edit / Original** flips between the edit and the untouched footage.
   - The **timeline** under the player shows every caption, cut, graphic and sound effect. Click one to jump to it.
   - To leave a note: pause, type in **Notes** ("What should change here?"), press **Enter**. The note is pinned to that
     time. Pick a tag (Wording, Timing, Colour, Remove…) if it helps.
   - To point at something: press **Draw** (or **D**) and circle it on the frame.
4. **Send it back:**
   - **Send notes to Claude**: Claude is notified instantly ("Claude is listening" shows at the top), applies every note,
     renders a new preview, and replies under each note in the app.
   - **Approve & render final**: Claude renders the full-quality final and tells you where it saved it.
5. Repeat step 3 until you approve. Old notes stay attached across new previews.

**Tips**
- Be specific: "too much zoom here, keep normal framing" works better than "fix this".
- One note per problem, placed exactly where it happens.
- If the page ever shows an older video, reload it. Each new preview has its own revision number in the address (`?r=5`).

---

## Part C: Troubleshooting

| Problem | Fix |
|---|---|
| "Node.js isn't installed" | `brew install node` (needs version 22+), then `bash install.sh` again |
| "ffprobe isn't installed" | `brew install ffmpeg` |
| "Port 4190 is already used by another app" | Quit that app, or ask Claude to start the app on another port: `PORT=4191` |
| Page doesn't load | Ask Claude "start the review app", or run `bash ~/.claude/skills/edit-review/scripts/start_review.sh` |
| Claude doesn't use the review step | Start a **new** Claude Code session (skills load at session start) |
| Pen drawings don't show for Claude | Run `bash install.sh` again. It sets up the drawing helper (`~/video-tools/.venv`) |
| Anything else | Look at `~/edit-review/server.log`, or ask Claude to read it |

## Part D: Update or remove
- **Update:** copy the newer `Edit Review Installer` folder over and run `bash install.sh` again. The old copy is backed up
  to `~/.claude/skill-backups/` and all reviews are kept.
- **Uninstall:** `bash uninstall.sh` stops the app and removes the skill but keeps your reviews.
  `bash uninstall.sh --all` also deletes all reviews and asks first.

## What's in this folder
| Item | Purpose |
|---|---|
| `install.sh` | Installer: checks, installs, self-tests |
| `uninstall.sh` | Removes the app and skill (keeps reviews unless `--all`) |
| `CLAUDE.md` | Instructions Claude follows when this folder is linked |
| `SOP.md` | This document |
| `edit-review/` | The app and Claude skill (copied to `~/.claude/skills/edit-review`) |
| `sample/` | A 6-second test clip used by the self-test |

Where things live after install: skill in `~/.claude/skills/edit-review`, reviews in `~/edit-review/projects`, app log at
`~/edit-review/server.log`, drawing helper in `~/video-tools/.venv`.
