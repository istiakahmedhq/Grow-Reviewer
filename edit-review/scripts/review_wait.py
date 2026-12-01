#!/usr/bin/env python3
"""review_wait.py [--home <review app folder>] [--timeout <hours>]   Claude runs this in the BACKGROUND right after registering a
preview. Uses nothing while it waits.

Wakes Claude the moment the creator presses "Approve & render final" or "Send notes to Claude" in the Edit Review app: prints each
handoff (approved / changes) with that video's open notes (each with its note id), then exits. While it waits it writes
listening.json, so the app can say "Claude is listening" and, after an approval, "Claude is rendering the final".
Each press is delivered once: the cursor (.cursor) is read and moved under a lock (.cursor.lock), and only after the press has been
printed, so two listeners (two chats) never both get it and a crash never loses it. The queue is split on "\\n" only (the app
escapes U+2028, U+2029 and U+0085 inside a line), and a line that isn't a press is skipped with a note instead of jamming the queue.
The first run starts from the end of the queue (only presses from now on).
  approved -> render the full-quality final now (applyToBatch: apply the notes' style to the rest of the batch first)
  changes  -> apply the open notes, re-render the preview, register again, reply on each note you handled with
              register_review.py --id <id> --reply <note-id> "what you changed", then run this again."""
import atexit, calendar, fcntl, hashlib, json, os, re, signal, sys, time
def default_home():
    """The review workspace: $REVIEW_HOME, else the folder the creator chose in Grow Reviewer (~/.grow-reviewer/workspace.json), else ~/edit-review."""
    h = os.environ.get("REVIEW_HOME")
    if h: return os.path.expanduser(h)
    try:
        p = json.load(open(os.path.expanduser("~/.grow-reviewer/workspace.json"))).get("path")
        if isinstance(p, str) and p: return os.path.expanduser(p)
    except Exception: pass
    return os.path.expanduser("~/edit-review")
HOME = os.path.expanduser(sys.argv[sys.argv.index("--home") + 1]) if "--home" in sys.argv else default_home()
# One chat = one project. THREAD is this Claude chat (CLAUDE_CODE_SESSION_ID, or --thread): it listens only for the videos registered from
# this chat, with its own place in the queue and its own listening file, so two chats never take each other's notes.
THREAD = re.sub(r"[^A-Za-z0-9_-]", "", (sys.argv[sys.argv.index("--thread") + 1] if "--thread" in sys.argv else os.environ.get("CLAUDE_CODE_SESSION_ID", "")))[:64]
SUF = "." + THREAD if THREAD else ""
Q, CUR = f"{HOME}/handoff.jsonl", f"{HOME}/.cursor{SUF}"
LST = f"{HOME}/listening/{THREAD}.json" if THREAD else f"{HOME}/listening.json"
LOCK, LAST = f"{HOME}/.cursor.lock{SUF}", f"{HOME}/.cursor.last{SUF}"
START = time.time()
try: timeout = float(sys.argv[sys.argv.index("--timeout") + 1]) * 3600 if "--timeout" in sys.argv else 8 * 3600
except (IndexError, ValueError): sys.exit("--timeout takes a number of hours, e.g. --timeout 8")
os.makedirs(HOME, exist_ok=True); os.makedirs(f"{HOME}/listening", exist_ok=True)
try: sys.stdout.reconfigure(encoding="utf-8", errors="replace")      # emoji in a note must never crash the listener
except AttributeError: pass

def locked(fn):
    """Run fn while holding the queue lock (every listener uses it to read and move the cursor)."""
    with open(LOCK, "a") as lk:
        fcntl.flock(lk, fcntl.LOCK_EX)
        try: return fn()
        finally: fcntl.flock(lk, fcntl.LOCK_UN)
def lines():
    """The queue's finished lines, split on "\\n" only (empty lines dropped). A line still being written (no newline yet) waits."""
    try: data = open(Q, encoding="utf-8", errors="replace").read()
    except OSError: return []
    return [x for x in data[:data.rfind("\n") + 1].split("\n") if x]
def cursor():
    try: return int(open(CUR).read().strip() or 0)
    except (OSError, ValueError): return 0
sig = lambda x: hashlib.sha1(x.encode("utf-8", "replace")).hexdigest()[:16]
def put(f, text): open(f + ".tmp", "w").write(text); os.replace(f + ".tmp", f)
def move(L):
    """Move the cursor to the end of L (call under the lock), remembering the last line so an emptied or replaced queue is noticed."""
    put(CUR, str(len(L))); put(LAST, "%d %s" % (len(L), sig(L[-1]) if L else "-"))
