#!/bin/sh
# Installs Claude Code's native binary at one version, with no npm and no Node, the way its install
# docs check a release: the release's manifest.json must carry a good signature from Anthropic's Claude
# Code release key (fingerprint below), and the binary's SHA-256 must be the one the manifest lists
# for this platform. Anything else stops the install.
# Usage: docker/install-claude-code.sh VERSION [folder], default folder /usr/local/bin. Needs curl, gpg
# and python3. The Dockerfile pins VERSION in CLAUDE_CODE_VERSION.
set -eu
VERSION="${1:?Give the Claude Code version, such as 2.1.330.}"
DIR="${2:-/usr/local/bin}"
REPO=https://downloads.claude.ai/claude-code-releases
KEY=https://downloads.claude.ai/keys/claude-code.asc
FINGERPRINT=31DDDE24DDFAB679F42D7BD2BAA929FF1A7ECACE
case "$(uname -m)" in
  x86_64|amd64) PLATFORM=linux-x64 ;;
  aarch64|arm64) PLATFORM=linux-arm64 ;;
  *) echo "There is no Claude Code build here for $(uname -m)." >&2; exit 1 ;;
esac
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT
export GNUPGHOME="$TMP/gnupg"
mkdir -m 700 "$GNUPGHOME"
curl -fsSLo "$TMP/key.asc" "$KEY"
gpg --batch --quiet --import "$TMP/key.asc"
gpg --batch --with-colons --fingerprint | grep -qx "fpr:::::::::$FINGERPRINT:" || { echo "The release key is not the one with fingerprint $FINGERPRINT." >&2; exit 1; }
curl -fsSLo "$TMP/manifest.json" "$REPO/$VERSION/manifest.json"
curl -fsSLo "$TMP/manifest.json.sig" "$REPO/$VERSION/manifest.json.sig"
gpg --batch --status-fd 1 --verify "$TMP/manifest.json.sig" "$TMP/manifest.json" 2>/dev/null | grep -q "^\[GNUPG:\] VALIDSIG .* $FINGERPRINT\$" || { echo "The manifest for $VERSION has no good signature from $FINGERPRINT." >&2; exit 1; }
SUM=$(python3 -c 'import json, sys; m = json.load(open(sys.argv[1])); print(m.get("version", sys.argv[3]) == sys.argv[3] and m["platforms"][sys.argv[2]]["checksum"] or "")' "$TMP/manifest.json" "$PLATFORM" "$VERSION")
[ -n "$SUM" ] || { echo "The manifest is not for $VERSION." >&2; exit 1; }
curl -fsSLo "$TMP/claude" "$REPO/$VERSION/$PLATFORM/claude"
echo "$SUM  $TMP/claude" | sha256sum -c - >/dev/null
mkdir -p "$DIR"
install -m 0755 "$TMP/claude" "$DIR/claude"
"$DIR/claude" --version
