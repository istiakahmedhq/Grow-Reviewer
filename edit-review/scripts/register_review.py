#!/usr/bin/env python3
"""Register a PREVIEW (or mark a FINAL) in the Edit Review app (projects in ~/edit-review, app at http://localhost:4190).

register:  register_review.py --id <short-id> --title "<title>" --preview preview_720.mp4 [--events events.json] [--words words.json]
                              [--original original_720.mp4] [--batch <batch-name>] [--sections sections.json] [--names names.json] [--fps 25]
mark final: register_review.py --id <short-id> --mark-final /path/final.mp4
status:    register_review.py --id <short-id> --status          (prints approval status + the open notes with their ids; use this to check for approval)
reply:     register_review.py --id <short-id> --reply <note-id> "what you changed" [--status done|open]   (repeat --reply for several notes)
           Sets the note's status (default done), reply and repliedAt (now, UTC) and never touches updatedAt. This is the only way
           Claude changes notes.json: it is read and written under <project>/notes.json.lock, the same lock the app takes when it saves.

events.json = [{id, type, t0, t1, text}] (seconds), or {"events": [...]}. Known types: bar caption headline cut graphic animation panel zoom
image broll screenshot insert definition logo sfx music (anything else shows as a grey 'Edit'). An event without an id gets a stable one
(type + start + text), and t1 defaults to t0 + 0.3. Pipelines that use kind bar|hf|insert|side|def are accepted too, with bars given as
toks [[word, colour|null], ...]. Re-running keeps the notes, resets approval to 'preview' and bumps the manifest's "rev", so an open
page loads the new preview by itself. The manifest keeps the preview's frame rate ("fps", --fps to set it) for the player's frame step.
The app's port is $PORT (default 4190) and its folder $REVIEW_HOME (default ~/edit-review) or --home."""
import argparse, hashlib, json, math, os, re, shutil, stat, subprocess, sys, time, urllib.request
def default_home():
    """The review workspace: $REVIEW_HOME, else the folder the creator chose in Grow Reviewer (~/.grow-reviewer/workspace.json), else ~/edit-review."""
    h = os.environ.get("REVIEW_HOME")
    if h: return os.path.expanduser(h)
    try:
        p = json.load(open(os.path.expanduser("~/.grow-reviewer/workspace.json"))).get("path")
        if isinstance(p, str) and p: return os.path.expanduser(p)
    except Exception: pass
    return os.path.expanduser("~/edit-review")

def preset_info(pid, home):
    """The animation preset a note points at: {name, dir, breakdown (path), preview (path), has} or None. Starter presets ship in <skill>/presets, the ones people add live in <home>/presets."""
    if not (isinstance(pid, str) and re.fullmatch(r"[a-z0-9][a-z0-9-]{0,60}", pid)): return None
    for base in (os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), "presets"), os.path.join(home, "presets-global"), os.path.join(home, "presets")):
        d = os.path.join(base, pid)
        if os.path.isfile(os.path.join(d, "preset.json")):
            pv = next((os.path.join(d, "preview" + e) for e in (".gif", ".mp4") if os.path.isfile(os.path.join(d, "preview" + e))), None)
            if not pv: continue
            try: nm = json.load(open(os.path.join(d, "preset.json"))).get("name") or pid
            except Exception: nm = pid
            try: has = bool(open(os.path.join(d, "breakdown.md")).read().strip())
            except Exception: has = False
            try: cat = json.load(open(os.path.join(d, "preset.json"))).get("category") or ""
            except Exception: cat = ""
            return dict(name=str(nm), dir=d, breakdown=os.path.join(d, "breakdown.md"), preview=pv, has=has, category=cat)
    return None
