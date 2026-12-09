# A Building58 room in a container.
#
# The image holds the tools. The volumes hold what must survive a rebuild: the Building58 folder
# (the relay updates itself there), the state folder, Claude Code's folder and the repos.
# The room runs on Bun, and Claude Code is its own native build. The base is still Node's image, for two
# things: Node and npm for the repos the sessions work on, which may use them, and its node user, which
# the volumes, docker/start.sh and setup.sh's helper name. Node can leave once those repos do not need it.
FROM node:26-bookworm-slim

ARG CLAUDE_CODE_VERSION=2.1.330

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git gnupg procps python3 tini \
 && curl -fsSL https://cli.github.com/packages/githubcli-archive-keyring.gpg -o /usr/share/keyrings/githubcli-archive-keyring.gpg \
 && echo "deb [arch=$(dpkg --print-architecture) signed-by=/usr/share/keyrings/githubcli-archive-keyring.gpg] https://cli.github.com/packages stable main" > /etc/apt/sources.list.d/github-cli.list \
 && apt-get update \
 && apt-get install -y --no-install-recommends gh \
 && rm -rf /var/lib/apt/lists/*

# Bun runs the room and installs its packages (docs/constitution.md article 9), at a pinned version and checksum.
COPY docker/install-bun.sh /tmp/install-bun.sh
RUN sh /tmp/install-bun.sh /usr/local/bin && rm /tmp/install-bun.sh

# One Claude Code version, its native binary, checked against Anthropic's signed release manifest, and no
# self-update: a new version changes only with a new image.
COPY docker/install-claude-code.sh /tmp/install-claude-code.sh
RUN sh /tmp/install-claude-code.sh "${CLAUDE_CODE_VERSION}" /usr/local/bin && rm /tmp/install-claude-code.sh
ENV DISABLE_AUTOUPDATER=1 DISABLE_UPDATES=1
# Claude Code keeps all of its files, .claude.json too, in the claude volume.
ENV CLAUDE_CONFIG_DIR=/home/node/.claude

# The code the first start copies into the Building58 volume, with its git history, so Update works there.
COPY --chown=node:node . /opt/building58
COPY docker/start.sh /usr/local/bin/building58

RUN install -d -o node -g node /home/node/building58 /home/node/.office-world /home/node/.claude /home/node/repos /home/node/egress

USER node
# The relay's runtime packages (docs/constitution.md article 9), from bun.lock, in the image.
RUN cd /opt/building58 && bun install --frozen-lockfile --production && rm -rf /home/node/.bun/install/cache
WORKDIR /home/node
ENV HOST=127.0.0.1 PORT=8787 FORWARD_PORT=8800 RELAY_TERMINAL=1
EXPOSE 8800

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD bun -e "fetch('http://127.0.0.1:' + process.env.FORWARD_PORT + '/health').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"

ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/bin/building58"]
