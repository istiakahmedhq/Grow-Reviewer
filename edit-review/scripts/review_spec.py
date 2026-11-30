#!/usr/bin/env python3
"""review_spec.py [--home <review app folder>]   Prints, as JSON, how Claude must make the review PREVIEW: the settings chosen in the app
(Grow Reviewer > Settings, kept in ~/edit-review/settings.json), with the exact ffmpeg pieces. Claude reads this itself every time: the creator
never has to say "720p" or "low quality" in a prompt. Defaults when nothing is set: short edge 720, 3 Mbps, H.264, AAC 128k."""
import json, os, sys
def default_home():
    """The review workspace: $REVIEW_HOME, else the folder the creator chose in Grow Reviewer (~/.grow-reviewer/workspace.json), else ~/edit-review."""
    h = os.environ.get("REVIEW_HOME")
    if h: return os.path.expanduser(h)
    try:
        p = json.load(open(os.path.expanduser("~/.grow-reviewer/workspace.json"))).get("path")
        if isinstance(p, str) and p: return os.path.expanduser(p)
    except Exception: pass
    return os.path.expanduser("~/edit-review")
home = os.path.expanduser(sys.argv[sys.argv.index("--home") + 1]) if "--home" in sys.argv else default_home()
s = {}
try: s = json.load(open(os.path.join(home, "settings.json")))
except Exception: pass
edge = int(s.get("previewShortEdge")) if str(s.get("previewShortEdge", "")).isdigit() and int(s["previewShortEdge"]) in (360, 480, 540, 720, 1080) else 720
try: mbps = float(s.get("previewMbps")); mbps = mbps if 1 <= mbps <= 20 else 3.0
except Exception: mbps = 3.0
m = f"{mbps:g}M"
print(json.dumps(dict(
    shortEdge=edge, videoMbps=mbps, audio="aac 128k", codec="h264", sameFrameRateAsTheEdit=True,
    sizes={"landscape 16:9": f"{round(edge * 16 / 9 / 2) * 2}x{edge}", "vertical 9:16": f"{edge}x{round(edge * 16 / 9 / 2) * 2}", "4:5": f"{edge}x{round(edge * 5 / 4 / 2) * 2}", "square": f"{edge}x{edge}"},
    ffmpegPreviewArgs=["-c:v", "libx264", "-b:v", m, "-maxrate", f"{round(mbps * 1.5, 1):g}M", "-bufsize", f"{round(mbps * 3, 1):g}M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "128k", "-movflags", "+faststart"],
    scaleFilter=f"scale='if(gt(iw,ih),-2,{edge})':'if(gt(iw,ih),{edge},-2)'",
    note="The short edge of the picture equals shortEdge. The final render is NEVER done at this quality: only after the creator approves in the app.",
), indent=1))
