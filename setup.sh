#!/bin/sh
# Sets up a Building58 room in Docker and starts it: ./setup.sh
# It fills in .env, asking only for what it cannot make itself, then runs docker compose up -d, waits
# until the room is healthy, says what the room found, and opens the room page. Each step that is
# already done is skipped, so it is safe to run again. With no display (a server), it prints each link
# in place of opening it, and before the GitHub App step it prints the ssh -L command to run on your laptop.
#   1. .env from .env.example, readable only by you, with a random RELAY_KEY.
#   2. Claude Code: a token from `claude setup-token`, or a Claude Console API key, pasted once.
#   3. GitHub: the room's own GitHub App (relay/github-app.ts create), then a link to install it. With no
#      Bun 1.4 or later on this computer, the helper runs in a container from the room's image, on the
#      image's own copy of the relay (/opt/building58), with the image's Bun. Images from 0.7 on have Bun, and
#      the helper runs github-app.ts, or github-app.js in an image from before the move. It listens on 127.0.0.1 at
#      SETUP_APP_PORT, 47123 unless you set it.
#   4. ROOM_REPOS: the repos the room works on, as owner/name.
#   5. ROOM_PLUGINS: whether to turn on the plugins the briefs use (plugins.json, held in the image), only on a yes.
#   6. The signed-in address, only on a yes (a no by default, and with no terminal nothing changes). It asks for the public address,
#      the Access team, the audience tag, the owner's email and the tunnel's token, and writes the first four to .env with
#      RELAY_REMOTE=1, and the token alone to .tunnel.env (which only the tunnel service reads, so no other container holds it). It
#      asks whether the owner may use the whole room (RELAY_REMOTE_FULL), a no by default. One empty answer stops it, and nothing is
#      written. On a yes, docker compose starts the tunnel service (profile tunnel), which dials out and opens no port. At the end it
#      asks the address with no sign-in: done only when Cloudflare or the room refuses (401, 403, or a redirect to Cloudflare's
#      sign-in). If the room answers, or the answer is not clear, it turns the tunnel off and removes .tunnel.env; if docker cannot stop it, it says so and keeps the file. The token is never
#      printed. A no on a later run turns the tunnel off, sets RELAY_REMOTE=0 and removes .tunnel.env.
set -eu
cd "$(dirname "$0")"
ENV=.env
TUNNEL_ENV=.tunnel.env
HELPER=building58-setup-app
APP_PORT=${SETUP_APP_PORT:-47123}
cleanup() { stty echo 2>/dev/null || true; docker rm -f "$HELPER" >/dev/null 2>&1 || true; }
trap cleanup EXIT
trap 'cleanup; exit 130' INT TERM
trap 'cleanup; exit 129' HUP

say() { printf '%s\n' "$*"; }
stop() { printf '%s\n' "$*" >&2; exit 1; }
get() { [ -f "$ENV" ] && sed -n "s/^$1=//p" "$ENV" | tail -1 || true; }
put() {
  file=${3:-$ENV}
  tmp="$file.tmp.$$"
  if grep -q "^$1=" "$file" 2>/dev/null; then
    awk -v k="$1" -v v="$2" 'index($0, k "=") == 1 { print k "=" v; next } { print }' "$file" > "$tmp"
  else
    if [ -f "$file" ]; then cp "$file" "$tmp"; else (umask 077; : > "$tmp"); fi
    printf '%s=%s\n' "$1" "$2" >> "$tmp"
  fi
  chmod 600 "$tmp"; mv "$tmp" "$file"
}
ask() { [ -t 0 ] || stop "$1 is not set in $ENV, and there is no terminal to ask in."; printf '%s ' "$2" >&2; read -r answer; printf '%s' "$answer"; }
secret() { [ -t 0 ] || stop "$1 is not set in $ENV, and there is no terminal to ask in."; printf '%s ' "$2" >&2; stty -echo; read -r answer || true; stty echo; printf '\n' >&2; printf '%s' "$answer"; }
headless() { [ "${SETUP_HEADLESS:-}" = 1 ] && return 0; [ "${SETUP_HEADLESS:-}" = 0 ] && return 1; [ "$(uname -s)" != Darwin ] && [ -z "${DISPLAY:-}" ] && [ -z "${WAYLAND_DISPLAY:-}" ]; }
open_link() {
  if headless; then say "Open this link in your browser: $1"; return 0; fi
  if command -v open >/dev/null 2>&1; then open "$1"; elif command -v xdg-open >/dev/null 2>&1; then xdg-open "$1" >/dev/null 2>&1 || true; fi
}