def start(L, seen):
    """Where the unread part of the queue L begins: normally the cursor. If the queue was emptied, edited or replaced since, the line
    after the last press delivered (.cursor.last), or the whole queue when that press isn't in it any more."""
    try: n, last = open(LAST).read().split()
    except (OSError, ValueError): n, last = "", ""
    if seen and n == str(seen) and not (seen <= len(L) and sig(L[seen - 1]) == last):
        at = [i for i, x in enumerate(L) if sig(x) == last]
        return min(at, key=lambda i: abs(i - seen)) + 1 if at else 0
    return seen if seen <= len(L) else 0
def pending():
    """A cheap look without the lock: anything new, or a queue that shrank (so the cursor is put right)?"""
    L, seen = lines(), cursor(); return start(L, seen) < len(L) or len(L) < seen

def rd(f, d):
    try: return json.load(open(f, encoding="utf-8"))
    except (OSError, ValueError): return d
def notes_of(d):
    """notes.json as a list of notes: a list, {"notes": [...]} or an object keyed by note id (the app reads all three)."""
    n = rd(f"{d}/notes.json", [])
    if isinstance(n, dict): n = n["notes"] if isinstance(n.get("notes"), list) else [dict(v, id=v.get("id", k)) for k, v in n.items() if isinstance(v, dict)]
    return [x for x in n if isinstance(x, dict)] if isinstance(n, list) else []
def num(x, d=0.0):
    try: x = float(x); return x if x == x and abs(x) != float("inf") else d
    except (TypeError, ValueError): return d
fmt = lambda t: f"{int(num(t) // 60)}:{int(num(t) % 60):02d}"
SAFE = re.compile(r"[A-Za-z0-9_-]+")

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
def press(h):
    """The lines Claude reads for one press: what was pressed, then that video's open notes with their ids."""
    pid, act = h.get("project"), str(h.get("action") or "?")
    d = f"{HOME}/projects/{pid}" if isinstance(pid, str) and SAFE.fullmatch(pid) else None
    out = [f"- {act.upper()}: {h.get('title') or pid}  (id {pid})" + ("  applyToBatch" if h.get("applyToBatch") else "") + f"  at {h.get('at', '?')}"]
    notes = [n for n in notes_of(d) if n.get("status") != "done"] if d else []
    man = rd(f"{d}/manifest.json", {}) if d else {}
    ev = {e.get("id"): e for e in (man.get("events") or [] if isinstance(man, dict) else []) if isinstance(e, dict)}
    for n in sorted(notes, key=lambda n: num(n.get("t"))):
        _ids = [i for i in (n.get("eventIds") if isinstance(n.get("eventIds"), list) and n.get("eventIds") else [n.get("eventId")]) if isinstance(i, str)]
        _es = [ev[i] for i in _ids if i in ev]
        on = (" on " + "; ".join(f"{e.get('type')} \"{str(e.get('text') or '')[:70]}\"" for e in _es)) if _es else ""
        out.append(f"    [{fmt(n.get('t'))}" + (f"-{fmt(n['t1'])}" if num(n.get("t1")) else "") + f"] note {n.get('id')}{on}: {n.get('text', '')}")
        for _p in ([x for x in n["presets"] if isinstance(x, dict)] if isinstance(n.get("presets"), list) else [n["preset"]] if isinstance(n.get("preset"), dict) else []):
          pr = preset_info(_p.get("id"), HOME)
          if pr: out.append(f"        animation preset: {pr['name']}" + (f" [{pr['category']}]" if pr["category"] else "") + " -> " + (f"breakdown: {pr['breakdown']}" if pr["has"] else f"NO BREAKDOWN YET (break the preview down, then save it to {pr['breakdown']})") + f" | preview: {pr['preview']}")
        for x in (n.get("attachments") if isinstance(n.get("attachments"), list) else []):
            if isinstance(x, dict) and isinstance(x.get("file"), str) and SAFE.fullmatch(x["file"].replace(".", "_")):
                out.append(f"        attached {x.get('kind', 'file')} [{ {'exact': 'USE EXACTLY THIS FILE in the video', 'reference': 'reference only: match its look, do not place it'}.get(x.get('use'), 'auto: decide from the note wording') }]: {x.get('name') or x['file']} -> {d}/attachments/{x['file']}")
    if act == "approved": out.append("    -> render the full-quality final now" + (" (open notes above: approved anyway)" if notes else ""))
    elif act == "changes": out.append(f"    -> apply these {len(notes)} note(s), re-render the preview, register again, then reply on each one: "
                                      f"register_review.py --id {pid} --reply <note-id> \"what you changed\"")
    return out
