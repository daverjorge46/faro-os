# Faro OS as one container per person (sold as YoYoClaw). Build from the repository root:
#
#   docker build -f docker/Dockerfile -t yoyoclaw-faro:dev .
#
# Everything the person owns lives in the /data volume; the image holds only code, so a new
# version is a new image started on the same volume. See docs/container.md.

ARG UBUNTU=ubuntu:24.04

# ---------------------------------------------------------------------------------------------
# Node.js, checksum verified (the same release install.sh puts on a server).
FROM ${UBUNTU} AS node
ARG NODE_VERSION=24.22.3
ARG TARGETARCH
RUN apt-get update -qq && apt-get install -y -qq --no-install-recommends ca-certificates curl xz-utils >/dev/null \
 && case "$TARGETARCH" in amd64) arch=x64 ;; arm64) arch=arm64 ;; *) echo "unsupported arch $TARGETARCH" >&2; exit 1 ;; esac \
 && tarball="node-v$NODE_VERSION-linux-$arch.tar.xz" && cd /tmp \
 && curl -fsSLO "https://nodejs.org/dist/v$NODE_VERSION/$tarball" \
 && curl -fsSLO "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" \
 && grep " $tarball\$" SHASUMS256.txt | sha256sum -c --quiet - \
 && mkdir -p /opt/faro/node && tar -xJf "$tarball" -C /opt/faro/node --strip-components=1 \
 && rm -rf /tmp/* /var/lib/apt/lists/*

# ---------------------------------------------------------------------------------------------
# faro-core's dependencies, the shell and the engine.
FROM node AS build
ARG ENGINE_VERSION=2026.11.3
ENV PATH=/opt/faro/node/bin:$PATH
WORKDIR /src
COPY core/package.json core/package-lock.json core/
RUN cd core && npm ci --no-audit --no-fund --omit=dev
COPY shell/package.json shell/package-lock.json shell/
RUN cd shell && npm ci --no-audit --no-fund
COPY core/src core/src
COPY core/turn core/turn
COPY shell shell
RUN cd shell && rm -rf dist && npm run build
# node-edge-tts 1.2.12 signs requests the way Microsoft's voice service has required since
# October 2026; the engine's own pin (1.2.10) is now refused with a 403, so the agent had no voice.
ARG EDGE_TTS_VERSION=1.2.12
RUN mkdir -p /opt/faro/engine && cd /opt/faro/engine && npm init -y >/dev/null \
 && npm pkg set "overrides.node-edge-tts=$EDGE_TTS_VERSION" \
 && npm install --no-audit --no-fund --omit=dev "openclaw@$ENGINE_VERSION" \
 && test "$(node -p 'require("node-edge-tts/package.json").version')" = "$EDGE_TTS_VERSION" \
 && echo "$ENGINE_VERSION" > .faro-version

# ---------------------------------------------------------------------------------------------
FROM ${UBUNTU}
ARG TARGETARCH
ARG FARO_COMMIT=unknown
ARG FARO_COMMIT_DATE=
ARG FARO_REPO=daverjorge46/faro-os
ENV DEBIAN_FRONTEND=noninteractive \
    PATH=/opt/faro/node/bin:/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin \
    LANG=C.UTF-8

# The same programs a server install has, minus what a container does not need (ssh hardening,
# firewall, unattended upgrades: the image is rebuilt instead) and the Faro Phone builder (one
# signed app is published for everyone, see docs/container.md).
RUN apt-get update -qq \
 && apt-get install -y -qq --no-install-recommends \
      ca-certificates curl git gnupg xz-utils jq unzip tini supervisor nftables iproute2 procps \
      python3 python3-venv python3-docx python3-openpyxl weasyprint poppler-utils tesseract-ocr tesseract-ocr-spa rclone \
      tigervnc-standalone-server tigervnc-tools dbus-x11 xfce4-session xfwm4 xfce4-panel xfdesktop4 xfce4-terminal \
      thunar mousepad ristretto fonts-dejavu fonts-noto-color-emoji xdg-utils \
      debian-keyring debian-archive-keyring apt-transport-https >/dev/null \
 && if [ "$TARGETARCH" = amd64 ]; then \
      curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor -o /usr/share/keyrings/google-chrome.gpg \
      && echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" > /etc/apt/sources.list.d/google-chrome.list \
      && apt-get update -qq && apt-get install -y -qq --no-install-recommends google-chrome-stable >/dev/null; \
    fi \
 && curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg \
 && curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list \
 && apt-get update -qq && apt-get install -y -qq caddy >/dev/null \
 && rm -rf /var/lib/apt/lists/*

# Speech to text on this machine (faster-whisper, MIT). The models are downloaded into the volume on first use.
RUN python3 -m venv /opt/faro/stt-venv \
 && /opt/faro/stt-venv/bin/pip install --quiet --no-cache-dir --disable-pip-version-check "faster-whisper>=1.1,<2"
# Turn-taking in voice calls (core/src/turns.ts): two small open models, in the image (no download at run time).
COPY install/templates/faro-turn-models /usr/local/bin/faro-turn-models
RUN sh /usr/local/bin/faro-turn-models /opt/faro/stt-venv/bin/python3 /opt/faro/turn-models

# Fixed ids: the volume outlives the image, so its owners must mean the same accounts in every version.
RUN groupadd -g 990 faro && useradd -u 990 -g faro --system --no-create-home --home-dir /var/lib/faro --shell /usr/sbin/nologin faro \
 && groupadd -g 991 faro-agent && useradd -u 991 -g faro-agent --system --no-create-home --home-dir /var/lib/faro-agent --shell /usr/sbin/nologin faro-agent \
  && useradd -u 992 -g faro --system --no-create-home --home-dir /var/lib/faro-stt --shell /usr/sbin/nologin faro-stt \
 && for d in faro faro-agent faro-skills faro-inbox faro-stt; do ln -s "/data/$d" "/var/lib/$d"; done \
 && install -d -m 0755 /etc/faro /opt/faro

COPY --from=node /opt/faro/node /opt/faro/node
COPY --from=build /opt/faro/engine /opt/faro/engine
COPY --from=build /src/core /opt/faro/core
COPY --from=build /src/shell/dist /opt/faro/shell
COPY root/faro-root.mjs root/faro-sudo.mjs /opt/faro/root/
COPY skills /opt/faro/skills
COPY engine-plugins /opt/faro/engine-plugins
COPY install/templates/openclaw.json install/templates/migrate-engine-config.mjs install/templates/notes.mjs install/templates/skills-index.mjs install/templates/agent-notes.md /opt/faro/templates/
COPY install/templates/faro-browser install/templates/faro-trash install/templates/faro-stt install/templates/faro-sudo /usr/local/bin/
COPY docker/faro /usr/local/bin/faro
COPY phone/published.json /opt/faro/phone-published.json
COPY docker/bin/ /opt/faro/bin/
COPY docker/browser-gate.mjs /opt/faro/bin/browser-gate.mjs
# The Google Drive copy's tools (faro-backup-pack runs them from beside itself).
COPY docker/backup/faro-seal.mjs docker/backup/faro-readable.mjs /opt/faro/bin/
COPY docker/supervisord.conf /etc/supervisor/faro.conf
COPY docker/Caddyfile /etc/caddy/Caddyfile
COPY docker/entrypoint.sh /usr/local/sbin/faro-entrypoint

RUN find /opt/faro/skills -name __pycache__ -prune -exec rm -rf {} + \
 && chown -R root:root /opt/faro && chmod -R u=rwX,go=rX /opt/faro \
 && chmod 0755 /usr/local/bin/faro* /usr/local/sbin/faro-entrypoint /opt/faro/bin/* \
 && printf '{"commit":"%s","date":"%s","repo":"%s"}\n' "$FARO_COMMIT" "$FARO_COMMIT_DATE" "$FARO_REPO" > /opt/faro/VERSION

VOLUME /data
# The one door: plain HTTP for the host's TLS proxy (YoYoClaw's nginx). Publish it on the host's loopback only.
EXPOSE 8080
HEALTHCHECK --interval=30s --timeout=5s --start-period=90s --retries=3 \
  CMD curl -fsS -o /dev/null http://127.0.0.1:8787/faro/manifest.webmanifest || exit 1
ENTRYPOINT ["/usr/bin/tini", "--", "/usr/local/sbin/faro-entrypoint"]
