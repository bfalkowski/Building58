# A Building58 room in a container.
#
# The image holds the tools. The volumes hold what must survive a rebuild: the Building58 folder
# (the relay updates itself there), the state folder, Claude Code's folder and the repos.
# postgresql-client-17 gives pg_dump and pg_restore at the version of the postgres service, for the daily backup (relay/backup.ts).
# The room runs on Bun, and Claude Code is its own native build, so the image has no Node and no npm: the
# repos the sessions work on (Building58 and Exhibit) run on Bun too. The base is plain Debian. The user is
# still called node, with uid 1000, because the volumes, docker/start.sh and setup.sh's helper name
# /home/node, and the files in the volumes belong to uid 1000.
#
# The relay runs as node, and each session as its own user, session (uid 1001), so a session cannot read
# the relay's key and secrets, its state, or its process environments, and cannot change its code
# (relay/session-user.ts). The container starts as root only for docker/start.sh to set who owns what, and
# the relay then runs as node with the few capabilities it needs to reach the sessions' files.
# The base is pinned by digest, so a moved tag cannot change what the image is built on. To move it, read the
# digest with docker pull debian:bookworm-slim, then docker image inspect --format '{{json .RepoDigests}}'.
FROM debian:bookworm-slim@sha256:e67eeead736ff7bbe258ef088bff683635c561b1fcfefad0806c1df4ab49ce0e

ARG CLAUDE_CODE_VERSION=2.1.330

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git gnupg procps python3 tini \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && curl -fsSL https://www.postgresql.org/media/keys/ACCC4CF8.asc | gpg --dearmor -o /usr/share/keyrings/postgresql-archive-keyring.gpg \
 && echo "deb [signed-by=/usr/share/keyrings/postgresql-archive-keyring.gpg] https://apt.postgresql.org/pub/repos/apt bookworm-pgdg main" > /etc/apt/sources.list.d/pgdg.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh postgresql-client-17 \
 && rm -rf /var/lib/apt/lists/* \
 && groupadd --gid 1000 node \
 && useradd --uid 1000 --gid node --create-home --shell /bin/bash node \
 && groupadd --gid 1001 session \
 && useradd --uid 1001 --gid session --create-home --shell /bin/bash session \
 && chmod 0755 /home/session \
 && git config --system safe.directory '*' \
 && git config --system credential.https://github.com.helper '!/usr/bin/gh auth git-credential'

# Bun runs the room and installs its packages (docs/constitution.md article 9), at a pinned version and checksum.
COPY docker/install-bun.sh /tmp/install-bun.sh
RUN sh /tmp/install-bun.sh /usr/local/bin && rm /tmp/install-bun.sh

# The browser tests (relay/test/browser/) need Chromium, so a Dev can run them, or reproduce a flake, in a
# checkout. The libraries are what playwright-core install-deps lists for chromium on Debian 12, and the
# browser is the headless shell at the version of playwright-core in package.json, in a folder every user
# can read (relay/test/browser-image.test.ts keeps the two in step). fontconfig and a font: without them
# Chromium dies on start.
ARG PLAYWRIGHT_VERSION=1.64.1
ENV PLAYWRIGHT_BROWSERS_PATH=/opt/ms-playwright
RUN apt-get update \
 && apt-get install -y --no-install-recommends fontconfig fonts-liberation libasound2 libatk-bridge2.0-0 libatk1.0-0 libatspi2.0-0 \
    libcairo2 libcups2 libdbus-1-3 libdrm2 libgbm1 libglib2.0-0 libnspr4 libnss3 libpango-1.0-0 libx11-6 libxcb1 \
    libxcomposite1 libxdamage1 libxext6 libxfixes3 libxkbcommon0 libxrandr2 \
 && rm -rf /var/lib/apt/lists/* \
 && bun x playwright-core@${PLAYWRIGHT_VERSION} install --only-shell chromium \
 && chmod -R a+rX /opt/ms-playwright \
 && rm -rf /root/.bun/install/cache

# One Claude Code version, its native binary, checked against Anthropic's signed release manifest, and no
# self-update: a new version changes only with a new image.
COPY docker/install-claude-code.sh /tmp/install-claude-code.sh
RUN sh /tmp/install-claude-code.sh "${CLAUDE_CODE_VERSION}" /usr/local/bin && rm /tmp/install-claude-code.sh
ENV DISABLE_AUTOUPDATER=1 DISABLE_UPDATES=1
# Claude Code keeps all of its files, .claude.json too, in the claude volume.
ENV CLAUDE_CONFIG_DIR=/home/node/.claude

# The plugins plugins.json pins, in a folder outside the claude volume: Claude Code loads plugins from
# CLAUDE_CODE_PLUGIN_CACHE_DIR, so the image decides which plugin code every session runs. Root owns the folder and
# nobody else can write it. The build fails when a marketplace serves another commit than the pin (relay/install-plugins.ts).
ENV CLAUDE_CODE_PLUGIN_CACHE_DIR=/opt/claude-plugins
COPY plugins.json /opt/plugins-pin/plugins.json
COPY relay/plugins.ts relay/install-plugins.ts /opt/plugins-pin/relay/
RUN bun /opt/plugins-pin/relay/install-plugins.ts && rm -rf /opt/plugins-pin && chmod -R go-w,a+rX /opt/claude-plugins

# The code the first start copies into the Building58 volume, with its git history, so Update works there.
COPY --chown=node:node . /opt/building58
COPY docker/start.sh /usr/local/bin/building58

RUN install -d -o node -g node /home/node/building58 /home/node/.office-world /home/node/.claude /home/node/repos /home/node/egress \
 && install -d -o node -g node -m 0755 /home/node/shared /home/node/.config /home/node/.config/gh
# The relay's git: in the sessions' places it runs git as the session user (docker/git-as-session.sh).
COPY docker/git-as-session.sh /usr/local/lib/building58/bin/git
ENV ROOM_SESSION_USER=session ROOM_SESSION_UID=1001 ROOM_SESSION_GID=1001 ROOM_SESSION_HOME=/home/session \
    ROOM_SHARED_DIR=/home/node/shared GH_CONFIG_DIR=/home/node/.config/gh \
    PATH=/usr/local/lib/building58/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin

USER node
# The relay's runtime packages (docs/constitution.md article 9), from bun.lock, in the image.
RUN cd /opt/building58 && bun install --frozen-lockfile --production && rm -rf /home/node/.bun/install/cache
# docker/start.sh starts as root, sets who owns what, and runs the room as node.
USER root
WORKDIR /home/node
# The image's own version: docker/image-needs.json names the smallest the code needs (relay/image-need.ts). Raise both together.
ENV IMAGE_VERSION=1
ENV HOST=127.0.0.1 PORT=8787 FORWARD_PORT=8800 RELAY_TERMINAL=1
EXPOSE 8800

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + process.env.FORWARD_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/building58"]
