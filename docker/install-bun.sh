#!/bin/sh
# Installs Bun, a choice beside Node for running the relay (relay/runtime.js, RELAY_RUNTIME=bun), at one
# pinned version, and refuses a download whose SHA-256 is not the one written here. The Dockerfile and CI
# use it, so both run the same Bun. Node stays: Claude Code and the session host need it.
# Usage: docker/install-bun.sh [folder], default /usr/local/bin. To move to a new version, change VERSION
# and both sums, from the release's SHASUMS256.txt.
set -eu
VERSION=1.4.4
DIR="${1:-/usr/local/bin}"
case "$(uname -m)" in
  x86_64|amd64) ARCH=x64; SUM=bf8ccbfb2b0b80159e0f9a6d15c55317add8077534dbc6130a3edb52fccb395c ;;
  aarch64|arm64) ARCH=aarch64; SUM=baa6bb36f51d6e58561e02bbea825038a9df454f673d6d776e8bbf86f8c7850e ;;
  *) echo "There is no Bun build here for $(uname -m)." >&2; exit 1 ;;
esac
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
curl -fsSLo "$TMP/bun.zip" "https://github.com/oven-sh/bun/releases/download/bun-v$VERSION/bun-linux-$ARCH.zip"
echo "$SUM  $TMP/bun.zip" | sha256sum -c - >/dev/null
python3 -m zipfile -e "$TMP/bun.zip" "$TMP/out"
mkdir -p "$DIR"
install -m 0755 "$TMP/out/bun-linux-$ARCH/bun" "$DIR/bun"
"$DIR/bun" --version
