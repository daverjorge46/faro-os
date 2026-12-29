#!/usr/bin/env bash
# Faro OS installer: turns a fresh Ubuntu Server (24.04 or newer) into an
# agent host with one public door, HTTPS on your own domain.
#
#   sudo ./install/install.sh --domain faro.example.com
#
# Safe to re-run: it upgrades the code in place and never overwrites your
# settings, your enrolled devices or the agent's state.
set -euo pipefail

NODE_VERSION="24.22.3"
ENGINE_VERSION="2026.11.3"

DOMAIN=""
SYSTEM_NAME="Faro OS"
AGENT_NAME="Lumen"
SKIP_FIREWALL=0
IMPORT_ENGINE=""
KEEP_SSH_PASSWORDS=0
ENGINE_FLOOR=""
# Choices that must survive an update from the interface, which re-runs this script with --domain only.
INSTALL_CONF=/etc/faro/install.conf
STATE_DIR=/var/lib/faro-agent/state

usage() {
  cat <<USAGE
Usage: sudo $0 --domain <host> [options]

  --domain <host>        Public hostname that already points at this server (required)
  --system-name <name>   Default system name   (default: "Faro OS", editable later)
  --agent-name <name>    Default agent name    (default: "Lumen", editable later)
  --skip-firewall        Do not configure ufw (use if your provider firewall is managed elsewhere)
  --import-engine <dir>  Move an existing OpenClaw state directory (for example /home/you/.openclaw)
                         into Faro OS: the agent keeps its identity, memory, sessions and sign-ins.
                         First install only. The old directory is left untouched as a backup.
  --keep-ssh-passwords   Leave SSH password login as it is (remembered for later updates)
USAGE
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --domain) DOMAIN="${2:-}"; shift 2 ;;
    --system-name) SYSTEM_NAME="${2:-}"; shift 2 ;;
    --agent-name) AGENT_NAME="${2:-}"; shift 2 ;;
    --skip-firewall) SKIP_FIREWALL=1; shift ;;
    --import-engine) IMPORT_ENGINE="${2:-}"; shift 2 ;;
    --keep-ssh-passwords) KEEP_SSH_PASSWORDS=1; shift ;;
    -h|--help) usage; exit 0 ;;
    *) echo "Unknown option: $1" >&2; usage >&2; exit 2 ;;
  esac
done

