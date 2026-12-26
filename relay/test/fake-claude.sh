#!/bin/bash
# Stands in for `claude`: says it started, draws a prompt, and echoes each line typed into it.
# With FAKE_CLAUDE_FAIL_RESUME set, --resume fails at once, as a real one with no transcript would.
if [ -n "$FAKE_CLAUDE_FAIL_RESUME" ] && [ "$1" = "--resume" ]; then echo "No conversation found with session ID: $2"; exit 1; fi
# `claude --version` answers a version and ends, and writes no line of its own below, as the relay asks for it when a session starts (relay/claude-version.ts).
if [ "$1" = "--version" ]; then echo "2.1.330 (Claude Code)"; exit 0; fi
# Its id ($2 after --session-id or --resume), pid and ticket token go to a file in the relay's home, so a
# test finds the token without looking at other processes (sessionTokens in relay/test/helpers.ts).
echo "$2 $$ $OFFICE_TICKET_TOKEN" >> "$HOME/.fake-claude-tokens"
echo "$2 ${GH_CONFIG_DIR:-none}" >> "$HOME/.fake-claude-gh"
echo "fake claude $*"
echo "start folder: $PWD"
echo "child session: ${CLAUDE_CODE_CHILD_SESSION:-none}"
echo "office channel: ${OFFICE_CHANNEL:-none}"
echo "office panel channel: ${OFFICE_PANEL_CHANNEL:-none}"
echo "office hook url: ${OFFICE_HOOK_URL:-none}"
echo "office play: ${OFFICE_PLAY:-none}"
# With FAKE_CLAUDE_TRUST set, it asks whether to trust the folder, as a real one does in a new folder.
# With FAKE_CLAUDE_TRUST=arrow it also waits for the answer. Like a real one, its first choice is No, so
# Enter alone ends it, and Down, then Enter, picks Yes. It then draws a line as long as a real one's
# welcome box, so the question is far back on screen (AFTER_TRUST in relay/terminal.ts).
if [ -n "$FAKE_CLAUDE_TRUST" ]; then echo "Do you trust the files in this folder?"; fi
if [ "$FAKE_CLAUDE_TRUST" = "arrow" ]; then
  IFS= read -r answer
  case "$answer" in *$'\e[B'*) echo "folder accepted"; printf '=%.0s' $(seq 450); echo;; *) echo "folder refused, exiting"; exit 0;; esac
fi
# With FAKE_CLAUDE_MENU=known it shows Claude Code's own auto mode prompt before its prompt, and waits for a
# key: 3 dismisses it (it says MENU-ANSWER[3] and draws its prompt), anything else leaves it open. With
# =stubborn it takes no key but Esc (MENU-ANSWER[esc]), and says nothing for 3, as a menu that only moves its
# cursor. With =stuck no key closes it. With =quoted it only prints the words of the prompt, as a Dev reading
# this code does. With =unknown it shows a menu of its own, which no key closes but Esc (MENU-ANSWER[esc]).
# Like a real one, it draws no echo of the keys while a menu is open, and it erases the menu when it closes.
if [ "$FAKE_CLAUDE_MENU" = "quoted" ]; then
  echo "The prompt says: Teach auto mode about your environment?"
elif [ -n "$FAKE_CLAUDE_MENU" ]; then
  stty -icanon -echo min 1 time 0 2>/dev/null
  if [ "$FAKE_CLAUDE_MENU" = "unknown" ]; then
    printf 'Which database should the Dev migrate first?\n\xe2\x9d\xaf 1. Orders\n  2. Customers\n  3. Both\nEnter to confirm \xc2\xb7 Esc to cancel\n'
  else
    printf 'Teach auto mode about your environment?\n\xe2\x9d\xaf 1. Yes\n  2. Not now\n  3. Don'"'"'t show again\n'
  fi
  while IFS= read -r -n 1 key; do
    case "$FAKE_CLAUDE_MENU:$key" in known:3) menu_closed=3; break;; unknown:$'\e'|stubborn:$'\e') menu_closed=esc; break;; esac
  done
  if [ -n "$menu_closed" ]; then
    if [ "$FAKE_CLAUDE_MENU" = "unknown" ]; then printf '\e[5A\e[J'; else printf '\e[4A\e[J'; fi
    echo "MENU-ANSWER[$menu_closed]"
  fi
  stty echo 2>/dev/null
fi
# With FAKE_CLAUDE_SLOW_START=<seconds>, it takes that long to draw its prompt, as a real one can on a
# busy computer. Keys typed before then are lost, as a real one loses them, and it says EARLY[...] so a
# test can see that something was typed too soon.
if [ -n "$FAKE_CLAUDE_SLOW_START" ]; then
  stty -icanon min 1 time 0 2>/dev/null
  sleep "$FAKE_CLAUDE_SLOW_START"
  early=''; piece=''
  while IFS= read -r -t 1 -n 4096 piece; do early="$early$piece"; piece=''; done
  early="$early$piece"  # a newer bash keeps what came before the time ran out, with no newline
  [ -n "$early" ] && echo "EARLY[$early]"
fi
# It draws its prompt again after each line it echoes, as a real one does after each turn and keeps it in view. The
# relay reads the prompt sign from the rows in view (relay/screen.ts), so a prompt drawn once at start would scroll away.
# With FAKE_CLAUDE_NO_PROMPT set, it draws no prompt at start, as a relay that took a real one back after a
# restart can keep only its status line. Like a real one, it draws its prompt when the terminal is resized,
# and says REDRAWN so a test can count the redraws. It waits for its sleep with wait, so a resize runs the trap at
# once: a sleep in the foreground holds the trap until it ends, and two resizes in that time ran it once.
if [ -n "$FAKE_CLAUDE_NO_PROMPT" ]; then
  ( trap 'printf "REDRAWN\n\xe2\x9d\xaf \n"' WINCH; while kill -0 $$ 2>/dev/null; do sleep 0.2 & wait $!; done ) &