ap = argparse.ArgumentParser(description="Register a preview in the Edit Review app, check its status, reply on notes, or mark the final.")
ap.add_argument("--thread", help="the Claude chat this video belongs to (default: this chat, from CLAUDE_CODE_SESSION_ID)"); ap.add_argument("--adopt", action="store_true", help="take over a video that was made in another chat")
ap.add_argument("--id", required=True); ap.add_argument("--title"); ap.add_argument("--preview"); ap.add_argument("--events"); ap.add_argument("--words")
ap.add_argument("--original"); ap.add_argument("--batch"); ap.add_argument("--sections"); ap.add_argument("--names"); ap.add_argument("--fps", type=float)
ap.add_argument("--mark-final"); ap.add_argument("--status", nargs="?", const="show", metavar="done|open", help="alone: print the status; with --reply: the note's new status")
ap.add_argument("--reply", nargs=2, action="append", metavar=("NOTE_ID", "TEXT")); ap.add_argument("--home", default=default_home())
a = ap.parse_args()
if not re.fullmatch(r"[A-Za-z0-9_-]+", a.id): ap.error("--id may use only letters, digits, - and _ (the app can't open other names)")
if a.status not in (None, "show", "done", "open"): ap.error("--status takes done or open (with --reply), or nothing")
if a.status in ("done", "open") and not a.reply: ap.error("--status done|open goes with --reply <note-id> TEXT")
PORT = int(os.environ.get("PORT") or 4190)
d = os.path.join(a.home, "projects", a.id)
def rj(f, dflt):
    try: return json.load(open(os.path.join(d, f), encoding="utf-8"))
    except FileNotFoundError: return dflt
def wj(f, o):
    f = os.path.join(d, f); t = f"{f}.{os.getpid()}.tmp"                     # a temp name of our own, then one rename: never half a file
    with open(t, "w", encoding="utf-8") as h: json.dump(o, h, indent=1, ensure_ascii=False)
    os.replace(t, f)
def utc(t=None):
    """Now in UTC ISO with milliseconds and Z (what the page writes: new Date().toISOString())."""
    t = time.time() if t is None else t; return time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime(t)) + ".%03dZ" % (int(t * 1000) % 1000)

class Lock:
    """<project>/notes.json.lock around a read-modify-write of notes.json (the app's server takes the same lock when it saves notes):
    made exclusively, holding "<pid> <unix seconds>"; retried every 25 ms for up to 2 s, then we go ahead anyway (never hang); stale
    after 5 s by the lock file's own time (or not a plain file); we remove only the lock we made."""
    def __init__(self, f): self.f, self.mine = f + ".lock", None
    @staticmethod
    def stale(s): return not stat.S_ISREG(s.st_mode) or abs(time.time() - s.st_mtime) > 5
    def __enter__(self):
        end = time.time() + 2
        while True:
            try:
                fd = os.open(self.f, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o644); me = "%d %d" % (os.getpid(), int(time.time()))
                with os.fdopen(fd, "w") as h: h.write(me)
                self.mine = me; return self
            except FileExistsError:
                try: s = os.lstat(self.f)
                except FileNotFoundError: continue                                  # it went away meanwhile: try again now
                except OSError: return self
                if stat.S_ISDIR(s.st_mode): return self                             # a folder in the way: no lock possible, go ahead
                if Lock.stale(s):
                    aside = f"{self.f}.stale.{os.getpid()}"
                    try: os.rename(self.f, aside)                                   # only one writer can move it: no two clear the same lock
                    except FileNotFoundError: continue
                    except OSError: return self
                    try:
                        if not Lock.stale(os.lstat(aside)): os.link(aside, self.f)  # a fresh lock took its place first: put it back
                    except OSError: pass
                    try: os.remove(aside)
                    except OSError: pass
                    continue
            except OSError: return self                                             # can't make a lock here at all: go ahead
            if time.time() >= end: return self                                      # held too long: go ahead rather than hang
            time.sleep(0.025)
    def __exit__(self, *x):
        if self.mine:                                                               # only our own: what we wrote is still in it
            try:
                if open(self.f).read() == self.mine: os.remove(self.f)
            except OSError: pass

def notes_list(n):
    """notes.json as a list: a list, {"notes": [...]} or an object keyed by note id (the app reads all three)."""
    if isinstance(n, dict): n = n["notes"] if isinstance(n.get("notes"), list) else [dict(v, id=v.get("id", k)) for k, v in n.items() if isinstance(v, dict)]
    return [x for x in n if isinstance(x, dict)] if isinstance(n, list) else []
def read_notes():
    """notes.json, read again a few times if it is mid-write; None when it still isn't JSON (then nothing is written back)."""
    f = os.path.join(d, "notes.json")
    for i in range(8):
        try: return notes_list(json.load(open(f, encoding="utf-8")))
        except FileNotFoundError: return []
        except (OSError, ValueError): time.sleep(0.03)
    return None
