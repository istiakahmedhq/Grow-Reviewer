---
name: edit-review
description: Edit Review (Grow Reviewer) - the preview-first review step for EVERY video edit made from the chat (single videos or whole batches). USE IT AUTOMATICALLY whenever the creator asks Claude to edit, cut, caption, color, reframe, add b-roll or music to, or render any video, even when the prompt never mentions review, preview, 720p or quality, because the app decides all of that. Never render the full-quality final first. Read the preview settings with review_spec.py, render the preview, put it in the Grow Reviewer app (http://localhost:4190, runs only on this computer), tell the creator to review it, wait for notes or approval, apply the notes, and only then render the final. Also load it for "apply my review notes", "approve", "approved", "preview", "show me before you render", "review my batch". (Edits made inside Edit Studio use the Studio's own Preview stage instead.)
---

# Edit Review: the review step for chat edits

There are two ways to edit with this pack:

| | **From the chat** (this skill) | **In Edit Studio** (`edit-studio`) |
|---|---|---|
| How | Type what you want in Claude Code: "edit these 5 videos with the business reel style" | Drop videos in the Studio app and steer each stage |
| Best for | **Batches**, and trusting the defaults | One video at a time, full control before rendering |
| Review | **Edit Review** app (here) | The Studio's Preview stage |

Every chat edit goes through the review below. The preview stays on the creator's computer next to the project; the app runs
locally (port 4190) and keeps reviews in `~/edit-review/projects/<id>/`. Nothing is uploaded.
`R=~/.claude/skills/edit-review/scripts` below.

## Grow Reviewer tools (MCP): use them when you have them

When the `grow-reviewer` MCP is connected you have these tools (named `mcp__grow-reviewer__<tool>`): `projects`, `project`, `notes`, `reply`, `log`,
`preview_settings`, `register`, `final`, `animations`. They do the same as the scripts below and are the smooth way to work; the scripts always work too.
- **Any video request, first:** call `projects`. If the video already exists, call `project` to catch up (its PROJECT.md: every version, every round of
  notes, what was done, decisions) and continue that project: register new versions with the SAME id (add `adopt` only if the creator wants this chat
  to take over a video made in another chat). New video: pick a NEW id.
- **Putting a preview up:** `register` with absolute paths and `chat_id` = the output of `echo $CLAUDE_CODE_SESSION_ID`; then start
  `review_wait.py` in the background (below). Read the preview quality with `preview_settings`; never ask the creator.
- **Team animations:** the creator can point the app at a shared team folder; its animations show in `animations` marked "team" (Claude reads their local copy and
  breakdown like any other). Never write into the team folder yourself: sharing is the creator's button.
- **Animations (several per note):** a note can carry SEVERAL animation presets, put there with the + in the Animations tab at the spot the timeline cursor was;
  apply each one at the note's time/section (if the note's words say which goes where, follow them). The creator's library is sorted into four categories (motion graphics, text & typography, B-roll and how it appears, on-screen animation).
  When they ask for a kind of animation, or a note names a preset, call `animations` (optionally with a category), read the breakdown and recreate that motion exactly.
- **After the creator sends notes:** `notes` (or `project`), apply them, then `reply` on EVERY note you handled.
- **`log`** one line whenever you make a decision a future chat should know (a style choice, why something was cut, brand colours).
- Every project lives in its own folder in the workspace the creator chose (shown by `projects`; versions, original, attachments, drawings, PROJECT.md,
  project-log.md). Never keep a project's files anywhere else.

## One chat = one project

Every Claude chat is its own project. `register_review.py` ties each video to THIS chat automatically (it reads `CLAUDE_CODE_SESSION_ID`),
and `review_wait.py` listens only for this chat's videos, so notes and approvals never land in the wrong chat and an old project never leaks into a
new chat.
- Use a NEW `--id` for each project in this chat. If register refuses ("belongs to another Claude chat"), pick a different id. Only add `--adopt`
  when the creator says this chat should take over a video that was made in another chat.
- Right after registering, start `review_wait.py` in the background, as below. The app shows "Claude is listening in this video's chat" while it runs.
- If the creator says the app showed "Claude isn't listening" or tells you to "apply my review notes": the notes are already saved. Run
  `python3 $R/register_review.py --id <id> --status` for that video, apply them, and start `review_wait.py` again.
- Never touch another chat's videos, and never mix their notes into this edit.

## The flow

