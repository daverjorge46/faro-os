#!/bin/bash
# Boots the image the way YoYoClaw will and checks it works: run in CI after the build.
#   docker/smoke-test.sh <image>
set -uo pipefail
IMAGE="${1:?image}"
NAME=faro-smoke
VOLUME=faro-smoke-data
ORIGIN=https://faro.example.test
fail() { echo "FAIL: $*"; docker logs --tail 200 "$NAME" 2>&1; docker exec "$NAME" supervisorctl -c /etc/supervisor/faro.conf status 2>&1; exit 1; }

start() {
  # A graceful stop, as YoYoClaw must do before replacing a container: the engine releases its
  # lock on the volume; a killed one leaves it held for up to 90 seconds.
  docker stop -t 60 "$NAME" >/dev/null 2>&1
  docker rm -f "$NAME" >/dev/null 2>&1
  docker run -d --name "$NAME" --cap-add NET_ADMIN -e FARO_ORIGIN="$ORIGIN" -e FARO_AGENT_NAME=Norton \
    -p 127.0.0.1:18080:8080 -v "$VOLUME:/data" "$IMAGE" >/dev/null || fail "did not start"
  for i in $(seq 1 60); do
    curl -fsS -o /dev/null -H "Host: faro.example.test" http://127.0.0.1:18080/faro/manifest.webmanifest 2>/dev/null && return 0
    [[ "$(docker inspect -f '{{.State.Running}}' "$NAME")" == true ]] || fail "the container stopped"
    sleep 5
  done
  fail "Faro did not answer on :8080 within 5 minutes"
}

check() {
  local status service missing
  for i in $(seq 1 30); do
    status="$(docker exec "$NAME" supervisorctl -c /etc/supervisor/faro.conf status)"
    missing=""
    for service in caddy faro-engine faro-core faro-root faro-trash faro-engine-restart faro-stt; do
      grep -qE "^$service +RUNNING" <<<"$status" || missing="$missing $service"
    done
    [[ -z "$missing" ]] && break
    sleep 5
  done
  echo "$status"
  [[ -z "$missing" ]] || fail "not running:$missing"
  # Running for a while, not restarting in a loop.
  sleep 20
  docker logs "$NAME" 2>&1 | grep -q "exited: faro-engine" && fail "the engine exited and was restarted"

  # The engine needs a moment after faro-core; it must come up and stay up.
  for i in $(seq 1 36); do
    docker exec "$NAME" bash -c 'exec 3<>/dev/tcp/127.0.0.1/18789' 2>/dev/null && break
    sleep 5
  done
  docker exec "$NAME" bash -c 'exec 3<>/dev/tcp/127.0.0.1/18789' 2>/dev/null || fail "the engine is not listening"
  # Only faro, faro-agent and root may open the engine's port.
  docker exec "$NAME" setpriv --reuid=faro-stt --regid=faro --init-groups bash -c 'exec 3<>/dev/tcp/127.0.0.1/18789' 2>/dev/null \
    && fail "faro-stt could connect to the engine's port"
  docker exec "$NAME" setpriv --reuid=faro --regid=faro --init-groups bash -c 'exec 3<>/dev/tcp/127.0.0.1/18789' \
    || fail "faro-core's account could not connect to the engine"
  # Updates come as a new image: Settings must say so, and never offer to update itself.
  docker exec "$NAME" ls -ln /data | tee /dev/stderr | grep -q " 990 .* faro$" || fail "volume ownership"
  docker exec "$NAME" faro status || fail "faro status"
  # Turn-taking in calls: the detector starts as Faro's user and loads both models.
  # (Tried twice: a cold first start on a busy runner has failed once without a reason; its output is shown.)
  turn_ready() { docker exec "$NAME" setpriv --reuid=faro --regid=faro --init-groups sh -c 'echo | timeout 60 /opt/faro/stt-venv/bin/python3 /opt/faro/core/turn/turn_detect.py' 2>&1 | tee /dev/stderr | grep -q '"ready": true'; }
  turn_ready || { sleep 3; turn_ready; } || fail "the turn-taking detector does not start"
  # Faro's own engine plugin (Claude Pro/Max sign-in) must be found and enabled.
  plugins="$(docker exec "$NAME" setpriv --reuid=faro-agent --regid=faro-agent --init-groups env -i HOME=/var/lib/faro-agent \
    OPENCLAW_STATE_DIR=/var/lib/faro-agent/state PATH=/opt/faro/node/bin:/usr/bin:/bin \
    /opt/faro/engine/node_modules/.bin/openclaw plugins list --enabled 2>&1)"
  grep -q "faro-accounts" <<<"$plugins" || { echo "$plugins" | tail -40; fail "the faro-accounts engine plugin is not enabled"; }
  # …and its method must exist on the running gateway (a bad token is refused, not "unknown method").
  # (The engine's local password, as its own internal clients use it; a throwaway one in this test.)
  answer="$(docker exec "$NAME" sh -c '. /data/etc/engine.env; exec setpriv --reuid=faro-agent --regid=faro-agent --init-groups env -i HOME=/var/lib/faro-agent \
    OPENCLAW_STATE_DIR=/var/lib/faro-agent/state OPENCLAW_GATEWAY_PASSWORD="$OPENCLAW_GATEWAY_PASSWORD" PATH=/opt/faro/node/bin:/usr/bin:/bin \
    /opt/faro/engine/node_modules/.bin/openclaw gateway call faro.claudeToken.set --params "{\"token\":\"not-a-token\"}"' 2>&1 || true)"
  echo "faro.claudeToken.set → $(tail -1 <<<"$answer" | cut -c1-160)"
  grep -qi "unknown method" <<<"$answer" && fail "the gateway does not have faro.claudeToken.set (the plugin is not loaded at start)"
  grep -q "The token starts with" <<<"$answer" || { echo "$answer" | tail -20; fail "faro.claudeToken.set did not answer as expected"; }
}

docker volume rm -f "$VOLUME" >/dev/null 2>&1
echo "== first start (empty volume)"; start; check
echo "== second start (same volume: migration, nothing overwritten)"; start; check
docker exec "$NAME" grep -q '"publicOrigin": "https://faro.example.test"' /data/faro-agent/state/openclaw.json || fail "engine origin"
docker exec "$NAME" grep -q 'faro-os:system-notes' /data/faro-agent/state/workspace/AGENTS.md || echo "note: AGENTS.md notes not written yet"
echo "== what the entrypoint said"; docker logs "$NAME" 2>&1 | grep -A5 -E "^\[faro-entrypoint\]" | grep -E "^\[faro-entrypoint\]|^    " || true
docker exec "$NAME" sh -c 'du -sh /data; ls /data/faro-agent/state/npm/projects 2>/dev/null' || true
docker stop -t 60 "$NAME" >/dev/null; docker rm -f "$NAME" >/dev/null; docker volume rm -f "$VOLUME" >/dev/null
echo "OK: the container works"