def num(x, dflt=None):
    try: x = float(x); return x if math.isfinite(x) else dflt
    except (TypeError, ValueError): return dflt

def touch(event=None):
    """Tell the review app something happened, so it adds a line to this project's history and refreshes PROJECT.md (best effort: never fails the command)."""
    try:
        port = os.environ.get("PORT", "4190")
        req = urllib.request.Request(f"http://127.0.0.1:{port}/api/projects/{a.id}/touch", data=json.dumps({"event": event} if event else {}).encode(), headers={"Content-Type": "application/json"}, method="POST")
        urllib.request.build_opener(urllib.request.ProxyHandler({})).open(req, timeout=3).read()
    except Exception: pass

# ---------- reply on notes (Claude's only way to change notes.json) ----------
if a.reply:
    if not os.path.isfile(os.path.join(d, "manifest.json")): sys.exit(f"no video {a.id!r} in {a.home} (register it first)")
    st = a.status if a.status in ("done", "open") else "done"
    with Lock(os.path.join(d, "notes.json")):
        notes = read_notes()
        if notes is None: sys.exit(f"{d}/notes.json isn't readable JSON right now; nothing changed. Run this again in a moment.")
        byid = {str(n.get("id")): n for n in notes}; miss = [i for i, _ in a.reply if i not in byid]
        if miss: sys.exit("no note %s in %s/notes.json; nothing changed. Note ids: %s" % (", ".join(miss), d, ", ".join(byid) or "(no notes)"))
        now = utc()
        for i, text in a.reply: byid[i].update(status=st, reply=text.strip(), repliedAt=now)   # updatedAt stays the creator's
        wj("notes.json", notes)
    for i, t in a.reply: print(f"replied on {i} ({st})"); touch(f"Claude replied on note {i} ({st}): {t.strip()[:300]}")
    if a.status != "show": sys.exit(0)
if a.status:
    if not os.path.isdir(d): sys.exit(f"no video {a.id!r} in {a.home}")
    ap_ = rj("approval.json", {"status": "preview"}); ap_ = ap_ if isinstance(ap_, dict) else {}
    notes = read_notes() or []; op = sorted((n for n in notes if n.get("status") != "done"), key=lambda n: num(n.get("t"), 0))
    print(json.dumps(dict(status=ap_.get("status"), applyToBatch=ap_.get("applyToBatch", False), openNotes=len(op), at=ap_.get("at"),
                          notes=[dict({k: n[k] for k in ("id", "t", "t1", "tag", "eventId", "eventIds", "text", "reply") if n.get(k) not in (None, "")}, **({"drawing": "yes - run note_drawings.py --id " + a.id + " to see it on the frame"} if n.get("drawing") else {}),
                                     **({"animationPresets": [dict(name=pr["name"], category=pr["category"], breakdown=pr["breakdown"], hasBreakdown=pr["has"], preview=pr["preview"]) for pr in (preset_info(x.get("id"), a.home) for x in ([y for y in n["presets"] if isinstance(y, dict)] if isinstance(n.get("presets"), list) else [n["preset"]] if isinstance(n.get("preset"), dict) else [])) if pr]} if (isinstance(n.get("presets"), list) and n["presets"]) or isinstance(n.get("preset"), dict) else {}),
                                     **({"attachments": [dict(kind=x.get("kind", "file"), use=x.get("use") if x.get("use") in ("exact", "reference") else "auto", name=x.get("name"), path=os.path.join(d, "attachments", x["file"])) for x in n["attachments"] if isinstance(x, dict) and isinstance(x.get("file"), str) and re.fullmatch(r"[\w.-]+", x["file"])]} if isinstance(n.get("attachments"), list) and n["attachments"] else {})) for n in op]), ensure_ascii=False))
    sys.exit(0)