log() { printf '\n\033[1;33m==>\033[0m %s\n' "$*"; }
die() { printf '\033[1;31mError:\033[0m %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "Run as root (sudo)."
[[ "$DOMAIN" =~ ^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$ ]] \
  || die "--domain must be a lowercase hostname such as faro.example.com"
for value in "$SYSTEM_NAME" "$AGENT_NAME"; do
  [[ "$value" =~ ^[^\"\'\\\$\`]{1,40}$ ]] || die "Names must be 1-40 characters without quotes, backslashes, \$ or backticks."
done
. /etc/os-release
[[ "${ID:-}" == "ubuntu" ]] || die "This installer supports Ubuntu Server. Found: ${PRETTY_NAME:-unknown}"


if [[ -f "$INSTALL_CONF" ]]; then
  # Written by this installer, root-owned: only the two settings below are read from it.
  [[ "$(grep -E '^KEEP_SSH_PASSWORDS=1$' "$INSTALL_CONF" || true)" ]] && KEEP_SSH_PASSWORDS=1
  ENGINE_FLOOR="$(sed -nE 's/^ENGINE_FLOOR=([0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?)$/\1/p' "$INSTALL_CONF" | head -n1)"
fi

if [[ -n "$IMPORT_ENGINE" ]]; then
  IMPORT_ENGINE="$(realpath -e "$IMPORT_ENGINE" 2>/dev/null)" || die "--import-engine: that directory does not exist."
  [[ -f "$IMPORT_ENGINE/openclaw.json" ]] || die "--import-engine: no openclaw.json in $IMPORT_ENGINE; that is not an OpenClaw state directory."
  [[ ! -f "$STATE_DIR/openclaw.json" ]] \
    || die "--import-engine: Faro OS already has an agent on this server ($STATE_DIR). Importing would overwrite it. If an earlier import was interrupted, run the installer again without --import-engine."
fi

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TEMPLATES="$REPO_DIR/install/templates"
PREFIX=/opt/faro
NODE_DIR="$PREFIX/node"
export DEBIAN_FRONTEND=noninteractive

case "$(dpkg --print-architecture)" in
  amd64) NODE_ARCH=x64 ;;
  arm64) NODE_ARCH=arm64 ;;
  *) die "Unsupported CPU architecture: $(dpkg --print-architecture)" ;;
esac

log "Installing system packages"
# A mirror that does not answer, or another package run holding the lock, must not leave an
# update waiting for ever: every step here gives up after a while.
apt-get() { timeout 600 /usr/bin/apt-get -o Acquire::http::Timeout=20 -o Acquire::https::Timeout=20 -o Acquire::Retries=1 -o DPkg::Lock::Timeout=120 "$@"; }
# The package lists are refreshed once a week, not on every update of Faro: an update that only
# changes Faro needs nothing from the package servers, and one of them answering slowly held each update for minutes.
APT_STAMP=/var/lib/apt/faro-lists.stamp
if [[ -n "$(find "$APT_STAMP" -mtime -7 2>/dev/null)" ]]; then
  echo "Package lists were refreshed within the week."
elif apt-get update -qq; then
  touch "$APT_STAMP"
else
  echo "WARNING: could not refresh the package lists; carrying on with the ones already here."
fi
apt-get install -y -qq ca-certificates curl git openssh-client gnupg xz-utils ufw fail2ban unattended-upgrades nftables \
  debian-keyring debian-archive-keyring apt-transport-https >/dev/null

log "Installing the desktop the agent works on (XFCE over VNC, loopback only)"
apt-get install -y -qq --no-install-recommends tigervnc-standalone-server tigervnc-tools dbus-x11 \
  xfce4-session xfwm4 xfce4-panel xfdesktop4 xfce4-terminal thunar mousepad ristretto \
  fonts-dejavu fonts-noto-color-emoji xdg-utils >/dev/null
if [[ "$(dpkg --print-architecture)" == "amd64" ]] && ! command -v google-chrome >/dev/null; then
  # Ubuntu ships Chromium and Firefox as snaps, which do not run for a service account; Chrome is a plain package.
  curl -fsSL https://dl.google.com/linux/linux_signing_key.pub | gpg --dearmor --yes -o /usr/share/keyrings/google-chrome.gpg
  echo "deb [arch=amd64 signed-by=/usr/share/keyrings/google-chrome.gpg] https://dl.google.com/linux/chrome/deb/ stable main" \
    > /etc/apt/sources.list.d/google-chrome.list
  apt-get update -qq && apt-get install -y -qq google-chrome-stable >/dev/null \
    || echo "WARNING: could not install Google Chrome; the desktop will have no web browser."
fi

if ! command -v caddy >/dev/null; then
  log "Installing Caddy from its official repository"
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/gpg.key | gpg --dearmor --yes -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
  curl -fsSL https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt -o /etc/apt/sources.list.d/caddy-stable.list
  chmod o+r /usr/share/keyrings/caddy-stable-archive-keyring.gpg /etc/apt/sources.list.d/caddy-stable.list
  apt-get update -qq
  apt-get install -y -qq caddy >/dev/null
fi

if [[ "$("$NODE_DIR/bin/node" --version 2>/dev/null || true)" != "v$NODE_VERSION" ]]; then
  log "Installing Node.js $NODE_VERSION (checksum verified)"
  tmp="$(mktemp -d)"
  tarball="node-v$NODE_VERSION-linux-$NODE_ARCH.tar.xz"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/$tarball" -o "$tmp/$tarball"
  curl -fsSL "https://nodejs.org/dist/v$NODE_VERSION/SHASUMS256.txt" -o "$tmp/SHASUMS256.txt"
  (cd "$tmp" && grep " $tarball\$" SHASUMS256.txt | sha256sum -c --quiet -) || die "Node.js download failed its checksum."
  rm -rf "$NODE_DIR" && mkdir -p "$NODE_DIR"
  tar -xJf "$tmp/$tarball" -C "$NODE_DIR" --strip-components=1
  rm -rf "$tmp"
fi
export PATH="$NODE_DIR/bin:$PATH"

# An imported agent must not be run by an older engine than the one that wrote its state.
version_newer() { # true when $1 is a newer release than $2
  node -e 'const n=(v)=>v.split("-")[0].split(".").map(Number);const [a,b]=process.argv.slice(1).map(n);
    for(let i=0;i<3;i++){if(a[i]!==b[i])process.exit(a[i]>b[i]?0:1)}process.exit(1)' "$1" "$2"
}
if [[ -n "$IMPORT_ENGINE" ]]; then
  imported_pkg="$(compgen -G "$IMPORT_ENGINE/tools/node-*/lib/node_modules/openclaw/package.json" | sort -V | tail -n1 || true)"
  if [[ -n "$imported_pkg" ]]; then
    imported_version="$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).version)' "$imported_pkg")"
    [[ "$imported_version" =~ ^[0-9]+\.[0-9]+\.[0-9]+(-[0-9A-Za-z.]+)?$ ]] || die "Could not read the version of the engine being imported."
    echo "The agent being imported was last run by OpenClaw $imported_version"
    ENGINE_FLOOR="$imported_version"
  else
    echo "WARNING: could not tell which OpenClaw version wrote $IMPORT_ENGINE."
    echo "         If it is newer than $ENGINE_VERSION the agent may not start; see docs/installation.md."
  fi
fi
if [[ -n "$ENGINE_FLOOR" ]] && version_newer "$ENGINE_FLOOR" "$ENGINE_VERSION"; then
  echo "Using OpenClaw $ENGINE_FLOOR instead of $ENGINE_VERSION, to match the imported agent"
  ENGINE_VERSION="$ENGINE_FLOOR"
fi

log "Installing what the agent's document skills run on"
# Each on its own, and never fatal: a missing package costs one skill, not the installation.
for package in python3-docx python3-openpyxl weasyprint poppler-utils tesseract-ocr tesseract-ocr-spa jq rclone openjdk-17-jdk-headless unzip python3-venv; do
  dpkg -s "$package" >/dev/null 2>&1 || apt-get install -y -qq "$package" >/dev/null 2>&1 \
    || echo "WARNING: could not install $package; skills that need it will stay unavailable."
done

log "Creating service accounts"
# faro runs the public-facing core; faro-agent runs the engine and everything the agent does.
# Neither has sudo, a password or a login shell.
id faro >/dev/null 2>&1 || useradd --system --home-dir /var/lib/faro --shell /usr/sbin/nologin faro
id faro-agent >/dev/null 2>&1 || useradd --system --create-home --home-dir /var/lib/faro-agent --shell /usr/sbin/nologin faro-agent
install -d -o faro -g faro -m 0700 /var/lib/faro
install -d -o faro-agent -g faro-agent -m 0700 /var/lib/faro-agent "$STATE_DIR"
# faro-core writes the brain's agent skills here; the agent can read and run them, not change them.
install -d -o faro -g faro-agent -m 2750 /var/lib/faro-skills
# Files the owner attaches in the chat: faro-core leaves them here, the agent reads them.
install -d -o faro -g faro-agent -m 2750 /var/lib/faro-inbox
# Library deletions: faro-core leaves a request, the agent's account carries it out and answers.
install -d -o faro -g faro-agent -m 2770 /var/lib/faro-inbox/trash-requests
# Document copies the agent hands in: Faro seals them in its own data folder and empties this.
install -d -o faro -g faro-agent -m 2770 /var/lib/faro-inbox/documents-drop
# Faro Phone is built here by its own account, which sees nothing else of Faro: the build
# runs code downloaded from Google and Gradle. faro-core reads the result and asks for builds.
id faro-build >/dev/null 2>&1 || useradd --system --home-dir /var/lib/faro-build --shell /usr/sbin/nologin faro-build
install -d -o faro-build -g faro -m 0750 /var/lib/faro-build
# setgid: what the build leaves here belongs to group faro, so faro-core can read it.
install -d -o faro-build -g faro -m 2750 /var/lib/faro-build/out
find /var/lib/faro-build/out -maxdepth 1 -type f -exec chgrp faro {} + -exec chmod g+r {} +
install -d -o faro-build -g faro -m 2770 /var/lib/faro-build/requests
install -d -o root -g root -m 0755 "$PREFIX" /etc/faro

log "Installing the agent engine (OpenClaw $ENGINE_VERSION)"
# node-edge-tts 1.2.12 signs requests the way Microsoft's voice service has required since
# October 2026 (the engine's own pin is refused with a 403). Part of the stamp, so existing
# installs get it once.
EDGE_TTS_VERSION="1.2.12"
ENGINE_STAMP="$ENGINE_VERSION edge-tts $EDGE_TTS_VERSION"
if [[ "$(cat "$PREFIX/engine/.faro-version" 2>/dev/null || true)" != "$ENGINE_STAMP" ]]; then
  rm -rf "$PREFIX/engine" && mkdir -p "$PREFIX/engine"
  (cd "$PREFIX/engine" && npm init -y >/dev/null && npm pkg set "overrides.node-edge-tts=$EDGE_TTS_VERSION" \
    && npm install --no-audit --no-fund --omit=dev "openclaw@$ENGINE_VERSION" >/dev/null)
  echo "$ENGINE_STAMP" > "$PREFIX/engine/.faro-version"
fi

log "Recording the installed version"
# A checkout under /opt/faro/src is what "Update" in the interface pulls into.
SRC_DIR="$PREFIX/src"
GIT=(git -c safe.directory='*')
if "${GIT[@]}" -C "$REPO_DIR" rev-parse --git-dir >/dev/null 2>&1; then
  if [[ "$REPO_DIR" != "$SRC_DIR" ]]; then
    origin_url="$("${GIT[@]}" -C "$REPO_DIR" remote get-url origin 2>/dev/null || true)"
    rm -rf "$SRC_DIR"
    "${GIT[@]}" clone --quiet "$REPO_DIR" "$SRC_DIR"
    [[ -n "$origin_url" ]] && "${GIT[@]}" -C "$SRC_DIR" remote set-url origin "$origin_url"
  fi
  origin_url="$("${GIT[@]}" -C "$SRC_DIR" remote get-url origin 2>/dev/null || true)"
  repo_slug="$(sed -E 's#^(https://github\.com/|git@github\.com:)##; s#\.git$##' <<<"$origin_url")"
  printf '{"commit":"%s","date":"%s","repo":"%s"}\n' \
    "$("${GIT[@]}" -C "$SRC_DIR" rev-parse HEAD)" "$("${GIT[@]}" -C "$SRC_DIR" log -1 --format=%cI)" "$repo_slug" > "$PREFIX/VERSION"
  CAN_UPDATE=1
else
  echo "Not a git checkout: updates from the interface will not be available."
  rm -f "$PREFIX/VERSION"
  CAN_UPDATE=0
fi

log "Installing faro-core and building the shell"
# The running shell stays in place until the new one is built, so an update never leaves the
# app without its page (it is swapped in one step below).
rm -rf "$PREFIX/core" "$PREFIX/root" "$PREFIX/.shell-build" "$PREFIX/.shell-old"
mkdir -p "$PREFIX/core" "$PREFIX/root" "$PREFIX/.shell-build"
# Root-owned and read-only to the agent: it must not be able to edit what runs as root.
install -o root -g root -m 0644 "$REPO_DIR/root/faro-root.mjs" "$REPO_DIR/root/faro-sudo.mjs" "$PREFIX/root/"
# Faro's own engine plugins, loaded by the engine from here (plugins.load.paths): root-owned, read-only to the agent.
rm -rf "$PREFIX/engine-plugins"
cp -r "$REPO_DIR/engine-plugins" "$PREFIX/engine-plugins"
chown -R root:root "$PREFIX/engine-plugins" && chmod -R u=rwX,go=rX "$PREFIX/engine-plugins"
cp -r "$REPO_DIR/core/src" "$REPO_DIR/core/turn" "$REPO_DIR/core/package.json" "$REPO_DIR/core/package-lock.json" "$PREFIX/core/"
(cd "$PREFIX/core" && npm ci --no-audit --no-fund --omit=dev >/dev/null)
# The shell shares a few modules with core (core/src/modes.ts): ../../core/src from the build dir is $PREFIX/core/src, copied above.
cp -r "$REPO_DIR/shell/." "$PREFIX/.shell-build/"
rm -rf "$PREFIX/.shell-build/node_modules" "$PREFIX/.shell-build/dist"
(cd "$PREFIX/.shell-build" && npm ci --no-audit --no-fund >/dev/null && npm run build >/dev/null)
[[ -d "$PREFIX/shell" ]] && mv "$PREFIX/shell" "$PREFIX/.shell-old"
mv "$PREFIX/.shell-build/dist" "$PREFIX/shell"
rm -rf "$PREFIX/.shell-old"
rm -rf "$PREFIX/.shell-build"

log "Writing configuration"
if [[ ! -f /etc/faro/faro.env ]]; then
  cat > /etc/faro/faro.env <<ENV
FARO_ORIGIN=https://$DOMAIN
FARO_HOST=127.0.0.1
FARO_PORT=8787
FARO_DATA_DIR=/var/lib/faro
FARO_SHELL_DIR=$PREFIX/shell
FARO_ENGINE_URL=ws://127.0.0.1:18789
FARO_ENGINE_USER=owner@faro.local
FARO_SYSTEM_NAME="$SYSTEM_NAME"
FARO_AGENT_NAME="$AGENT_NAME"
ENV
  chmod 0644 /etc/faro/faro.env
else
  echo "Keeping existing /etc/faro/faro.env"
fi

{
  [[ $KEEP_SSH_PASSWORDS -eq 1 ]] && echo "KEEP_SSH_PASSWORDS=1"
  [[ -n "$ENGINE_FLOOR" ]] && echo "ENGINE_FLOOR=$ENGINE_FLOOR"
  true
} > "$INSTALL_CONF"
chmod 0644 "$INSTALL_CONF"

# The engine's internal clients authenticate with this local secret (they do not pass through faro-core).
if [[ ! -f /etc/faro/engine.env ]]; then
  umask 077
  printf 'OPENCLAW_GATEWAY_PASSWORD=%s\n' "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > /etc/faro/engine.env
  umask 022
fi
chmod 0600 /etc/faro/engine.env

ENGINE_CONFIG="$STATE_DIR/openclaw.json"
# An update that changes nothing the engine runs from leaves the engine running. Stopping it
# cuts short whatever the agent is doing, and most updates only change Faro itself.
ENGINE_STAMP=/etc/faro/engine.stamp
engine_stamp() {
  { echo "$ENGINE_VERSION $NODE_VERSION"; cat "$TEMPLATES/faro-engine.service" "$TEMPLATES/openclaw.json" "$TEMPLATES/migrate-engine-config.mjs" "$REPO_DIR"/engine-plugins/*/*; } | sha256sum | cut -d' ' -f1
}
KEEP_ENGINE=0
if [[ -z "$IMPORT_ENGINE" && -f "$ENGINE_CONFIG" && "$(cat "$ENGINE_STAMP" 2>/dev/null || true)" == "$(engine_stamp)" ]] && systemctl is-active --quiet faro-engine; then
  KEEP_ENGINE=1
  echo "The agent engine is unchanged: it keeps running through this update."
else
  systemctl stop faro-engine 2>/dev/null || true # the engine rewrites its config while running
fi

engine_port_busy() { [[ -n "$(ss -ltnH 'sport = :18789' 2>/dev/null)" ]]; }

if [[ -n "$IMPORT_ENGINE" ]]; then
  log "Importing the existing agent from $IMPORT_ENGINE"
  old_owner="$(stat -c %U "$IMPORT_ENGINE")"
  old_uid="$(id -u "$old_owner")"
  # Stop the old engine through whatever service runs it, so it is not restarted behind our back.
  user_systemctl() { runuser -u "$old_owner" -- env XDG_RUNTIME_DIR="/run/user/$old_uid" systemctl --user "$@"; }
  if [[ -d "/run/user/$old_uid" ]]; then
    for unit in $(user_systemctl list-unit-files --no-legend 'openclaw*' 2>/dev/null | awk '{print $1}'); do
      echo "Stopping and disabling $unit (user service of $old_owner)"
      user_systemctl disable --now "$unit" >/dev/null 2>&1 || true
      echo "user:$old_owner:$unit" >> /etc/faro/imported-engine-units
    done
  fi
  for unit in $(systemctl list-unit-files --no-legend 'openclaw*' 2>/dev/null | awk '{print $1}'); do
    echo "Stopping and disabling $unit"
    systemctl disable --now "$unit" >/dev/null 2>&1 || true
    echo "system:$unit" >> /etc/faro/imported-engine-units
  done
  for _ in $(seq 1 20); do engine_port_busy || break; sleep 1; done
  if engine_port_busy; then
    die "Something is still listening on port 18789 (the old engine?). Stop it, then run this installer again:
       $(ss -ltnpH 'sport = :18789' | head -n1)"
  fi
  # Everything except the old engine's own runtime, which Faro OS installs separately.
  tar -C "$IMPORT_ENGINE" --exclude=./tools --exclude='*.sock' -cf - . | tar -C "$STATE_DIR" -xf -
  "$NODE_DIR/bin/node" "$TEMPLATES/migrate-engine-config.mjs" "$ENGINE_CONFIG" --adopt "$DOMAIN" "$IMPORT_ENGINE" "$STATE_DIR"

  # What the agent kept in its old home besides the engine state: the command-line tools it
  # signs in to its accounts with, and their sign-ins.
  old_home="$(getent passwd "$old_owner" | cut -d: -f6)"
  new_home=/var/lib/faro-agent
  home_items=()
  for item in .claude .claude.json .codex .local .config; do
    [[ -e "$old_home/$item" && ! -e "$new_home/$item" ]] && home_items+=("./$item")
  done
  if [[ ${#home_items[@]} -gt 0 ]]; then
    echo "Bringing along from $old_home: ${home_items[*]}"
    tar -C "$old_home" -cf - "${home_items[@]}" | tar -C "$new_home" -xf -
  fi

  # The engine's databases, its tools' links and the agent's own notes still name the old
  # paths. Inside the engine's sandbox, where /home is otherwise empty, the old home is the
  # new one, so every such path keeps working.
  mkdir -p /etc/systemd/system/faro-engine.service.d
  if [[ "$IMPORT_ENGINE" == "$old_home/.openclaw" ]]; then
    ln -sfn state "$new_home/.openclaw"
    bind="$new_home:$old_home"
  else
    bind="$STATE_DIR:$IMPORT_ENGINE"
  fi
  printf '# Written by the Faro OS installer when it imported %s\n[Service]\nBindPaths=%s\n' "$IMPORT_ENGINE" "$bind" \
    > /etc/systemd/system/faro-engine.service.d/imported-paths.conf

  # Plugins the old engine installed link back to that engine, which is not copied.
  for link in "$STATE_DIR"/npm/projects/*/node_modules/@openclaw/*/node_modules/openclaw; do
    [[ -L "$link" ]] && ln -sfn "$PREFIX/engine/node_modules/openclaw" "$link"
  done

  chown -R faro-agent:faro-agent "$new_home"
  chmod 0700 "$new_home" "$STATE_DIR"
  IMPORTED=1
fi

if [[ ! -f "$ENGINE_CONFIG" ]]; then
  sed "s|__DOMAIN__|$DOMAIN|g; s|__AGENT__|$AGENT_NAME|g" "$TEMPLATES/openclaw.json" > "$ENGINE_CONFIG"
elif [[ $KEEP_ENGINE -eq 0 ]]; then
  # Only with the engine stopped: it rewrites this file while it runs.
  "$NODE_DIR/bin/node" "$TEMPLATES/migrate-engine-config.mjs" "$ENGINE_CONFIG"
fi
chown faro-agent:faro-agent "$ENGINE_CONFIG" && chmod 0600 "$ENGINE_CONFIG"

# After the engine configuration exists: the plugin installer adds its entries to that file.
log "Installing provider plugins (Groq, Meta)"
# Official engine plugins that are not bundled, installed into the agent's own state.
# Runs a command as the agent with the engine service's view of the disk, including the
# old paths of an imported agent.
agent_run() {
  local binds=(-p BindPaths=/var/lib/faro-agent) imported
  imported="$(sed -n 's/^BindPaths=//p' /etc/systemd/system/faro-engine.service.d/imported-paths.conf 2>/dev/null || true)"
  [[ -n "$imported" ]] && binds+=(-p "BindPaths=$imported")
  systemd-run --quiet --wait --pipe --collect -p User=faro-agent -p Group=faro-agent -p ProtectHome=tmpfs -p RuntimeMaxSec=300 "${binds[@]}" \
    -p EnvironmentFile=/etc/faro/engine.env -p WorkingDirectory=/var/lib/faro-agent \
    -E HOME=/var/lib/faro-agent -E OPENCLAW_STATE_DIR="$STATE_DIR" -E PATH="$NODE_DIR/bin:/usr/local/bin:/usr/bin:/bin" "$@"
}
plugin_present() {
  "$NODE_DIR/bin/node" -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(c.plugins?.entries?.[process.argv[2]]?0:1)' \
    "$ENGINE_CONFIG" "$1" 2>/dev/null
}
for entry in groq:@openclaw/groq-provider meta:@openclaw/meta-provider deepseek:@openclaw/deepseek-provider whatsapp:@openclaw/whatsapp; do
  plugin_id="${entry%%:*}" plugin_pkg="${entry#*:}"
  if plugin_present "$plugin_id"; then
    echo "$plugin_pkg is already installed"
    continue
  fi
  agent_run "$PREFIX/engine/node_modules/.bin/openclaw" plugins install "$plugin_pkg" >/dev/null \
    || echo "WARNING: could not install $plugin_pkg; that provider will be missing until you re-run the installer."
done

# Goals, ideas and notes the owner and the agent keep together: in the agent's workspace, so the
# agent edits them with its own file tools and Faro through the engine. Created once, never overwritten.
agent_run /bin/sh -c 'd="$1/workspace/faro"; mkdir -p "$d"; for f in goals ideas notes expenses hundred-days; do [ -s "$d/$f.json" ] || printf "[]\n" > "$d/$f.json"; done' sh "$STATE_DIR" \
  || echo "WARNING: could not prepare the agent's goals, ideas and notes."

if [[ -f /etc/caddy/Caddyfile ]] && ! grep -q '^# Managed by the Faro OS installer' /etc/caddy/Caddyfile; then
  # Not ours: keep a copy, and say so, because other sites it served stop being served.
  [[ -f /etc/caddy/Caddyfile.before-faro ]] || cp -p /etc/caddy/Caddyfile /etc/caddy/Caddyfile.before-faro
  echo "The previous Caddy configuration was saved as /etc/caddy/Caddyfile.before-faro."
  echo "Caddy now serves only $DOMAIN. If it served other sites, add them back from that copy."
fi
sed "s|__DOMAIN__|$DOMAIN|g" "$TEMPLATES/Caddyfile" > /etc/caddy/Caddyfile
install -m 0644 "$TEMPLATES/faro-core.service" "$TEMPLATES/faro-engine.service" "$TEMPLATES/faro-root.service" "$TEMPLATES/faro-browser.service" /etc/systemd/system/
install -m 0755 "$TEMPLATES/faro-browser" "$TEMPLATES/faro-trash" /usr/local/bin/
install -m 0644 "$TEMPLATES/faro-trash.path" "$TEMPLATES/faro-trash.service" /etc/systemd/system/
install -m 0755 "$TEMPLATES/faro-phone-build" /usr/local/bin/
install -m 0644 "$TEMPLATES/faro-phone-build.path" "$TEMPLATES/faro-phone-build.service" /etc/systemd/system/
# Speech to text on this server (faster-whisper, MIT; open Whisper models): what the owner says
# in a spoken conversation is turned into text here, not by an outside service.
id faro-stt >/dev/null 2>&1 || useradd --system --home-dir /var/lib/faro-stt --shell /usr/sbin/nologin faro-stt
install -d -o faro-stt -g faro-stt -m 0750 /var/lib/faro-stt
if [[ ! -x /opt/faro/stt-venv/bin/python3 ]] || ! /opt/faro/stt-venv/bin/python3 -c "import faster_whisper" 2>/dev/null; then
  log "Installing speech to text (faster-whisper)"
  { python3 -m venv /opt/faro/stt-venv && /opt/faro/stt-venv/bin/pip install --quiet --disable-pip-version-check "faster-whisper>=1.1,<2"; } \
    || echo "WARNING: speech to text could not be installed; spoken conversations fall back to the browser's recognition"
fi
# Turn-taking in voice calls (core/src/turns.ts): Silero VAD and Smart Turn v3, small open models run here.
if [[ -x /opt/faro/stt-venv/bin/python3 ]]; then
  sh "$TEMPLATES/faro-turn-models" /opt/faro/stt-venv/bin/python3 /opt/faro/turn-models \
    || echo "WARNING: the turn-taking models could not be installed; in calls the voice decides alone when to answer"
fi
# cosign (Sigstore, Apache-2.0): updates are installed only when the release CI signed is genuine.
COSIGN_VERSION=2.4.1
case "$(dpkg --print-architecture)" in
  amd64) cosign_arch=amd64; cosign_sha=8b24b946dd5809c6bd93de08033bcf6bc0ed7d336b7785787c080f574b89249b ;;
  arm64) cosign_arch=arm64; cosign_sha=3b2e2e3854d0356c45fe6607047526ccd04742d20bd44afb5be91fa2a6e7cb4a ;;
  *) cosign_arch="" ;;
esac
if [[ -n "$cosign_arch" ]] && ! { [[ -x /usr/local/bin/cosign ]] && echo "$cosign_sha  /usr/local/bin/cosign" | sha256sum -c --quiet - 2>/dev/null; }; then
  log "Installing cosign (checks the signature of updates)"
  tmp_cosign="$(mktemp)"
  if curl -fsSL -o "$tmp_cosign" "https://github.com/sigstore/cosign/releases/download/v$COSIGN_VERSION/cosign-linux-$cosign_arch" \
    && echo "$cosign_sha  $tmp_cosign" | sha256sum -c --quiet -; then
    install -m 0755 "$tmp_cosign" /usr/local/bin/cosign
  else
    echo "WARNING: cosign could not be installed; updates from the interface will fail until it is"
  fi
  rm -f "$tmp_cosign"
fi
install -m 0755 "$TEMPLATES/faro-stt" /usr/local/bin/faro-stt
install -m 0644 "$TEMPLATES/faro-stt.service" /etc/systemd/system/
# The engine listens on loopback and trusts faro-core to say who is asking: no other account on
# this server (speech to text, the app builder, a login of yours) may connect to its port. Only
# faro-core, the agent's own account (the engine's internal clients) and root.
install -d -m 0755 /etc/faro
cat > /etc/faro/engine-guard.nft <<GUARD
table inet faro_guard
delete table inet faro_guard
table inet faro_guard {
  chain output {
    type filter hook output priority 0; policy accept;
    oifname "lo" tcp dport 18789 meta skuid != { 0, $(id -u faro), $(id -u faro-agent) } counter reject with tcp reset
  }
}
GUARD
chmod 0644 /etc/faro/engine-guard.nft
install -m 0644 "$TEMPLATES/faro-engine-guard.service" /etc/systemd/system/
# Settings → Restart the engine: faro-core leaves a request, a root unit restarts the engine once.
install -m 0644 "$TEMPLATES/faro-engine-restart.path" "$TEMPLATES/faro-engine-restart.service" /etc/systemd/system/
# The copy in the owner's Google Drive: faro-core leaves a request, a root unit packs and seals it.
install -d -m 0755 "$PREFIX/backup"
install -o root -g root -m 0755 "$REPO_DIR/docker/bin/faro-backup-pack" "$PREFIX/backup/"
install -o root -g root -m 0644 "$REPO_DIR/docker/backup/faro-seal.mjs" "$REPO_DIR/docker/backup/faro-readable.mjs" "$PREFIX/backup/"
install -m 0644 "$TEMPLATES/faro-backup.path" "$TEMPLATES/faro-backup.service" /etc/systemd/system/
# The skills every Faro OS ships with; faro-core hands them to the agent (the brain's own win by name).
rm -rf "$PREFIX/skills.new"
cp -a "$REPO_DIR/skills" "$PREFIX/skills.new"
find "$PREFIX/skills.new" -name __pycache__ -prune -exec rm -rf {} +
chown -R root:root "$PREFIX/skills.new" && chmod -R u=rwX,go=rX "$PREFIX/skills.new"
rm -rf "$PREFIX/skills" && mv "$PREFIX/skills.new" "$PREFIX/skills"
rm -rf /opt/faro/phone-src.new
cp -a "$REPO_DIR/phone" /opt/faro/phone-src.new
rm -rf /opt/faro/phone-src.new/.gradle /opt/faro/phone-src.new/build /opt/faro/phone-src.new/app/build /opt/faro/phone-src.new/local.properties
chown -R root:root /opt/faro/phone-src.new && chmod -R u=rwX,go=rX /opt/faro/phone-src.new
rm -rf /opt/faro/phone-src && mv /opt/faro/phone-src.new /opt/faro/phone-src
install -m 0755 "$TEMPLATES/faro" /usr/local/bin/faro
install -m 0755 "$TEMPLATES/faro-sudo" /usr/local/bin/faro-sudo
if [[ $CAN_UPDATE -eq 1 ]]; then
  install -m 0644 "$TEMPLATES/faro-update.path" "$TEMPLATES/faro-update.service" /etc/systemd/system/
fi

log "Hardening the host"
cat > /etc/ssh/sshd_config.d/60-faro.conf <<'SSH'
# Faro OS: the web door uses passkeys; the SSH door uses keys only.
PasswordAuthentication no
KbdInteractiveAuthentication no
SSH
if [[ $KEEP_SSH_PASSWORDS -eq 1 ]]; then
  rm -f /etc/ssh/sshd_config.d/60-faro.conf
  echo "SSH password login was left as it is (--keep-ssh-passwords)."
elif ! compgen -G "/root/.ssh/authorized_keys" >/dev/null && ! compgen -G "/home/*/.ssh/authorized_keys" >/dev/null; then
  rm -f /etc/ssh/sshd_config.d/60-faro.conf
  echo "WARNING: no SSH authorized_keys found, so password login was left enabled."
  echo "         Add an SSH key and re-run this installer to turn passwords off."
elif sshd -t; then
  systemctl reload ssh 2>/dev/null || systemctl reload sshd 2>/dev/null || true
else
  # Never reload SSH with a configuration that does not pass its own test.
  echo "WARNING: the SSH configuration did not pass 'sshd -t'; SSH was not reloaded."
fi
systemctl enable --now fail2ban >/dev/null 2>&1 || true
cat > /etc/apt/apt.conf.d/20auto-upgrades <<'APT'
APT::Periodic::Update-Package-Lists "1";
APT::Periodic::Unattended-Upgrade "1";
APT
if [[ $SKIP_FIREWALL -eq 0 ]]; then
  ufw default deny incoming >/dev/null
  ufw default allow outgoing >/dev/null
  ufw allow OpenSSH >/dev/null
  ufw allow 80/tcp >/dev/null    # ACME challenge and redirect to HTTPS
  ufw allow 443 >/dev/null       # HTTPS (tcp) and HTTP/3 (udp)
  ufw --force enable >/dev/null
fi

log "Starting services"
# A hand-made drop-in from the first live install; the unit itself carries these settings now.
rm -f /etc/systemd/system/faro-engine.service.d/exec-isolation.conf
systemctl daemon-reload
systemctl enable faro-engine faro-core faro-root faro-browser caddy >/dev/null
systemctl enable faro-engine-guard >/dev/null && systemctl restart faro-engine-guard \
  || echo "WARNING: the engine's port is not limited to Faro (nftables); see: systemctl status faro-engine-guard"
systemctl enable --now faro-engine-restart.path >/dev/null || echo "WARNING: the engine cannot be restarted from Settings; see: systemctl status faro-engine-restart.path"
systemctl enable --now faro-backup.path >/dev/null || echo "WARNING: the Google Drive copy cannot be packed; see: systemctl status faro-backup.path"
systemctl reset-failed faro-trash.service faro-trash.path 2>/dev/null || true
systemctl enable --now faro-trash.path >/dev/null || echo "WARNING: Library deletions will not work; see: systemctl status faro-trash.path"
systemctl enable --now faro-phone-build.path >/dev/null || echo "WARNING: Faro Phone cannot be built; see: systemctl status faro-phone-build.path"
if [[ -x /opt/faro/stt-venv/bin/python3 ]]; then
  systemctl enable faro-stt >/dev/null && systemctl restart faro-stt || echo "WARNING: speech to text did not start; see: systemctl status faro-stt"
fi
# After an update, rebuilt in the background when its source changed (only once the owner chose to build it).
[[ -f /var/lib/faro-build/licence-accepted ]] && systemctl start --no-block faro-phone-build
systemctl restart faro-core faro-root
# Not restarted when it is already up: that would close the pages the owner and the agent have open.
systemctl is-active --quiet faro-browser || systemctl start faro-browser || echo "WARNING: the shared browser did not start; see: journalctl -u faro-browser"
[[ $KEEP_ENGINE -eq 1 ]] || systemctl restart faro-engine
engine_stamp > "$ENGINE_STAMP"
systemctl reload caddy 2>/dev/null || systemctl restart caddy
[[ $CAN_UPDATE -eq 1 ]] && systemctl enable --now faro-update.path >/dev/null

# Tell the agent how this machine works. The engine creates its workspace on first start.
AGENT_NOTES="$STATE_DIR/workspace/AGENTS.md"
for _ in $(seq 1 60); do [[ -f "$AGENT_NOTES" ]] && break; sleep 1; done
if [[ ! -f "$AGENT_NOTES" ]]; then
  echo "WARNING: the agent workspace did not appear; re-run the installer later to add the Faro OS notes."
else
  # As root: the repository may sit in a home the agent account cannot read.
  "$NODE_DIR/bin/node" "$TEMPLATES/notes.mjs" "$AGENT_NOTES" "$TEMPLATES/agent-notes.md"
  chown faro-agent:faro-agent "$AGENT_NOTES"
  # The list of skills the owner sees in the Library (SKILLS.md).
  "$NODE_DIR/bin/node" "$TEMPLATES/skills-index.mjs" "$(dirname "$AGENT_NOTES")" /var/lib/faro-skills "$PREFIX/skills"
  chown faro-agent:faro-agent "$(dirname "$AGENT_NOTES")/SKILLS.md"
fi

server_ip="$(curl -fsS4 --max-time 5 https://api.ipify.org 2>/dev/null || true)"
# Ask public DNS, not the local resolver: a server whose hostname is the domain
# answers itself from /etc/hosts with a loopback address.
domain_ips="$(curl -fsS --max-time 5 -H 'accept: application/dns-json' "https://cloudflare-dns.com/dns-query?name=$DOMAIN&type=A" 2>/dev/null \
  | grep -oE '"data":"[0-9.]+"' | cut -d'"' -f4 | tr '\n' ' ' || true)"
domain_ip="${domain_ips%% *}"
if [[ -n "$server_ip" && -n "$domain_ips" && " $domain_ips" != *" $server_ip "* ]]; then
  echo
  echo "WARNING: $DOMAIN resolves to '${domain_ip:-nothing}', but this server is $server_ip."
  echo "         Point a DNS A record at $server_ip; the HTTPS certificate is issued once it resolves."
fi

log "Faro OS is installed"
if [[ "${IMPORTED:-0}" -eq 1 ]]; then
  cat <<NOTE
The agent was imported from $IMPORT_ENGINE, which was left untouched.
- It now runs as the account faro-agent and cannot see /home. Files it kept outside
  its own state directory are still where they were; move what it needs to /var/lib/faro-agent.
- Accounts signed in through a separate command-line tool may need signing in again.
- To go back: systemctl disable --now faro-engine faro-core faro-root, restore
  /etc/caddy/Caddyfile.before-faro, and re-enable the units listed in /etc/faro/imported-engine-units.
NOTE
fi
if [[ "$(faro status | awk '/^Devices:/{print $2}')" == "0" ]]; then
  echo "Enroll your first device:"
  faro enroll
else
  echo "Open https://$DOMAIN  (run 'faro enroll' if you need to add or recover a device)"
fi
