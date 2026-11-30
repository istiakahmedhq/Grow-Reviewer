#!/bin/bash
# Edit Review installer  (macOS)
#
#   bash install.sh            install / update, then run a self-test with a demo video
#   bash install.sh --yes      same, and install missing tools (Node, ffmpeg) with Homebrew without asking
#   bash install.sh --check    only check what is installed; change nothing
#
# What it does:
#   1. checks macOS, Python 3, Node.js 22+, ffmpeg/ffprobe (offers to install missing ones with Homebrew)
#   2. copies the edit-review skill to ~/.claude/skills/edit-review  (an existing copy is backed up first)
#   3. makes ~/video-tools/.venv with Pillow (used to show pen drawings from review notes)
#   4. starts the app on http://localhost:4190 and registers a demo review to prove it all works
# Everything stays on this computer. Reviews are kept in ~/edit-review/projects.

set -u
KIT="$(cd "$(dirname "$0")" && pwd)"
SKILL_SRC="$KIT/edit-review"
SKILL_DST="$HOME/.claude/skills/edit-review"
VENV="$HOME/video-tools/.venv"
PORT="${PORT:-4190}"
YES=0; CHECK=0
for a in "$@"; do case "$a" in --yes|-y) YES=1;; --check) CHECK=1;; esac; done
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"

ok()   { printf "  \033[32m✓\033[0m %s\n" "$1"; }
bad()  { printf "  \033[31m✗\033[0m %s\n" "$1"; }
info() { printf "\n\033[1m%s\033[0m\n" "$1"; }
ask()  { [ "$YES" = 1 ] && return 0; [ -t 0 ] || return 1; read -r -p "  $1 [y/N] " r; [[ "$r" =~ ^[Yy] ]]; }

info "Edit Review installer"
[ "$(uname)" = "Darwin" ] || { bad "This installer is for macOS."; exit 1; }
ok "macOS $(sw_vers -productVersion)"
[ -f "$SKILL_SRC/SKILL.md" ] && [ -f "$SKILL_SRC/app/server.js" ] || { bad "The edit-review folder is missing next to install.sh. Copy the whole 'Edit Review Installer' folder."; exit 1; }

# ---------------------------------------------------------------- 1. requirements
info "1/4  Checking requirements"
MISSING=()
if command -v python3 >/dev/null; then ok "Python $(python3 -c 'import sys;print(sys.version.split()[0])')"; else bad "Python 3 not found"; MISSING+=(python); fi

NODE_OK=0
if command -v node >/dev/null; then
  NV=$(node -v | sed 's/v//; s/\..*//')
  if [ "$NV" -ge 22 ] 2>/dev/null; then ok "Node.js $(node -v)"; NODE_OK=1; else bad "Node.js $(node -v) is too old (need 22 or newer)"; MISSING+=(node); fi
else bad "Node.js not found (need 22 or newer)"; MISSING+=(node); fi

if command -v ffmpeg >/dev/null && command -v ffprobe >/dev/null; then ok "ffmpeg $(ffmpeg -version | head -1 | awk '{print $3}')"; else bad "ffmpeg / ffprobe not found"; MISSING+=(ffmpeg); fi

if [ "${#MISSING[@]}" -gt 0 ]; then
  if [ "$CHECK" = 1 ]; then info "Missing: ${MISSING[*]}  (run 'bash install.sh' to install)"; exit 1; fi
  if ! command -v brew >/dev/null; then
    bad "Homebrew isn't installed, so the missing tools can't be installed automatically."
    echo "     Install Homebrew from https://brew.sh , then run this installer again."
    echo "     Or install them yourself: Node.js 22+ (https://nodejs.org), ffmpeg, Python 3."
    exit 1
  fi
  for m in "${MISSING[@]}"; do
    case "$m" in
      node)   pkg=node;;
      ffmpeg) pkg=ffmpeg;;
      python) pkg=python;;
    esac
    if ask "Install $pkg with Homebrew now?"; then
      brew install "$pkg" || { bad "brew install $pkg failed"; exit 1; }
      ok "$pkg installed"
    else
      bad "$pkg is needed. Install it, then run this installer again."; exit 1
    fi
  done
fi
[ "$CHECK" = 1 ] && {
  [ -f "$SKILL_DST/SKILL.md" ] && ok "Skill installed at $SKILL_DST" || bad "Skill not installed yet"
  [ -x "$VENV/bin/python" ] && "$VENV/bin/python" -c "import PIL" 2>/dev/null && ok "Pillow ready in $VENV" || bad "Pillow venv not set up"
  exit 0; }

# ---------------------------------------------------------------- 2. skill
info "2/4  Installing the Edit Review skill for Claude"
mkdir -p "$HOME/.claude/skills"
if [ -d "$SKILL_DST" ]; then
  BK="$HOME/.claude/skill-backups/edit-review-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$(dirname "$BK")" && mv "$SKILL_DST" "$BK" && ok "Backed up the existing copy to $BK"
fi
cp -R "$SKILL_SRC" "$SKILL_DST"
chmod +x "$SKILL_DST/scripts/"*.sh "$SKILL_DST/scripts/"*.py 2>/dev/null
xattr -dr com.apple.quarantine "$SKILL_DST" 2>/dev/null
ok "Installed to $SKILL_DST"

# ---------------------------------------------------------------- 3. pillow venv (for pen drawings on notes)
info "3/4  Setting up the drawing helper (Pillow)"
if [ -x "$VENV/bin/python" ] && "$VENV/bin/python" -c "import PIL" 2>/dev/null; then
  ok "Already set up: $VENV"
else
  mkdir -p "$(dirname "$VENV")"
  python3 -m venv "$VENV" && "$VENV/bin/pip" install -q --upgrade pip >/dev/null 2>&1; "$VENV/bin/pip" install -q pillow \
    && ok "Pillow installed in $VENV" \
    || bad "Couldn't install Pillow (no internet?). Reviews still work; only pen drawings on notes can't be previewed. Re-run later."
fi

# ---------------------------------------------------------------- 4. start + self-test
info "4/4  Starting the app and running a self-test"
mkdir -p "$HOME/edit-review/projects"
R="$SKILL_DST/scripts"
if ! bash "$R/start_review.sh" --no-open; then bad "The app didn't start. Look at ~/edit-review/server.log"; exit 1; fi
OUT=$(cd "$KIT/sample" && python3 "$R/register_review.py" --id edit-review-demo --title "Edit Review demo (safe to delete)" \
      --preview demo_preview_720.mp4 --events demo_events.json --words demo_words.json 2>&1 | tail -1)
if echo "$OUT" | grep -q "^registered edit-review-demo"; then
  URL=$(echo "$OUT" | grep -o 'http://[^ ]*')
  ok "Demo review registered: $URL"
  curl -fsS --max-time 3 "http://127.0.0.1:$PORT/api/projects" | grep -q "edit-review-demo" && ok "The app lists the demo review" || bad "The app didn't list the demo review"
else
  bad "Self-test failed: $OUT"; exit 1
fi

info "Done. Edit Review is installed."
cat <<EOF
  • App:     http://localhost:$PORT/v2/      (demo: $URL)
  • Skill:   $SKILL_DST
  • Reviews: ~/edit-review/projects
  In Claude Code, edits made from the chat now go through review automatically.
  Open the review any time by asking Claude: "open the review app".
EOF
