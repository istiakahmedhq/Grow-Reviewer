#!/usr/bin/env python3
"""note_drawings.py --id <project> [--all]
Renders every OPEN note that has a pen drawing as an image: the preview frame at the note's time with the creator's marks
on top (same colours, arrows, line width as in the app). Writes ~/edit-review/projects/<id>/drawings/<note-id>.png and
prints one line per note: <note-id>  <time>  <png path>  <text>.  --all also includes notes marked done.
Read-only on notes.json (never writes it)."""
import argparse, json, math, os, subprocess, sys
def default_home():
    """The review workspace: $REVIEW_HOME, else the folder the creator chose in Grow Reviewer (~/.grow-reviewer/workspace.json), else ~/edit-review."""
    h = os.environ.get("REVIEW_HOME")
    if h: return os.path.expanduser(h)
    try:
        p = json.load(open(os.path.expanduser("~/.grow-reviewer/workspace.json"))).get("path")
        if isinstance(p, str) and p: return os.path.expanduser(p)
    except Exception: pass
    return os.path.expanduser("~/edit-review")
ap = argparse.ArgumentParser(); ap.add_argument("--id", required=True); ap.add_argument("--all", action="store_true")
ap.add_argument("--home", default=default_home())
a = ap.parse_args()
d = os.path.join(a.home, "projects", a.id)
man = json.load(open(os.path.join(d, "manifest.json")))
try: notes = json.load(open(os.path.join(d, "notes.json")))
except FileNotFoundError: notes = []
if isinstance(notes, dict): notes = notes.get("notes", [])
src = (man.get("video") or {}).get("edited")
W, H = int(man.get("width") or 1280), int(man.get("height") or 720)
out = os.path.join(d, "drawings"); os.makedirs(out, exist_ok=True)
from PIL import Image, ImageDraw, ImageFilter
def hexc(c):
    c = (c or "#FF3B30").lstrip("#"); return tuple(int(c[i:i + 2], 16) for i in (0, 2, 4)) if len(c) == 6 else (255, 59, 48)
n_out = 0
for n in sorted(notes, key=lambda x: float(x.get("t") or 0)):
    if not n.get("drawing") or (n.get("status") == "done" and not a.all): continue
    t = float(n.get("t") or 0)
    raw = subprocess.run(["ffmpeg", "-v", "error", "-ss", f"{t:.3f}", "-i", src, "-frames:v", "1", "-vf", f"scale={W}:{H}",
                          "-f", "rawvideo", "-pix_fmt", "rgb24", "-"], capture_output=True).stdout
    im = Image.frombytes("RGB", (W, H), raw) if len(raw) == W * H * 3 else Image.new("RGB", (W, H), (0, 0, 0))
    S = 2; ov = Image.new("RGBA", (W * S, H * S), (0, 0, 0, 0)); dr = ImageDraw.Draw(ov)
    lw = max(2, round(0.0045 * W * S))
    for s in n["drawing"].get("strokes", []):
        P = [(x * W * S, y * H * S) for x, y in s.get("p", [])]; col = hexc(s.get("c")) + (255,)
        if not P: continue
        if s.get("k") == "arrow" and len(P) > 1:
            a0, b = P[0], P[-1]; dr.line([a0, b], fill=col, width=lw)
            ang = math.atan2(b[1] - a0[1], b[0] - a0[0]); L = lw * 4.5
            dr.polygon([b, (b[0] - L * math.cos(ang - .45), b[1] - L * math.sin(ang - .45)), (b[0] - L * math.cos(ang + .45), b[1] - L * math.sin(ang + .45))], fill=col)
        elif len(P) == 1: dr.ellipse([P[0][0] - lw / 2, P[0][1] - lw / 2, P[0][0] + lw / 2, P[0][1] + lw / 2], fill=col)
        else:
            dr.line(P, fill=col, width=lw, joint="curve")
            for p in (P[0], P[-1]): dr.ellipse([p[0] - lw / 2, p[1] - lw / 2, p[0] + lw / 2, p[1] + lw / 2], fill=col)
    ov = ov.resize((W, H), Image.LANCZOS)
    sh = ov.split()[3].filter(ImageFilter.GaussianBlur(2)).point(lambda v: int(v * 0.45))
    im = im.convert("RGBA"); im.alpha_composite(Image.merge("RGBA", (*[Image.new("L", (W, H), 0)] * 3, sh))); im.alpha_composite(ov)
    p = os.path.join(out, f"{n['id']}.png"); im.convert("RGB").save(p); n_out += 1
    print(f"{n['id']}\t{int(t // 60)}:{t % 60:05.2f}\t{p}\t{n.get('text', '')}")
if not n_out: print("no open notes with drawings")
