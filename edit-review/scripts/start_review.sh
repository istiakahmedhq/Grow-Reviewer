#!/bin/bash
# start_review.sh [project-id] [--no-open] [--launcher]
# Start the Edit Review app (if it isn't already running) and open it in the browser.
# Everything stays on this computer: http://localhost:4190 ; reviews are kept in ~/edit-review/projects
#   --no-open    don't open the default browser (Claude shows the app in its own browser pane; register_review.py uses this)
#   --launcher   also put "Edit Review.command" on the Desktop: a double-click starts Edit Review and opens it (only when asked)
HERE="$(cd "$(dirname "$0")" && pwd)"; APP="$(cd "$HERE/../app" && pwd)/server.js"; POINTER="$(sed -n 's/.*"path" *: *"\([^"]*\)".*/\1/p' "$HOME/.grow-reviewer/workspace.json" 2>/dev/null | head -1)"; HOME_DIR="${REVIEW_HOME:-${POINTER:-$HOME/edit-review}}"; PORT="${PORT:-4190}"
# Node from Homebrew, Volta, nvm (the newest version), fnm, asdf or a copy unpacked in the home folder (~/node*/bin):
# a double-clicked launcher is a bare shell that loads none of them
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH"
if ! command -v node >/dev/null; then
  for d in "$HOME/.volta/bin" $(ls -d "$HOME"/.nvm/versions/node/*/bin 2>/dev/null | sort -V | tail -1) "$HOME/.fnm/aliases/default/bin" "$HOME/.asdf/shims" "$HOME/.local/bin" $(ls -d "$HOME"/node*/bin 2>/dev/null); do
    [ -x "$d/node" ] && { export PATH="$d:$PATH"; break; }
  done
fi
OPEN=1; PROJ=""; LAUNCHER=0
for a in "$@"; do case "$a" in --no-open) OPEN=0;; --launcher) LAUNCHER=1;; *) PROJ="$a";; esac; done
mkdir -p "$HOME_DIR/projects"
if ! command -v node >/dev/null; then echo "Node.js isn't installed. Install Node.js 22 or newer: brew install node  (or from https://nodejs.org)"; exit 1; fi
# Edit Review is what answers on the port: /api/status is JSON with "claude" (and no other app's name) and /api/projects a list.
# Any other answer (an error page, a 404, another app) is not it.
is_review() {
  curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/status" 2>/dev/null | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{let ok=false;try{const j=JSON.parse(s);ok=!!j&&typeof j==="object"&&"claude" in j&&(!("app" in j)||j.app==="edit-review")}catch{}process.exit(ok?0:1)})' &&
  curl -fsS --max-time 2 "http://127.0.0.1:$PORT/api/projects" 2>/dev/null | head -c 1 | grep -q '\['
}
if ! is_review; then
  L=$(lsof -nP -iTCP:"$PORT" -sTCP:LISTEN -t 2>/dev/null | head -1)
  if [ -n "$L" ]; then
    sleep 2; is_review || {                                   # it may only be starting: ask once more, then say who has the port
      WHO=$(ps -o comm= -p "$L" 2>/dev/null | sed 's#.*/##')
      echo "Port $PORT is already used by another app${WHO:+ ($WHO)}, so Edit Review can't start there."
      echo "Quit that app, or start Edit Review on a free port: PORT=$((PORT + 1)) bash \"$HERE/start_review.sh\""; exit 1; }
  else
    REVIEW_HOME="$HOME_DIR" PORT="$PORT" nohup node "$APP" >> "$HOME_DIR/server.log" 2>&1 &
    for i in $(seq 1 30); do is_review && break; sleep 0.2; done
  fi
fi
is_review || { echo "Edit Review didn't start. See $HOME_DIR/server.log"; exit 1; }

# the Desktop launcher, only when asked
if [ "$LAUNCHER" = 1 ]; then
  D="$HOME/Desktop"; LF="$D/Edit Review.command"
  if [ -e "$LF" ]; then echo "The Desktop launcher is already there: $LF"
  elif [ -d "$D" ] && { printf '#!/bin/bash\n# Opens Edit Review. Made on this Mac by the edit-review skill.\nbash "%s"\n' "$HERE/start_review.sh" > "$LF"; } 2>/dev/null && chmod +x "$LF" 2>/dev/null; then
    echo "Made \"Edit Review.command\" on your Desktop: double-click it to start Edit Review and open it in your browser."
  else
    rm -f "$LF" 2>/dev/null
    echo "Couldn't make the Desktop launcher (macOS didn't allow access to the Desktop folder). Nothing else is affected."
  fi
fi

[ "$OPEN" = 1 ] && open "http://localhost:$PORT/v2/${PROJ:+#$PROJ}"
echo "Edit Review is running: http://localhost:$PORT"