def project_thread(h):
    """The chat a press belongs to: the thread written on the press, else the one on the video's manifest ("" for a video made before chats were tracked)."""
    if isinstance(h.get("thread"), str): return h["thread"]
    pid = h.get("project"); m = rd(f"{HOME}/projects/{pid}/manifest.json", {}) if isinstance(pid, str) and SAFE.fullmatch(pid) else {}
    return m.get("thread", "") if isinstance(m, dict) and isinstance(m.get("thread", ""), str) else ""
def mine(h):
    """Is this press for this listener? A video of this chat: yes. A video of another chat: no. A video from before chats were tracked: only if
    pressed after this listener started (the old 'only presses from now on' rule), so a new chat never replays old ones."""
    pt = project_thread(h)
    if pt: return pt == THREAD
    if not THREAD: return True
    try: return calendar.timegm(time.strptime(str(h.get("at"))[:19], "%Y-%m-%dT%H:%M:%S")) >= START - 5
    except Exception: return False
def take():
    """Under the lock: read the presses no listener has taken yet, print them, and only then move the cursor past them.
    Lines that aren't presses are skipped (with a note), so they never jam the queue. True when something was printed."""
    L, seen = lines(), cursor(); s = start(L, seen); new, bad = [], []
    for x in L[s:]:
        try: h = json.loads(x)
        except ValueError: h = None
        if isinstance(h, dict) and h.get("action") and not mine(h): continue          # another chat's video: that chat's listener takes it
        (new if isinstance(h, dict) and h.get("action") else bad).append(h if isinstance(h, dict) and h.get("action") else x)
    for x in bad: sys.stderr.write("skipped a line in handoff.jsonl that isn't a press: %r\n" % str(x)[:200])
    if new:
        out = [f"{len(new)} press(es) in the Edit Review app ({HOME}):\n"]
        for h in new:
            try: out += press(h)
            except Exception as e: out.append(f"- {json.dumps(h, ensure_ascii=False)[:300]}  (couldn't read that video's notes: {e})")
        if bad: out.append(f"\n({len(bad)} unreadable line(s) in the queue were skipped)")
        out.append(f"\nNotes and approval: {HOME}/projects/<id>/. Reply on each note with register_review.py --id <id> --reply <note-id> \"...\""
                   " (never edit notes.json by hand). Run review_wait.py again (in the background) after you act.")
        sys.stdout.write("\n".join(out) + "\n"); sys.stdout.flush()
    if s < len(L) or len(L) != seen: move(L)
    return bool(new)

def alive(pid):
    try: os.kill(int(pid), 0); return True
    except PermissionError: return True
    except (OSError, ValueError, TypeError): return False
def listeners(change):
    """listening.json lists every live listener; "pid" is one of them (what the app checks)."""
    cur = rd(LST, {}); cur = cur if isinstance(cur, dict) else {}
    pids = [p for p in (cur.get("pids") or ([cur["pid"]] if cur.get("pid") else [])) if alive(p)]
    pids = change(pids)
    if pids: put(LST, json.dumps({"pid": pids[-1], "since": cur.get("since") if cur.get("pid") in pids else time.time(), "pids": pids}))
    elif os.path.exists(LST): os.remove(LST)
me = os.getpid()
def first():
    """Join the listeners; on the very first run (no cursor yet) start from the end of the queue: only presses from now on."""
    listeners(lambda p: [x for x in p if x != me] + [me])
    if not os.path.exists(CUR):
        if THREAD: put(CUR, "0"); put(LAST, "0 -")        # a chat's first run starts at the top: notes sent to its videos before it listened are still delivered
        else: move(lines())
locked(first)
atexit.register(lambda: locked(lambda: listeners(lambda p: [x for x in p if x != me])))
for sg in (signal.SIGTERM, signal.SIGHUP): signal.signal(sg, lambda *a: sys.exit(143))   # stopped: still take our name off listening.json

t0 = time.time()
while True:
    if pending():
        time.sleep(1.5)                                     # let a burst of presses arrive together
        if locked(take): sys.exit(0)                        # (if another listener took them first, keep waiting)
    if time.time() - t0 > timeout: print("timed out: nothing from the review app"); sys.exit(3)
    time.sleep(1)
