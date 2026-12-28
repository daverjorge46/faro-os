#!/bin/bash
# Faro OS container start: prepares the /data volume and the configuration from the environment,
# then hands over to supervisord. Safe on every start: it never overwrites what the person made.
#
# Environment (set by the host, YoYoClaw's provisioner):
#   FARO_ORIGIN        https://<their-host>   (required: sign-in passkeys are bound to this host)
#   FARO_SYSTEM_NAME   default "YoYoClaw"      (editable later in Settings)
#   FARO_AGENT_NAME    default "Lumen"         (editable later in Settings)
#   FARO_MANAGED_BY    default "YoYoClaw"      (who installs updates and issues sign-in links)
#   FARO_MANAGED_URL   optional https address where the person gets a sign-in link (shown on sign-in)
#   FARO_STT_MODEL     optional, faster-whisper model name (default "small")
#   FARO_GOOGLE_CLIENT_ID, FARO_GOOGLE_BROKER, FARO_GOOGLE_BROKER_TOKEN
#                      optional: Connect with Google through the host's Google project (its secret
#                      stays at the host). Kept in a file only Faro's core reads, then taken out
#                      of the environment so no other service (or the agent) sees the key.
#   FARO_HOUSE_AI_PROVIDER, FARO_HOUSE_AI_MODEL, FARO_HOUSE_AI_KEY
#                      optional: the host's own AI for an owner with no account of their own (a
#                      provider such as deepseek, a model such as deepseek/deepseek-v4-flash, its
#                      key), and FARO_HOUSE_GEMINI_KEY for the realtime voice of calls. Kept the
#                      same way, for the core alone.
set -euo pipefail