command -v docker >/dev/null 2>&1 || stop "Install Docker first: Docker Desktop, Colima, or Docker Engine on Linux."
command -v curl >/dev/null 2>&1 || stop "This needs curl, to check that the room answers. Install curl, then run ./setup.sh again."
docker info >/dev/null 2>&1 || stop "Docker is installed but not running. Start it (for example: colima start), then run ./setup.sh again."
docker compose version >/dev/null 2>&1 || stop "This needs Docker Compose (docker compose)."

if [ ! -f "$ENV" ]; then
  (umask 077; cp .env.example "$ENV")
  put ROOM_PLUGINS ""
  say "Made $ENV from .env.example. Never commit it: git ignores it."
fi
chmod 600 "$ENV"

if [ -z "$(get RELAY_KEY)" ]; then
  put RELAY_KEY "$(od -An -N16 -tx1 /dev/urandom | tr -d ' \n')"
  say "Picked a room key (RELAY_KEY)."
fi

if [ -z "$(get CLAUDE_CODE_OAUTH_TOKEN)$(get ANTHROPIC_API_KEY)$(get CLAUDE_CODE_USE_BEDROCK)$(get CLAUDE_CODE_USE_VERTEX)" ]; then
  say ""
  say "Claude Code needs a sign-in. Either:"
  say "  - a token for your Claude subscription: run 'claude setup-token' in another terminal, or"
  say "  - a Claude Console API key."
  token=$(secret CLAUDE_CODE_OAUTH_TOKEN "Paste it here (it will not show):")
  case "$token" in
    sk-ant-oat*) put CLAUDE_CODE_OAUTH_TOKEN "$token"; say "Saved as CLAUDE_CODE_OAUTH_TOKEN." ;;
    sk-ant-api*) put ANTHROPIC_API_KEY "$token"; say "Saved as ANTHROPIC_API_KEY." ;;
    "") stop "No sign-in given. Run ./setup.sh again when you have one." ;;
    *) stop "That does not look like a Claude token (sk-ant-oat...) or API key (sk-ant-api...). Nothing was saved." ;;
  esac
fi

if [ -z "$(get GITHUB_APP_ID)$(get GH_TOKEN)" ]; then
  say ""
  say "The room acts on GitHub as an app of its own, which reaches only the repos you install it on."
  if headless; then say "Open the link below in your browser: it shows GitHub with the app's settings filled in. Press Create GitHub App there."; else say "Your browser will open GitHub with the app's settings filled in. Press Create GitHub App there."; fi
  if headless; then
    say ""
    say "This computer has no screen. The GitHub step answers on port $APP_PORT here, which your laptop cannot reach yet."
    say "On your laptop, in another terminal, run this and leave it open:"
    say "  ssh -L $APP_PORT:localhost:$APP_PORT $(id -un)@$(hostname -f 2>/dev/null || hostname 2>/dev/null || uname -n)"
    say "Use the name or address you log in to this server with, if it differs. Then open the links below on the laptop."
    ask GITHUB_APP_ID "Press Enter when the tunnel is open." >/dev/null
  else
    ask GITHUB_APP_ID "Press Enter to start." >/dev/null
  fi
  bun_ok=$(bun -e 'const [a, b] = Bun.version.split(".").map(Number); console.log(a > 1 || (a === 1 && b >= 4) ? 1 : 0)' 2>/dev/null || echo 0)
  if [ "$bun_ok" = 1 ] && bun install --frozen-lockfile --silent; then
    bun relay/github-app.ts create --env "$ENV" --port "$APP_PORT" $(headless && echo --no-open)
    install=""
  else
    image="ghcr.io/bfalkowski/building58:$(get BUILDING58_VERSION)"; [ "$image" = "ghcr.io/bfalkowski/building58:" ] && image="ghcr.io/bfalkowski/building58:latest"
    if curl -s -o /dev/null "http://127.0.0.1:$APP_PORT/" 2>/dev/null; then stop "Port $APP_PORT is in use. Free it, or run SETUP_APP_PORT=<another port> ./setup.sh"; fi
    say "No Bun 1.4 or later here, or bun install failed, so the GitHub step runs in a container. Getting $image..."
    docker pull -q "$image" >/dev/null || stop "Could not download $image."
    docker rm -f "$HELPER" >/dev/null 2>&1 || true
    docker create --name "$HELPER" -p "127.0.0.1:$APP_PORT:$APP_PORT" --entrypoint sh "$image" -c 'cd /opt/building58/relay && exec bun "$(ls github-app.ts github-app.js 2>/dev/null | head -n 1)" "$@"' sh create --print --host 0.0.0.0 --port "$APP_PORT" $(headless && echo --no-open) >/dev/null || stop "Could not make the helper container."
    out=$(mktemp)
    docker start -a "$HELPER" > "$out" 2>&1 &
    helper=$!
    for i in $(seq 60); do grep -q '^Opening' "$out" && break; kill -0 "$helper" 2>/dev/null || break; sleep 1; done
    grep -q '^Opening' "$out" || { cat "$out" >&2; rm -f "$out"; stop "The GitHub step did not start (is port $APP_PORT free?)."; }
    open_link "http://localhost:$APP_PORT/"
    headless || say "If no browser opened, open http://localhost:$APP_PORT/"
    wait "$helper" || true
    grep -q '^GITHUB_APP_ID=' "$out" || { cat "$out" >&2; rm -f "$out"; stop "The GitHub App was not made. Run ./setup.sh again."; }
    put GITHUB_APP_ID "$(sed -n 's/^GITHUB_APP_ID=//p' "$out")"
    put GITHUB_APP_PRIVATE_KEY "$(sed -n 's/^GITHUB_APP_PRIVATE_KEY=//p' "$out")"
    install=$(sed -n 's/^GITHUB_APP_INSTALL=//p' "$out")
    rm -f "$out"
    say "Saved the app's id and key in $ENV."
  fi
  [ -z "$(get GITHUB_APP_ID)" ] && stop "The GitHub App was not saved in $ENV. Run ./setup.sh again."
  if [ -n "$install" ]; then open_link "$install"; say "Install it on the repos the room works on: $install"; else say "Install it on the repos the room works on, with the link above, or on the page GitHub showed."; fi
  ask GITHUB_APP_ID "Press Enter when the app is installed." >/dev/null