else
  printf '\xe2\x9d\xaf \n'
fi
# With FAKE_CLAUDE_SLOW_EXIT=<seconds>, it takes that long to end once the relay hangs it up, so a test
# can see a session that is stopped but still ending. A value that is not a number means one second.
# While it ends it ignores more hang-ups and SIGTERM. The relay sends SIGTERM to pty-bridge.py 1.5
# seconds after the hang-up (stop in relay/terminal.ts), and the bridge then hangs it up again. Without
# this, that second hang-up would start the wait over.
if [ -n "$FAKE_CLAUDE_SLOW_EXIT" ]; then
  slow_exit=1; [[ "$FAKE_CLAUDE_SLOW_EXIT" =~ ^[0-9]+(\.[0-9]+)?$ ]] && slow_exit=$FAKE_CLAUDE_SLOW_EXIT
  trap 'trap "" HUP TERM; sleep "$slow_exit"; exit 0' HUP
fi
# /job starts a background job as the Bash tool does: a shell run with -c that sources Claude Code's shell
# snapshot, here around a sleep of 60 seconds (relay/jobs.ts). /nojob ends it. /helper starts a child that
# is not a job, as Claude Code's caffeinate is.
job=''
# It reads keys raw, so the terminal's own 1024-byte line limit cuts nothing: only the rule below does.
# Ctrl+U still clears what was typed so far, as the relay expects when it takes text back out.
stty -icanon min 1 time 0 2>/dev/null
# A paste comes in marked (ESC[200~ ... ESC[201~). Like a real one, it drops the marks and keeps the
# text, and it says PASTED before the line so a test can tell a paste from typed keys.
# /exit quits with 0, as a real one does.
# /spin draws a spinner line every 200 ms from then on, as a real one does while it thinks, and sends no
# hook, so a test can see a session whose output moves while its hooks are silent. /still stops it, and so
# does the end of this script.
# With FAKE_CLAUDE_DROP_ENTER=first, it ignores the first Enter after a paste, as a real one can while it
# still takes the paste in: the text stays in its box, drawn again, and the next Enter sends it. With
# FAKE_CLAUDE_DROP_ENTER=all, it ignores every Enter after a paste, so the text is never sent.
spin=''; held=''; dropped=''
while IFS= read -r line; do
  line="$held$line"; held=''
  line="${line##*$'\x15'}"; how=''
  case "$line" in *$'\e[200~'*) how='PASTED '; line="${line//$'\e[200~'/}"; line="${line//$'\e[201~'/}";; esac
  # Keys that are not a paste come in about 1024 bytes at a time, and a real one keeps only the last
  # piece (T-34), so this one does too.
  if [ -z "$how" ]; then
    bytes=$(printf %s "$line" | wc -c | tr -d ' ')
    if [ "$bytes" -gt 1024 ]; then last=$((bytes % 1024)); [ "$last" -eq 0 ] && last=1024; line=$(printf %s "$line" | tail -c "$last"); fi
  fi
  if [ -n "$how" ] && { [ "$FAKE_CLAUDE_DROP_ENTER" = "all" ] || { [ "$FAKE_CLAUDE_DROP_ENTER" = "first" ] && [ -z "$dropped" ]; }; }; then
    dropped=1; held=$'\e[200~'"$line"$'\e[201~'
    printf '\xe2\x9d\xaf %s\n' "$line"; continue
  fi
  echo "${how}GOT[$line]"; [ "$line" = "/exit" ] && exit 0
  printf '\xe2\x9d\xaf \n'
  if [ "$line" = "/still" ] && [ -n "$spin" ]; then kill "$spin" 2>/dev/null; spin=''; fi
  if [ "$line" = "/job" ] && [ -z "$job" ]; then
    bash -c 'source "$HOME/.claude/shell-snapshots/snapshot-bash-fake.sh" 2>/dev/null || true; sleep 60; :' &
    job=$!
  fi
  if [ "$line" = "/nojob" ] && [ -n "$job" ]; then pkill -P "$job" 2>/dev/null; kill "$job" 2>/dev/null; job=''; fi
  # /slept prints what a real one says when the computer slept in its turn.
  if [ "$line" = "/spew" ]; then awk 'BEGIN { for (i = 0; i < 3000; i++) printf "spew %d %0100d\r\n", i, 0; print "SPEW-END" }'; fi
  # /cls clears the screen and draws the prompt, as a menu does when it closes.
  if [ "$line" = "/cls" ]; then printf '\e[2J\e[H\xe2\x9d\xaf \n'; fi
  if [ "$line" = "/slept" ]; then echo "Your computer went to sleep mid-response"; printf '\xe2\x9d\xaf \n'; fi
  if [ "$line" = "/helper" ]; then sleep 60 & fi
  # /env prints its environment, so a test can see what a session was given.
  if [ "$line" = "/env" ]; then env | sort; echo ENV-END; fi
  # /readall <path>... tries to read each path, as a seat with a shell could, and says what it got.
  case "$line" in /readall\ *) for f in ${line#/readall }; do if c=$(head -c 40 "$f" 2>/dev/null); then echo "READ $f: ok $c"; else echo "READ $f: refused"; fi; done;; esac
  if [ "$line" = "/spin" ] && [ -z "$spin" ]; then
    ( i=0; while kill -0 $$ 2>/dev/null; do printf '\r\xe2\x9c\xbb Thinking\xe2\x80\xa6 (%ss)' $((i / 5)); i=$((i + 1)); sleep 0.2; done ) &
    spin=$!
  fi
done