if a.mark_final:
    if not os.path.isfile(os.path.join(d, "manifest.json")): sys.exit(f"no video {a.id!r} in {a.home} (register its preview first)")
    src = os.path.abspath(a.mark_final); m = rj("manifest.json", {}); m["finalPath"] = src; saved = False
    # keep the final with the project (a copy in <project>/final/; an instant clone on the same disk), unless the disk is too full: then only its place is recorded
    if os.path.isfile(src):
        fd = os.path.join(d, "final"); dst = os.path.join(fd, os.path.basename(src)); os.makedirs(fd, exist_ok=True)
        if os.path.abspath(src) == os.path.abspath(dst): saved = True
        elif shutil.disk_usage(fd).free < os.path.getsize(src) * 1.1 + (64 << 20): print(f"warning: not enough free space in {fd} to keep a copy of the final; its place is recorded instead", file=sys.stderr)
        else:
            try:
                if subprocess.run(["cp", "-c", src, dst], capture_output=True).returncode != 0: shutil.copy2(src, dst)      # cp -c: an APFS clone (no extra space), else a normal copy
                saved = True
            except OSError as e: print(f"warning: couldn't copy the final into the project ({e}); its place is recorded instead", file=sys.stderr)
        if saved: m["finalPath"] = dst; m["finalSource"] = src
    else: print(f"warning: {src} isn't a file; recorded as it is", file=sys.stderr)
    wj("manifest.json", m); wj("approval.json", {"status": "final", "at": utc()}); touch("Final render approved and saved: " + m["finalPath"])
    print(("saved the final in the project: " if saved else "marked final: ") + m["finalPath"]); sys.exit(0)
if not (a.title and a.preview): ap.error("--title and --preview are required to register")

# ---------- register: read and check everything first, then write (a failed run leaves no half-made video behind) ----------
def rate(s):
    try: x, y = (str(s) + "/1").split("/")[:2]; v = float(x) / float(y); return v if 1 <= v <= 240 else None
    except (ValueError, ZeroDivisionError): return None
def probe(f):
    if not os.path.isfile(f): sys.exit(f"the preview isn't there: {f}")
    try: r = subprocess.run(["ffprobe", "-v", "error", "-select_streams", "v:0", "-show_entries", "stream=width,height,r_frame_rate,avg_frame_rate:stream_tags=rotate:format=duration",
                             "-of", "json", f], capture_output=True, text=True)
    except OSError: sys.exit("ffprobe isn't installed (it comes with ffmpeg: brew install ffmpeg)")
    try: j = json.loads(r.stdout or "{}"); s = (j.get("streams") or [{}])[0]; w, h = int(s["width"]), int(s["height"])
    except (ValueError, KeyError, TypeError): sys.exit(f"couldn't read the preview video {f}: {(r.stderr or '').strip()[:300]}")
    if abs(int(num((s.get("tags") or {}).get("rotate"), 0))) % 180 == 90: w, h = h, w           # a phone clip stored on its side
    return w, h, num((j.get("format") or {}).get("duration"), 0.0), rate(s.get("avg_frame_rate")) or rate(s.get("r_frame_rate"))
def load(f, what):
    try: return json.load(open(f, encoding="utf-8"))
    except (OSError, ValueError) as e: sys.exit(f"couldn't read {what} {f}: {e}")
w, h, dur, fps = probe(a.preview)
if a.fps: fps = a.fps
if a.original and not os.path.isfile(a.original): print(f"warning: the original isn't there ({a.original}); the Original switch stays off until it is", file=sys.stderr)
KIND = {"bar": "bar", "hf": "graphic", "insert": "insert", "side": "image", "def": "definition"}
names = load(a.names, "--names") if a.names else {}
names = names if isinstance(names, dict) else {}
raw = load(a.events, "--events") if a.events else []
if isinstance(raw, dict): raw = raw.get("events")
if not isinstance(raw, list): sys.exit(f"{a.events}: expected a list of events or {{\"events\": [...]}}")
events = []
for e in raw:
    t0, t1 = num(e.get("t0")) if isinstance(e, dict) else None, num(e.get("t1")) if isinstance(e, dict) else None
    if t0 is None: print(f"warning: skipped {str(e)[:80]}: no start time (t0)", file=sys.stderr); continue
    if t1 is None: t1 = t0 + 0.3
    if t1 < t0: t0, t1 = t1, t0
    t = e.get("type") or KIND.get(e.get("kind"), "edit"); toks = [x for x in (e.get("toks") or []) if isinstance(x, (list, tuple)) and x]
    eid, gen = e.get("id"), e.get("id") in (None, "")
    text = e.get("text") or (" ".join(str(x[0]) for x in toks) if toks else e.get("label") or t if gen else names.get(str(eid), eid))
    if gen: eid = f"{t}-{t0:.2f}-{hashlib.sha1(str(text).encode('utf-8')).hexdigest()[:6]}"   # no id: a stable one from the type, the start and the text
    eid = str(eid)
    events.append(dict(id=eid, type=t, t0=round(t0, 3), t1=round(t1, 3), label=e.get("label", t), text=names.get(eid, text),
                       emphasis=[{"word": x[0], "colour": x[1]} for x in toks if len(x) > 1 and x[1]], _gen=gen))
