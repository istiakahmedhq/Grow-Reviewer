#!/bin/bash
# Edit Review uninstaller (macOS)
#   bash uninstall.sh              stop the app and remove the skill (your reviews in ~/edit-review are KEPT)
#   bash uninstall.sh --all        also delete ~/edit-review (all reviews and notes) - asks first
set -u
PORT="${PORT:-4190}"
PID=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | head -1)
if [ -n "$PID" ] && ps -o command= -p "$PID" | grep -q "edit-review/app/server.js"; then kill "$PID" && echo "Stopped the Edit Review app."; fi
if [ -d "$HOME/.claude/skills/edit-review" ]; then
  BK="$HOME/.claude/skill-backups/edit-review-removed-$(date +%Y%m%d-%H%M%S)"
  mkdir -p "$(dirname "$BK")" && mv "$HOME/.claude/skills/edit-review" "$BK" && echo "Removed the skill (a copy is kept in $BK)."
fi
rm -f "$HOME/Desktop/Edit Review.command" 2>/dev/null
if [ "${1:-}" = "--all" ] && [ -d "$HOME/edit-review" ]; then
  read -r -p "Delete ALL reviews and notes in ~/edit-review? This can't be undone. [y/N] " r
  [[ "$r" =~ ^[Yy] ]] && rm -rf "$HOME/edit-review" && echo "Deleted ~/edit-review."
fi
echo "Done. ~/video-tools/.venv was left in place (other editing tools may use it)."
