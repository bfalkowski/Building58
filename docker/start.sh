#!/bin/sh
# Starts a room in the container (Dockerfile). On the first start it copies the image's Building58
# folder, with its git history, into the Building58 volume, so the relay can update itself there.
# Later starts run whatever that volume holds, so a new image does not undo an Update.
set -eu

APP=/home/node/building58
SEED=/opt/building58
STATE=/home/node/.office-world

# As root (the image's default since sessions got their own user, relay/session-user.ts): set who owns
# what, then start this script again as node, keeping only the capabilities the relay needs to reach the
# sessions' files and to start sessions as their user: read and write any file, change a file's owner,
# switch user and group, and signal a session's processes. A session gets none of them (setpriv in
# relay/session-user.ts). The relay's code, state and keys stay node's: the state folder can be passed
# through (711) but not listed, and its files are 600. The sessions' places belong to the session user:
# the repos, the checkouts, the PM's and the Lead's notes, the seats and Claude Code's folder. The first
# start after the change gives the repos and the checkouts to the session user, once (it may take a minute),
# except the checkouts of the relay's own folder, which stay node's, as its git folder is.
# Code from before the session user (no relay/session-user.ts in the code folder, or in the image's copy on
# a first start) does not start sessions as their user, and its sessions would inherit those capabilities.
# So it runs as before: as node with no capabilities and no session user, and nothing changes owner. Once
# an Update brings the new code, the next start of the container turns the session user on.
CODE="$APP"; [ -e "$APP/.git" ] || CODE="$SEED"
if [ "$(id -u)" = 0 ] && [ ! -e "$CODE/relay/session-user.ts" ]; then
  echo "The code in $APP is from before the session user: sessions run as node. Restart the container after an Update to turn it on."
  unset ROOM_SESSION_USER ROOM_SESSION_UID ROOM_SESSION_GID ROOM_SESSION_HOME ROOM_SHARED_DIR
  export HOME=/home/node USER=node LOGNAME=node
  exec setpriv --reuid=node --regid=node --init-groups --inh-caps=-all --ambient-caps=-all -- "$0" "$@"
fi
if [ "$(id -u)" = 0 ]; then
  U="${ROOM_SESSION_USER:-session}"
  install -d -o node -g node -m 0711 "$STATE"
  chmod 0711 "$STATE"
  for d in worktrees pm-notes lead-notes seats; do install -d -o "$U" -g "$U" -m 0755 "$STATE/$d"; done
  if [ ! -e "$STATE/.sessions-own-their-places" ]; then
    echo "Giving the repos and the checkouts to the session user ($U)."
    chown -R "$U:$U" /home/node/repos "$STATE/worktrees" "$STATE/pm-notes" "$STATE/lead-notes" "$STATE/seats"
    if [ -d "$STATE/worktrees/building58" ]; then chown -R node:node "$STATE/worktrees/building58"; fi
    if [ -d "$APP" ]; then chmod -R go-w "$APP"; fi
    touch "$STATE/.sessions-own-their-places"
    chown node:node "$STATE/.sessions-own-their-places"
    chmod 0600 "$STATE/.sessions-own-their-places"
  fi
  chown -R "$U:$U" "${CLAUDE_CONFIG_DIR:-/home/node/.claude}"
  chown node:node /home/node /home/node/building58 /home/node/shared /home/node/.config /home/node/.config/gh /home/node/egress 2>/dev/null || true
  chmod 0711 /home/node
  CAPS=+chown,+dac_override,+fowner,+setuid,+setgid,+kill
  export HOME=/home/node USER=node LOGNAME=node
  exec setpriv --reuid=node --regid=node --init-groups --inh-caps="$CAPS" --ambient-caps="$CAPS" -- "$0" "$@"
fi

if [ ! -e "$APP/.git" ]; then
  if [ ! -d "$SEED/.git" ]; then
    echo "The image has no git history in $SEED. Build it from a clone of the repo, not from a git worktree." >&2
    exit 1
  fi
  cp -a "$SEED/." "$APP/"
  git -C "$APP" remote set-url origin "${BUILDING58_REPO:-https://github.com/bfalkowski/Building58.git}"
  # An image built from a release tag holds no branch, and Update works only on main. A release is a
  # commit of main, so start main there, following origin's main.
  if ! git -C "$APP" symbolic-ref -q HEAD >/dev/null; then git -C "$APP" checkout -q -B main; fi
  git -C "$APP" config branch.main.remote origin
  git -C "$APP" config branch.main.merge refs/heads/main
  echo "Copied Building58 into $APP."
fi

if [ -z "${RELAY_KEY:-}" ]; then
  echo "Set RELAY_KEY in .env. The room page needs it." >&2
  exit 1
fi
if [ "${#RELAY_KEY}" -lt 24 ]; then
  echo "RELAY_KEY in .env has ${#RELAY_KEY} characters. Use a key of 24 or more, so a web page cannot guess it: openssl rand -hex 16" >&2
  exit 1
fi

cd "$APP"
# With a GitHub App, gh reads the App's token from its hosts.yml, which is renewed. A GH_TOKEN would win over it.
if [ -n "${GITHUB_APP_ID:-}" ]; then unset GH_TOKEN GITHUB_TOKEN; fi
bun relay/container-setup.ts
# The room's own sessions report with their own token, so the hooks need no key. Every session can
# read ~/.claude/settings.json, so the real key stays out of it, and the hooks get a placeholder.
env -u RELAY_KEY OFFICE_RELAY_KEY=sessions-use-their-token bun relay/office-hook.ts --install >/dev/null
# The setup and the hooks above wrote Claude Code's folder as node: give it back to the session user.
if [ -n "${ROOM_SESSION_USER:-}" ] && [ "$(id -u)" != 0 ]; then chown -R "$ROOM_SESSION_USER:$ROOM_SESSION_USER" "${CLAUDE_CONFIG_DIR:-/home/node/.claude}"; fi
exec bun relay/container-forward.ts