events.sort(key=lambda e: e["t0"])
made = {}
for e in events:
    if e.pop("_gen"): made.setdefault(e["id"], []).append(e)
for k, g in made.items():                                    # two made ids alike: told apart by their own times; only exact repeats get -2, -3
    if len(g) < 2: continue
    same, n = len({(x["t0"], x["t1"]) for x in g}) == 1, {}
    for x in g:
        b = k if same else f"{k}-{x['t0']:.3f}-{x['t1']:.3f}"; n[b] = n.get(b, 0) + 1; x["id"] = b if n[b] == 1 else f"{b}-{n[b]}"
lines, sections = [], []
if a.words:
    raw = load(a.words, "--words"); raw = raw.get("words", raw) if isinstance(raw, dict) else raw      # ElevenLabs {words:[...]} or a list
    norm = lambda x: x if "w" in x else {"w": x.get("text", ""), "s": x.get("start", 0), "e": x.get("end", 0), "el": x.get("speaker_id"), "event": x.get("type") not in (None, "word")}
    words = [y for y in map(norm, [x for x in raw if isinstance(x, dict)] if isinstance(raw, list) else []) if not y.get("event") and str(y["w"]).strip()]; cur = []
    def flush():
        global cur
        if cur: lines.append(dict(t=round(cur[0]["s"], 2), who=1 if cur[0].get("el") == "speaker_1" else 0, text=" ".join(x["w"] for x in cur))); cur = []
    for x in words:
        if cur and (x.get("el") != cur[-1].get("el") or x["s"] - cur[-1]["e"] > 1.2 or len(cur) >= 28 or (cur[-1]["w"][-1] in ".?!" and len(cur) > 6)): flush()
        cur.append(x)
    flush()
    sp = [x for x in words if x.get("el") == "speaker_1"]; spans = []
    for x in sp:
        if spans and x["s"] - spans[-1][1] < 60: spans[-1][1] = x["e"]
        else: spans.append([x["s"], x["e"]])
    sections = [dict(t0=round(s, 1), t1=round(e, 1), label="Second speaker") for s, e in spans if e - s > 20]
if a.sections:
    sections = load(a.sections, "--sections")
    if not isinstance(sections, list): sys.exit(f"{a.sections}: expected a list of sections [{{t0, t1, label}}]")

os.makedirs(d, exist_ok=True)
old = rj("manifest.json", {}); old = old if isinstance(old, dict) else {}
# one chat = one project: a video belongs to the Claude chat that registered it, so notes and approvals reach that chat and no other
THREAD = re.sub(r"[^A-Za-z0-9_-]", "", (a.thread or os.environ.get("CLAUDE_CODE_SESSION_ID") or ""))[:64]
if old.get("thread") and THREAD and old["thread"] != THREAD and not a.adopt:
    sys.exit(f"the video id {a.id!r} belongs to another Claude chat, so this chat can't change it. Use a NEW --id for this chat's project "
             f"(or add --adopt if the creator wants this chat to take that video over).")
rev = int(num(old.get("rev"), 0) or 0) + 1                  # a new number each time: an open page sees it and loads the new preview
# every registered preview is kept as the next version (V1, V2, ...) so the review app can compare them side by side; the same preview
# registered again (only the events changed) is not added twice
vers = [v for v in (old.get("versions") if isinstance(old.get("versions"), list) else []) if isinstance(v, dict) and isinstance(v.get("id"), str) and re.fullmatch(r"v\d+", v["id"]) and os.path.isfile(os.path.join(d, "versions", v["id"] + ".mp4"))]
_h = hashlib.sha256()
with open(a.preview, "rb") as _f:
    for _c in iter(lambda: _f.read(1 << 20), b""): _h.update(_c)