fi

if [ -z "$(get ROOM_REPOS)" ]; then
  say ""
  repos=$(ask ROOM_REPOS "Which repos should the room work on? owner/name, with spaces between:")
  [ -n "$repos" ] && put ROOM_REPOS "$repos" || say "No repos for now. Add them to ROOM_REPOS in $ENV later."
fi

if [ -z "$(get ROOM_PLUGINS)" ]; then
  plugins=$(sed -n 's/^ROOM_PLUGINS=//p' .env.example | tail -1)
  say ""
  say "The room's briefs name skills from these Claude Code plugins: $plugins"
  say "A plugin is code that every session runs, at the versions pinned in plugins.json. Without them, the briefs go out with no skills."
  if [ -t 0 ]; then
    printf '%s ' "Turn them on in the room at each start (ROOM_PLUGINS)? [y/N]" >&2; read -r answer || answer=""
    case "$answer" in
      y|Y|yes|YES) put ROOM_PLUGINS "$plugins"; say "Saved ROOM_PLUGINS in $ENV." ;;
      *) put ROOM_PLUGINS none; say "No plugins are turned on. Needs you will list the commands to install them. To change this, edit ROOM_PLUGINS in $ENV." ;;
    esac
  else
    say "No terminal to ask in, so no plugins are turned on. Set ROOM_PLUGINS in $ENV to turn them on."
  fi
fi