log() { printf '[faro-entrypoint] %s\n' "$*"; }
die() { printf '[faro-entrypoint] error: %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "the container must start as root; each service drops to its own account."

FARO_ORIGIN="${FARO_ORIGIN:-}"
FARO_ORIGIN="${FARO_ORIGIN%/}"
[[ "$FARO_ORIGIN" =~ ^https://([a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+)(:[0-9]{1,5})?$ ]] \
  || die "FARO_ORIGIN must be https://<hostname> (lowercase), the address people open. Got: '${FARO_ORIGIN}'"
DOMAIN="${BASH_REMATCH[1]}"
SYSTEM_NAME="${FARO_SYSTEM_NAME:-YoYoClaw}"
AGENT_NAME="${FARO_AGENT_NAME:-Lumen}"
MANAGED_BY="${FARO_MANAGED_BY:-YoYoClaw}"
for value in "$SYSTEM_NAME" "$AGENT_NAME" "$MANAGED_BY"; do
  [[ "$value" =~ ^[^\"\'\\\$\`|]{1,40}$ ]] || die "names must be 1-40 characters without quotes, backslashes, |, \$ or backticks."
done
MANAGED_URL="${FARO_MANAGED_URL:-}"
[[ -z "$MANAGED_URL" || "$MANAGED_URL" =~ ^https://[A-Za-z0-9.:/_?=\&%-]+$ ]] || die "FARO_MANAGED_URL must be an https address"
[[ -d /data ]] || die "no /data volume."
# Chrome and D-Bus expect a machine id; an image has none, so each container makes its own.
[[ -s /etc/machine-id ]] || dbus-uuidgen > /etc/machine-id

# --- The volume: one directory per account, as /var/lib/* on a server ---------------------
# Ownership is set on each directory itself (not recursively): what is inside is the services' own.
mkvol() { # path owner group mode
  [[ -d "$1" ]] || mkdir -p "$1"
  chown "$2:$3" "$1"
  chmod "$4" "$1"
}
mkvol /data/etc root root 0700
mkvol /data/faro faro faro 0700
mkvol /data/faro-agent faro-agent faro-agent 0700
mkvol /data/faro-agent/state faro-agent faro-agent 0700
mkvol /data/faro-skills faro faro-agent 2750
mkvol /data/faro-inbox faro faro-agent 2750
mkvol /data/faro-inbox/trash-requests faro faro-agent 2770
mkvol /data/faro-inbox/documents-drop faro faro-agent 2770
mkvol /data/faro-stt faro-stt faro 0750
mkvol /run/faro faro faro 0750
mkvol /run/faro-root root faro-agent 0750
mkvol /run/faro-stt faro-stt faro 0750

# The engine's internal clients authenticate with this local secret; it never leaves the volume's root-only directory.
if [[ ! -s /data/etc/engine.env ]]; then
  ( umask 077; printf 'OPENCLAW_GATEWAY_PASSWORD=%s\n' "$(head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n')" > /data/etc/engine.env )
  log "created the engine's local password"
fi
chmod 0600 /data/etc/engine.env

# The one published Faro Phone (signed in CI): offered for download, its passkeys accepted.
# Faro checks both values and ignores them unless they are well formed.
PHONE_APP_URL="${FARO_PHONE_APP_URL:-$(jq -r '.url // ""' /opt/faro/phone-published.json 2>/dev/null)}"
PHONE_APP_FINGERPRINT="${FARO_PHONE_APP_FINGERPRINT:-$(jq -r '.fingerprint // ""' /opt/faro/phone-published.json 2>/dev/null)}"
PHONE_APP_PACKAGE="${FARO_PHONE_APP_PACKAGE:-$(jq -r '.package // ""' /opt/faro/phone-published.json 2>/dev/null)}"
[[ "$PHONE_APP_URL" =~ ^https://[A-Za-z0-9./_-]+$ ]] || PHONE_APP_URL=""
[[ "$PHONE_APP_FINGERPRINT" =~ ^([0-9A-F]{2}:){31}[0-9A-F]{2}$ ]] || PHONE_APP_FINGERPRINT=""

# --- Faro's own settings: from the environment, on every start -----------------------------
cat > /etc/faro/faro.env <<ENV
FARO_ORIGIN=$FARO_ORIGIN
FARO_HOST=127.0.0.1
FARO_PORT=8787
FARO_DATA_DIR=/var/lib/faro
FARO_SHELL_DIR=/opt/faro/shell
FARO_ENGINE_URL=ws://127.0.0.1:18789
FARO_ENGINE_USER=owner@faro.local
FARO_SYSTEM_NAME="$SYSTEM_NAME"
FARO_AGENT_NAME="$AGENT_NAME"
FARO_MANAGED_BY="$MANAGED_BY"
FARO_MANAGED_URL=$MANAGED_URL
FARO_PHONE_APP_URL=$PHONE_APP_URL
FARO_PHONE_APP_FINGERPRINT=$PHONE_APP_FINGERPRINT
FARO_PHONE_APP_PACKAGE=$PHONE_APP_PACKAGE
ENV
chmod 0644 /etc/faro/faro.env

# --- Connect with Google through the host (optional) -----------------------------------------
BROKER_FILE=/etc/faro/google-broker.env
if [[ -n "${FARO_GOOGLE_BROKER:-}" && -n "${FARO_GOOGLE_BROKER_TOKEN:-}" && -n "${FARO_GOOGLE_CLIENT_ID:-}" ]]; then
  [[ "$FARO_GOOGLE_BROKER" =~ ^https://[A-Za-z0-9.:/_-]+$ && "$FARO_GOOGLE_BROKER_TOKEN" =~ ^[A-Za-z0-9_-]{20,200}$ && "$FARO_GOOGLE_CLIENT_ID" =~ ^[A-Za-z0-9._-]{10,200}$ ]] \
    || die "FARO_GOOGLE_* values are not valid"
  umask 077
  printf 'FARO_GOOGLE_CLIENT_ID=%s\nFARO_GOOGLE_BROKER=%s\nFARO_GOOGLE_BROKER_TOKEN=%s\n' "$FARO_GOOGLE_CLIENT_ID" "$FARO_GOOGLE_BROKER" "$FARO_GOOGLE_BROKER_TOKEN" > "$BROKER_FILE"
  umask 022
  chown faro:faro "$BROKER_FILE" && chmod 0600 "$BROKER_FILE"
else
  rm -f "$BROKER_FILE"
fi
unset FARO_GOOGLE_CLIENT_ID FARO_GOOGLE_BROKER FARO_GOOGLE_BROKER_TOKEN

# --- The host's own AI (optional) ---------------------------------------------------------------
HOUSE_FILE=/etc/faro/house-ai.env
rm -f "$HOUSE_FILE"
umask 077
if [[ -n "${FARO_HOUSE_AI_PROVIDER:-}" && -n "${FARO_HOUSE_AI_MODEL:-}" && -n "${FARO_HOUSE_AI_KEY:-}" ]]; then
  [[ "$FARO_HOUSE_AI_PROVIDER" =~ ^[a-z0-9-]{2,31}$ && "$FARO_HOUSE_AI_MODEL" =~ ^[a-z0-9-]{2,31}/[A-Za-z0-9._:-]{2,80}$ && "$FARO_HOUSE_AI_KEY" =~ ^[A-Za-z0-9._-]{8,300}$ ]] \
    || die "FARO_HOUSE_AI_* values are not valid"
  printf 'FARO_HOUSE_AI_PROVIDER=%s\nFARO_HOUSE_AI_MODEL=%s\nFARO_HOUSE_AI_KEY=%s\n' "$FARO_HOUSE_AI_PROVIDER" "$FARO_HOUSE_AI_MODEL" "$FARO_HOUSE_AI_KEY" >> "$HOUSE_FILE"
fi
# Its Gemini key: the realtime voice of calls (and pictures).
if [[ -n "${FARO_HOUSE_GEMINI_KEY:-}" ]]; then
  [[ "$FARO_HOUSE_GEMINI_KEY" =~ ^[A-Za-z0-9._-]{20,200}$ ]] || die "FARO_HOUSE_GEMINI_KEY is not valid"
  printf 'FARO_HOUSE_GEMINI_KEY=%s\n' "$FARO_HOUSE_GEMINI_KEY" >> "$HOUSE_FILE"
fi
umask 022
if [[ -f "$HOUSE_FILE" ]]; then chown faro:faro "$HOUSE_FILE" && chmod 0600 "$HOUSE_FILE"; fi
unset FARO_HOUSE_AI_PROVIDER FARO_HOUSE_AI_MODEL FARO_HOUSE_AI_KEY FARO_HOUSE_GEMINI_KEY

# --- The engine's configuration ---------------------------------------------------------------
ENGINE_CONFIG=/data/faro-agent/state/openclaw.json
NODE=/opt/faro/node/bin/node
as_agent() { setpriv --reuid=faro-agent --regid=faro-agent --init-groups --no-new-privs env -i \
  HOME=/var/lib/faro-agent OPENCLAW_STATE_DIR=/var/lib/faro-agent/state PATH="/opt/faro/node/bin:/usr/local/bin:/usr/bin:/bin" "$@"; }
if [[ ! -f "$ENGINE_CONFIG" ]]; then
  sed "s|__DOMAIN__|$DOMAIN|g; s|__AGENT__|$AGENT_NAME|g" /opt/faro/templates/openclaw.json > "$ENGINE_CONFIG"
  log "created the engine configuration for $DOMAIN"
else
  # The engine is not running yet: this is the moment it may be rewritten (as on a server update).
  "$NODE" /opt/faro/templates/migrate-engine-config.mjs "$ENGINE_CONFIG"
  # The host may have moved this person to another address.
  "$NODE" -e 'const fs=require("fs");const [file,origin]=process.argv.slice(1);const c=JSON.parse(fs.readFileSync(file,"utf8"));
    if((c.gateway??={}).publicOrigin!==origin){c.gateway.publicOrigin=origin;fs.writeFileSync(file,JSON.stringify(c,null,2)+"\n");console.log("[faro-entrypoint] engine address is now "+origin)}' \
    "$ENGINE_CONFIG" "$FARO_ORIGIN"
fi
chown faro-agent:faro-agent "$ENGINE_CONFIG" && chmod 0600 "$ENGINE_CONFIG"

# Official provider plugins the engine does not bundle; they live in the person's state. Needs the
# network once; a failure costs that provider until the next start, not the start itself.
plugin_present() {
  "$NODE" -e 'const c=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));process.exit(c.plugins?.entries?.[process.argv[2]]?0:1)' "$ENGINE_CONFIG" "$1" 2>/dev/null
}
for entry in groq:@openclaw/groq-provider meta:@openclaw/meta-provider deepseek:@openclaw/deepseek-provider whatsapp:@openclaw/whatsapp; do
  plugin_present "${entry%%:*}" && continue
  if out="$(cd /var/lib/faro-agent && as_agent timeout 300 /opt/faro/engine/node_modules/.bin/openclaw plugins install "${entry#*:}" 2>&1)"; then
    log "installed ${entry#*:}"
  else
    log "warning: could not install ${entry#*:}; retried on the next start:"
    tail -n 5 <<<"$out" | sed 's/^/    /'
  fi
done

# WhatsApp keeps its link in the person's state, and refuses a path through a link: here
# /var/lib/faro-agent is a link to the volume, so its folder is given by its real place (only once
# the WhatsApp plugin is installed: without it the engine refuses a WhatsApp setting).
if plugin_present whatsapp; then
"$NODE" -e 'const fs=require("fs");const file=process.argv[1];const c=JSON.parse(fs.readFileSync(file,"utf8"));
  const wa=((c.channels??={}).whatsapp??={});if(!wa.authDir){wa.authDir="/data/faro-agent/state/credentials/whatsapp/default";fs.writeFileSync(file,JSON.stringify(c,null,2)+"\n");console.log("[faro-entrypoint] WhatsApp link kept in the volume itself")}' \
  "$ENGINE_CONFIG"
  chown faro-agent:faro-agent "$ENGINE_CONFIG" && chmod 0600 "$ENGINE_CONFIG"
fi

# Goals, ideas and notes the owner and the agent keep together. Created once, never overwritten.
as_agent /bin/sh -c 'd=/var/lib/faro-agent/state/workspace/faro; mkdir -p "$d"; for f in goals ideas notes expenses hundred-days; do [ -s "$d/$f.json" ] || printf "[]\n" > "$d/$f.json"; done' \
  || log "warning: could not prepare the agent's goals, ideas and notes"

# --- Only faro-core, the agent and root may talk to the engine's port -----------------------
# The engine trusts the identity faro-core states, so no other account (speech to text) may reach
# it. Needs the NET_ADMIN capability, which acts on this container's own network only.
mkdir -p /etc/supervisor/faro.d
rm -f /etc/supervisor/faro.d/stt.conf
if nft -f - 2>/dev/null <<GUARD
table inet faro_guard
delete table inet faro_guard
table inet faro_guard {
  chain output {
    type filter hook output priority 0; policy accept;
    oifname "lo" tcp dport 18789 meta skuid != { 0, $(id -u faro), $(id -u faro-agent) } counter reject with tcp reset
  }
}
GUARD
then
  cat > /etc/supervisor/faro.d/stt.conf <<'STT'
[program:faro-stt]
command=/usr/local/bin/faro-stt
user=faro-stt
environment=HOME="/var/lib/faro-stt",HF_HOME="/var/lib/faro-stt/hf",FARO_STT_MODELS="/var/lib/faro-stt/models",PATH="/opt/faro/stt-venv/bin:/usr/bin:/bin"
priority=140
autorestart=unexpected
startretries=5
stdout_logfile=/dev/stdout
stdout_logfile_maxbytes=0
redirect_stderr=true
STT
  [[ -n "${FARO_STT_MODEL:-}" ]] && sed -i "s|^environment=HOME|environment=FARO_STT_MODEL=\"${FARO_STT_MODEL//[^a-z0-9.-]/}\",HOME|" /etc/supervisor/faro.d/stt.conf
else
  log "warning: the engine's port could not be guarded (start the container with --cap-add NET_ADMIN)."
  log "         Speech to text stays off; spoken conversations use the browser's recognition."
fi

log "starting Faro for $FARO_ORIGIN"
set -a
. /etc/faro/faro.env
set +a
exec /usr/bin/supervisord -n -c /etc/supervisor/faro.conf