1. **Build the edit exactly as the style skill says, but render a PREVIEW, not the final.**
   - Preview: **do not guess the quality: the app sets it.** Run `python3 $R/review_spec.py` first (JSON: `shortEdge`, `videoMbps`, `sizes`, `ffmpegPreviewArgs`, `scaleFilter`; default 720p, 3 Mbps, H.264, AAC 128k). The creator never has to mention preview quality in a prompt, and you must not ask. Use the spec's sizes (short edge = `shortEdge`), same frame rate as the edit.
   - Build previews (and every re-render after notes) from a working copy of the source at the spec's size (720p by default):
     `ffmpeg -i SRC -vf scale=1280:-2 -c:v h264_videotoolbox -b:v 8M -g 30 -c:a pcm_s16le src_720.mov` (use `libx264` if the
     Mac encoder is missing). Only the final is rendered from the full-resolution source.
   - HyperFrames: `npx hyperframes render --quality draft`, then scale it to the spec's size with ffmpeg (`--resolution` only takes its
     presets, landscape / portrait / square and their 4k versions, and only supersamples: it never renders below the
     composition's size). Remotion: `--scale 0.5`. ffmpeg composites: scale
     overlays and positions to preview size.
2. **Write `events.json` while you build**: one record per thing you ADD, `{id, type, t0, t1, text}` in seconds: captions,
   headlines, graphics, animations, panels, zooms, images, b-roll, screenshots, logos, sfx, music, and every cut. Keep ids stable
   across re-renders so notes stay attached. The more complete it is, the more useful the review.