if not vers or vers[-1].get("sha") != _h.hexdigest():
    _n = max([int(v["id"][1:]) for v in vers] or [0]) + 1
    os.makedirs(os.path.join(d, "versions"), exist_ok=True); shutil.copy2(a.preview, os.path.join(d, "versions", f"v{_n}.mp4"))
    vers.append(dict(id=f"v{_n}", label=f"V{_n}", at=utc(), sha=_h.hexdigest()))
# everything the project needs lives INSIDE its own folder (so it can be moved to another disk or Mac): the latest preview is its versions/ copy,
# and the 720p original is copied to original/ (kept from before when this run doesn't pass one)
videos = {"edited": os.path.join(d, "versions", vers[-1]["id"] + ".mp4")}
if a.original:
    _src, _dst = os.path.abspath(a.original), os.path.join(d, "original", "original_720.mp4")
    if os.path.abspath(_src) != os.path.abspath(_dst):
        os.makedirs(os.path.dirname(_dst), exist_ok=True)
        if not (os.path.isfile(_dst) and os.path.getsize(_dst) == os.path.getsize(_src)): shutil.copy2(_src, _dst)
    videos["original"] = _dst
elif isinstance(old.get("video"), dict) and isinstance(old["video"].get("original"), str) and os.path.isfile(old["video"]["original"]): videos["original"] = old["video"]["original"]
videos.update({v["id"]: os.path.join(d, "versions", v["id"] + ".mp4") for v in vers})
man = dict(id=a.id, title=a.title, duration=dur, width=w, height=h, aspect=round(w / h, 4), fps=round(fps, 3) if fps else 30, batch=a.batch,
           video=videos,
           versions=[dict(id=v["id"], label=v.get("label"), at=v.get("at"), sha=v.get("sha")) for v in vers],
           events=events, transcript=lines, sections=sections, rev=rev, registeredAt=utc(),
           **({"thread": THREAD or old.get("thread"), "threadCwd": os.getcwd()} if (THREAD or old.get("thread")) else {}))
if old.get("finalPath"): man["finalPath"] = old["finalPath"]
wj("manifest.json", man)
with Lock(os.path.join(d, "notes.json")):
    if not os.path.exists(os.path.join(d, "notes.json")): wj("notes.json", [])
wj("approval.json", {"status": "preview", "at": utc()})

# ---------- the app: start it if nothing answers, and check it is the one showing this folder ----------
def get(p):
    try: return json.loads(urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://127.0.0.1:{PORT}{p}", timeout=3).read().decode("utf-8"))
    except Exception: return None
lst = get("/api/projects")
if lst is None:
    # the Grow Reviewer Mac app, when it is installed, is what runs the review screen: open it (in the background) and wait for it
    gr = next((p for p in ("/Applications/Grow Reviewer.app", os.path.expanduser("~/Applications/Grow Reviewer.app")) if os.path.isdir(p)), None) if sys.platform == "darwin" else None
    if gr:
        subprocess.run(["open", "-g", gr])
        for _ in range(60):
            lst = get("/api/projects")
            if lst is not None: break
            time.sleep(0.5)
        if lst is not None: print("review app opened (Grow Reviewer)")
    if lst is None:
        subprocess.run(["bash", os.path.join(os.path.dirname(os.path.abspath(__file__)), "start_review.sh"), "--no-open"], env=dict(os.environ, PORT=str(PORT), REVIEW_HOME=a.home))
        print("review app started"); lst = get("/api/projects")
url = f"http://localhost:{PORT}/v2/?r={rev}#{a.id}"
print(f"registered {a.id}: {len(events)} edits, {w}x{h}, {dur:.1f}s, {round(fps or 30, 3)} fps -> {url}")
touch(f"Preview {vers[-1]['label'] if vers else ''} registered: {w}x{h}, {dur:.0f}s, {len(events)} edits" + (f" (project made in chat {THREAD[:8]})" if THREAD and not old.get("thread") else ""))
if not isinstance(lst, list): print(f"warning: the review app isn't answering on port {PORT}: start it with start_review.sh --no-open", file=sys.stderr)
elif not any(isinstance(p, dict) and p.get("id") == a.id for p in lst):
    print(f"warning: something else is answering on port {PORT} and doesn't show this video (another app, or Edit Review for another "
          f"folder than {a.home}). Stop it, or run with PORT set to a free port.", file=sys.stderr)