tunnel_off() { docker compose --profile tunnel rm -sf tunnel >/dev/null 2>&1 && rm -f "$TUNNEL_ENV"; }
STOP_BY_HAND="The tunnel could NOT be stopped, and $TUNNEL_ENV is kept. Run: docker compose --profile tunnel rm -sf tunnel"
tunnel_profile=""
if [ -t 0 ]; then
  say ""
  say "A room on a server can open from a phone through Cloudflare, with a sign-in first. It needs a tunnel and an Access application that you make in Cloudflare."
  printf '%s ' "Turn on the signed-in address (RELAY_REMOTE)? [y/N]" >&2; read -r answer || answer=""
  case "$answer" in
    y|Y|yes|YES)
      remote_url=$(ask RELAY_REMOTE_URL "Public address of the room, https://... (the tunnel's public hostname in Cloudflare Zero Trust, Networks, Tunnels):")
      [ -n "$remote_url" ] || stop "The public address is missing. Nothing was saved and no tunnel was started. Run ./setup.sh again."
      case "$remote_url" in https://*) ;; *) stop "The public address must start with https://. Nothing was saved and no tunnel was started." ;; esac
      remote_team=$(ask RELAY_ACCESS_TEAM "Access team, like myteam.cloudflareaccess.com (Zero Trust, Settings, Custom Pages, team domain):")
      [ -n "$remote_team" ] || stop "The Access team is missing. Nothing was saved and no tunnel was started. Run ./setup.sh again."
      remote_aud=$(ask RELAY_ACCESS_AUD "Audience tag (Zero Trust, Access, Applications, your application, Overview, Application Audience (AUD) Tag):")
      [ -n "$remote_aud" ] || stop "The audience tag is missing. Nothing was saved and no tunnel was started. Run ./setup.sh again."
      remote_email=$(ask RELAY_ACCESS_EMAIL "Owner's email, the one person who may sign in (the one in the Access policy):")
      [ -n "$remote_email" ] || stop "The owner's email is missing. Nothing was saved and no tunnel was started. Run ./setup.sh again."
      remote_token=$(secret TUNNEL_TOKEN "Tunnel token (Zero Trust, Networks, Tunnels, your tunnel, Configure, the token in the install command; it will not show):")
      [ -n "$remote_token" ] || stop "The tunnel's token is missing. Nothing was saved and no tunnel was started. Run ./setup.sh again."
      say ""
      say "Watch only lets the owner look at the room. The whole room lets the owner run commands on this server, from a phone."
      printf '%s ' "Let the owner use the whole room (RELAY_REMOTE_FULL)? [y/N]" >&2; read -r answer || answer=""
      case "$answer" in y|Y|yes|YES) full=1 ;; *) full=0 ;; esac
      put RELAY_REMOTE_URL "${remote_url%/}"
      put RELAY_ACCESS_TEAM "$remote_team"
      put RELAY_ACCESS_AUD "$remote_aud"
      put RELAY_ACCESS_EMAIL "$remote_email"
      put RELAY_REMOTE_FULL "$full"
      put RELAY_REMOTE 1
      put TUNNEL_TOKEN "$remote_token" "$TUNNEL_ENV"
      say "Saved the signed-in address in $ENV and the tunnel's token in $TUNNEL_ENV."
      ;;
    *)
      if [ "$(get RELAY_REMOTE)" = 1 ]; then
        put RELAY_REMOTE 0
        if tunnel_off; then say "The signed-in address is off: RELAY_REMOTE=0, and the tunnel is stopped."; else say "RELAY_REMOTE is 0. $STOP_BY_HAND"; fi
      fi
      ;;
  esac
fi
if [ "$(get RELAY_REMOTE)" = 1 ] && [ -n "$(sed -n 's/^TUNNEL_TOKEN=//p' "$TUNNEL_ENV" 2>/dev/null)" ]; then tunnel_profile="--profile tunnel"; fi

say ""
say "Starting the room..."
docker compose $tunnel_profile up -d
port=$(get ROOM_PORT); port=${port:-8787}
for i in $(seq 180); do curl -fs -o /dev/null "http://127.0.0.1:$port/health" 2>/dev/null && break; sleep 2; done
curl -fs -o /dev/null "http://127.0.0.1:$port/health" || stop "The room did not answer on port $port. See: docker compose logs room"
for i in $(seq 60); do docker compose logs --no-log-prefix room 2>/dev/null | grep -q '^Skills:' && break; sleep 2; done
say ""
docker compose logs --no-log-prefix room 2>/dev/null | grep -E '^(Claude Code|GitHub|Repos|Skills):' || true
link="http://localhost:$port/office/?channel=office&key=$(get RELAY_KEY)"
say ""
say "The room is running. Open it: http://localhost:$port/office/?channel=office&key=<RELAY_KEY in $ENV>"
open_link "$link"
if headless; then say "On a server, reach port $port from your laptop with: ssh -L $port:localhost:$port $(id -un)@$(hostname -f 2>/dev/null || hostname 2>/dev/null || uname -n)"; fi

if [ -n "$tunnel_profile" ]; then
  remote_url=$(get RELAY_REMOTE_URL)
  say ""
  say "Checking $remote_url with no sign-in..."
  verdict=unclear
  for i in $(seq 15); do
    res=$(curl -s -o /dev/null -w '%{http_code} %{redirect_url}' --max-time 10 "$remote_url/" 2>/dev/null || true)
    code=${res%% *}
    case "$code" in
      401|403) verdict=refused; break ;;
      301|302|303|307|308) case "$res" in *cloudflareaccess.com*) verdict=refused; break ;; *) verdict=answered; break ;; esac ;;
      2??) verdict=answered; break ;;
    esac
    sleep 2
  done
  case "$verdict" in
    refused) say "Done. The address asks for a sign-in before it shows the room. Open $remote_url on your phone." ;;
    answered) tunnel_off || stop "The address answered with no sign-in. $STOP_BY_HAND"; stop "The address answered with no sign-in, so the tunnel is turned off and $TUNNEL_ENV is removed. In Cloudflare, make an Access application for $remote_url with a policy for your email, then run ./setup.sh again." ;;
    *) tunnel_off || stop "The address did not give a clear refusal. $STOP_BY_HAND"; stop "The address did not give a clear refusal, so the tunnel is turned off and $TUNNEL_ENV is removed. Check the tunnel's public hostname in Cloudflare, then run ./setup.sh again." ;;
  esac
fi