3. **Put it up for review:**
   ```
   python3 $R/register_review.py --id <short-id> --title "<title>" --preview <preview.mp4> --events events.json \
       --words words.json [--original original_720.mp4] [--batch <batch-name>]
   ```
   `--words` = the word-timed transcript (turns on the Transcript tab). `--original` = the untouched footage at the same preview size, so they can
   flip between Edited and Original. It ends by printing the review's address,
   `registered <id>: ... -> http://localhost:4190/v2/?r=<n>#<id>` (`?r=` is this preview's revision: a new number each time,
   so opening it loads the page afresh with the new preview). Re-registering the same id keeps their notes. It starts the
   app if it isn't running (with `start_review.sh --no-open`: no browser opens). To start it by hand:
   `bash $R/start_review.sh --no-open`
   (`start_review.sh [<id>] [--no-open] [--launcher]`; without `--no-open` it opens the default browser, so only use that
   when there is no browser pane). **`--launcher` only when the creator asks** for a Desktop shortcut ("put an Edit Review
   shortcut on my Desktop"): it makes "Edit Review.command" on the Desktop. Nothing makes one unasked.
4. **Stop and hand over, listening.** Start `python3 $R/review_wait.py` with `run_in_background: true` (it uses nothing while it
   waits; the app shows "Claude is listening"). It wakes you the moment they press **Approve & render final** or **Send notes to
   Claude**, with the open notes. Then **show the review inside Claude**, not in Chrome: in the Claude desktop app, open the
   exact address `register_review.py` printed (`http://localhost:4190/v2/?r=<n>#<id>`) in the built-in browser pane (the
   browser tools' `navigate`), after every registration. The page has no pop-up dialogs, so it works fully in the pane.
   Only when there is no pane (e.g. a terminal) give that link or run `start_review.sh <id>` to open the default browser.
   Say what to look at. **Don't render the final.**
   Never poll in a loop. Keep the listener running whenever a preview is waiting on them: start it again after every wake-up.
5. **When it wakes you** (or they come back: "apply my review notes", "approved", or anything about the review):
   `python3 $R/register_review.py --id <id> --status`: it prints the approval status and every open note with its `id`, time,
   `eventId` and text (reading `~/edit-review/projects/<id>/notes.json` is fine too; writing it is not).
   - **Pen drawings**: the creator can press **Draw** (or D) under the player and circle / arrow things on the paused frame;
     the marks are saved in the note (`drawing.strokes`, 0..1 frame coordinates). `--status` shows `"drawing": "yes ..."`
     on those notes. ALWAYS look at them: `~/video-tools/.venv/bin/python $R/note_drawings.py --id <id>` writes
     `~/edit-review/projects/<id>/drawings/<note-id>.png` (the preview frame at the note's time with the marks) - Read
     each PNG before acting on the note. A note may be only a drawing (text "(see drawing)").
   - **Attachments** (the creator attaches or drops ANY file on a note: B-roll clips, pictures, fonts, audio, PDFs, anything): `kind` is image, video,
     audio, font or file. `--status` lists each under `"attachments"` with its `path` (`<workspace>/projects/<id>/attachments/<file>`) and `use`.
     ALWAYS open every attachment before acting (Read images; for a video pull frames with ffmpeg; read PDFs). Then follow `use`:
     - `exact` ("Use exactly"): the creator wants THAT file in the video. Place the actual file at the note's time (trim, scale or crop it to fit; for a font,
       render the text with that font file). Never regenerate it, redraw it or swap in a lookalike.
     - `reference`: only match its look, feel, layout or typography. Do not place the file itself.
     - `auto` (the default): decide from the note's own words. "use this / put this / add this / replace it with this / exactly this" means exact;
       "like this / similar to this / in this style / inspired by / match this" means reference. No clear words: a video or audio file is exact (they attached
       it to be used), a font is exact, an image is exact when the note says to show, add or place something, otherwise reference.
     Never ask the creator which one; decide and say in your reply on that note which you did ("placed your clip at 0:12" / "matched the look of your image").
     A note may be only attachments (text "(see attached reference)").
   - **Animation presets** (the creator's reference library, Animations button): a note can name a preset. `--status` shows it under
     `"animationPreset"` (name, `breakdown` path, `preview` path) and the wait handoff / brief print
     `animation preset: <name> -> breakdown: <path> | preview: <path>`. Read the `breakdown.md` (HyperFrames code plus timing, easing and
     values) and look at the preview (a GIF/MP4: pull frames with `ffmpeg -i <preview> -vsync 0 /tmp/f_%03d.png` if you can't view it).
     Then recreate THAT motion where the note points (its `eventId`, else the stretch `t`-`t1`): same timing, easing, movement and
     stagger, never a lookalike. The note's own text is what to change ON TOP of the preset (colour, size, words, speed); a note whose
     text starts "(use the ... animation exactly" means: copy the preset as it is, with that section's real content. If the line says
     NO BREAKDOWN YET (or `breakdown.md` is empty), break the preview down first (duration, what moves, from -> to values, easing, delays),
     write it as HyperFrames into that `breakdown.md` path so every later use is exact, then apply it.
   - Open notes / `changes`: apply every open note (map by `eventIds` - a creator can select a stretch `t`-`t1` on the timeline and tick several graphics / text / B-roll in it, all of which the note is about - else `eventId`, else whatever is on screen at `t`). Re-render only what changed,
     rebuild the preview, re-register (same id), then answer each handled note with
     `python3 $R/register_review.py --id <id> --reply <note-id> "what you changed, one line"` (the `<note-id>` from
     `--status`; repeat `--reply <note-id> "..."` for several notes in one command). It sets the note's `status` to done
     (`--status open` keeps it open), the `reply` the creator sees and `repliedAt`, and leaves `updatedAt` and the rest of
     the note alone. If it says the notes can't be read right now, run it again in a moment. **Never edit `notes.json`
     yourself**: the app and this command both change it under `notes.json.lock` (same folder), so a note the creator adds
     while you work is never lost, and the app keeps your done mark unless the creator edits that note again afterwards.
     Ask before guessing on a vague note. Then back to step 4.
   - `approved`: render the **final at full quality**, then put it in the project: `register_review.py --id <id> --mark-final /path/final.mp4` (or the `final` tool). It is saved in the project's own `final/` folder; say where it is.
6. **Approval in the chat counts too** ("approved", "looks good, render it").

## Batches (the reason to edit from the chat)

"Edit this folder with the business reel style", "do 02-05 the same way":
- Build and review **video 1 only** first. Register it with `--batch <name>`.
- When they approve it, read `approval.json`. `applyToBatch: true` (they ticked "apply my notes to the rest") → turn every note on
  video 1 into a rule ("captions one size smaller", "hook on screen 3 s", "no music"), apply those rules to the rest, render and
  register their previews with the same `--batch`, then render their finals without waiting. `applyToBatch: false` → review each one.
- Always list the rules you carried across. One render at a time.
- Long batches: start a fresh Claude chat every few videos (or `/clear`), because a long chat uses more of the plan per video.

## Mixing styles from the chat
"The business reel with Depth UI graphics" works here too: the first style is the engine and the others lend parts. Follow
`~/.claude/skills/edit-studio/references/mixing.md` when Edit Studio is installed (who provides what, the clashes to warn about);
without it: the first style makes the cut, layout and render, a borrowed part replaces only that part, and say so when two
parts clash (two caption styles, two hooks). "With fitted stacked
captions" or "with ear to ear captions" is a caption choice (that skill on top of the engine), not a borrowed style.

## Rules
- Never skip the review because an edit is "small". Final renders only after approval.
- The app never edits anything: Claude does every change. The app only shows the preview and collects notes.
- Never write `notes.json` by hand: answer notes only with `register_review.py --id <id> --reply <note-id> "TEXT" [--status done|open]`.
- Mac only for now.
