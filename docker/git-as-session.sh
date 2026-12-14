#!/bin/sh
# The relay's git in the container: the Dockerfile puts this first on PATH as git. git runs as whoever
# owns the place it works in. In the sessions' places (ROOM_SESSION_AREAS: the repos and the checkouts),
# a place that belongs to the session user gets git as that user (relay/session-user.ts), so what git
# writes there stays the sessions' to change. Anywhere else, in a checkout of the relay's own folder, and
# for the session user itself, it is plain git. The place is git's folder (the current folder, -C,
# --git-dir or --work-tree), and for clone and init also the new folder; one that does not exist yet counts as its
# nearest existing parent.
REAL="${GIT_REAL:-/usr/bin/git}"
U="${ROOM_SESSION_USER:-}"
if [ -z "$U" ] || [ "$(id -un)" = "$U" ]; then exec "$REAL" "$@"; fi
UID_S="${ROOM_SESSION_UID:-$(id -u "$U" 2>/dev/null)}"
AREAS="${ROOM_SESSION_AREAS:-/home/node/repos:/home/node/.office-world/worktrees}"
here=$(pwd -P)
abs() { case "$1" in /*) printf '%s' "$1";; *) printf '%s/%s' "$2" "$1";; esac; }
theirs() {
  p="$1"
  old_ifs=$IFS; IFS=:; inside=0
  for a in $AREAS; do case "$p" in "$a"|"$a"/*) inside=1;; esac; done
  IFS=$old_ifs
  [ "$inside" = 1 ] || return 1
  while [ ! -e "$p" ] && [ "$p" != / ]; do p=$(dirname "$p"); done
  [ "$(ls -nd "$p" | awk '{print $3}')" = "$UID_S" ]
}
hit=0
dir="$here"
prev=""
sub=""
for arg in "$@"; do
  if [ -z "$sub" ]; then
    case "$prev" in -C) dir=$(abs "$arg" "$dir"); prev=""; continue;; -c) prev=""; continue;; esac
    case "$arg" in
      --git-dir=*|--work-tree=*) theirs "$(abs "${arg#*=}" "$dir")" && hit=1;;
      -*) ;;
      *) sub="$arg";;
    esac
  elif [ "$sub" = clone ] || [ "$sub" = init ]; then
    case "$arg" in -*) ;; *) theirs "$(abs "$arg" "$dir")" && hit=1;; esac
  fi
  prev="$arg"
done
theirs "$dir" && hit=1
if [ "$hit" = 1 ]; then
  exec setpriv --reuid="$U" --regid="$U" --init-groups --inh-caps=-all --ambient-caps=-all --no-new-privs -- "$REAL" "$@"
fi
exec "$REAL" "$@"
