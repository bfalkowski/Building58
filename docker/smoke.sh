#!/bin/sh
# Runs the container smoke test in a new container from an image, with the fake claude in place of
# Claude Code: relay/test/container/smoke.ts inside the container as node with the relay's capabilities
# (docker/start.sh), relay/test/container/isolation.ts
# as the session user, a check of the relay's git as node, then relay/test/container/from-host.ts from the
# host, on Bun, through the port the container publishes on 127.0.0.1.
# Usage: docker/smoke.sh [image], default building58:local. SMOKE_PORT picks the port, default 18787.
set -eu
IMAGE="${1:-building58:local}"
PORT="${SMOKE_PORT:-18787}"
KEY="smoke-test-key-for-the-image-$$"
NAME="building58-smoke-$$"
HERE=$(cd "$(dirname "$0")/.." && pwd)
VERSION=$(docker run --rm --entrypoint claude "$IMAGE" --version | cut -d' ' -f1)
docker run --rm --entrypoint pg_dump "$IMAGE" --version || { echo "FAIL the image has no pg_dump"; exit 1; }
docker run -d --name "$NAME" \
  -p "127.0.0.1:$PORT:8800" \
  -e PORT="$PORT" \
  -e RELAY_KEY="$KEY" \
  -e CLAUDE_CODE_VERSION="$VERSION" \
  -e ROOM_PLUGINS="$(sed -n 's/^ROOM_PLUGINS=//p' "$HERE/.env.example" | tail -1)" \
  -e CLAUDE_CMD=/home/node/building58/relay/test/fake-claude.sh \
  "$IMAGE" >/dev/null
status=0
CAPS=+chown,+dac_override,+fowner,+setuid,+setgid,+kill
AS_RELAY="setpriv --reuid=node --regid=node --init-groups --inh-caps=$CAPS --ambient-caps=$CAPS --"
# shellcheck disable=SC2086
docker exec -u root -e HOME=/home/node "$NAME" $AS_RELAY sh -c 'until [ -f /home/node/building58/relay/test/container/smoke.ts ]; do sleep 1; done; bun /home/node/building58/relay/test/container/smoke.ts' || status=$?
# The session user's walls (relay/test/container/isolation.ts), as that user. It cannot list the state
# folder, so node names the files in it.
if [ "$status" -eq 0 ]; then
  FILES=$(docker exec -u node "$NAME" ls -A /home/node/.office-world)
  # shellcheck disable=SC2086
  docker exec -u session -e HOME=/home/session "$NAME" bun /home/node/building58/relay/test/container/isolation.ts $FILES || status=$?
fi
# The relay's git (docker/git-as-session.sh), run as node with the relay's capabilities, as docker/start.sh
# gives them: in the repos, what it writes belongs to the session user; elsewhere, to node.
if [ "$status" -eq 0 ]; then
  # shellcheck disable=SC2086
  docker exec -u root "$NAME" $AS_RELAY sh -c 'cd /home/node && git clone -q /home/node/building58 repos/smoke-git && git -C repos/smoke-git -c user.name=t -c user.email=t@t commit -q --allow-empty -m t && git init -q /home/node/shared/smoke-git && stat -c "%U %n" repos/smoke-git/.git/HEAD repos/smoke-git/.git/index /home/node/shared/smoke-git/.git/HEAD' > "/tmp/$NAME.git" || status=$?
  cat "/tmp/$NAME.git"
  if [ "$(grep -c '^session repos/smoke-git/' "/tmp/$NAME.git")" = 2 ] && grep -qx "node /home/node/shared/smoke-git/.git/HEAD" "/tmp/$NAME.git"; then echo "ok   the relay's git clones and commits as the session user in the repos, and writes as node elsewhere"; else echo "FAIL the relay's git: wrong owner"; status=1; fi
  rm -f "/tmp/$NAME.git"
fi
if [ "$status" -eq 0 ]; then SMOKE_PORT="$PORT" SMOKE_KEY="$KEY" bun "$HERE/relay/test/container/from-host.ts" || status=$?; fi
if [ "$status" -ne 0 ]; then echo "The container said:"; docker logs "$NAME" 2>&1 | tail -60; fi
docker rm -f "$NAME" >/dev/null
exit "$status"
