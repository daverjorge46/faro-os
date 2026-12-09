#!/usr/bin/env bash
# Run by faro-update.service (root) when the owner presses "Update" in the
# interface. Pulls the repository this server was installed from and re-runs
# the installer, which keeps settings, devices and the agent's state.
set -euo pipefail

# Everything lives in a function so bash has read the whole file before the
# pull below replaces it on disk.
main() {
  local src=/opt/faro/src flag=/run/faro/update-requested domain
  rm -f "$flag"
  # shellcheck disable=SC1091
  . /etc/faro/faro.env
  domain="${FARO_ORIGIN#https://}"
  [[ -n "$domain" && -d "$src/.git" ]] || { echo "Faro OS update: missing domain or source checkout" >&2; exit 1; }

  local repo commit tmp
  repo="$(jq -r '.repo // empty' /opt/faro/VERSION 2>/dev/null || true)"
  [[ "$repo" =~ ^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$ ]] || { echo "Faro OS update: unknown repository" >&2; exit 1; }

  if [[ "${FARO_UPDATE_UNSIGNED:-}" == "yes" ]]; then
    # Only for a development server that follows a branch on purpose (set in /etc/faro/faro.env).
    echo "Faro OS update: fetching main WITHOUT checking a signature (FARO_UPDATE_UNSIGNED=yes)"
    timeout 180 git -C "$src" -c safe.directory="$src" fetch --quiet --depth 1 origin main
    commit="$(git -C "$src" -c safe.directory="$src" rev-parse FETCH_HEAD)"
  else
    # The release CI publishes after every check passed, signed with the workflow's own identity:
    # nothing is installed unless that signature is good and names this repository's main branch.
    echo "Faro OS update: checking the signed release"
    tmp="$(mktemp -d)"
    local base="https://github.com/$repo/releases/download/latest-release"
    timeout 60 curl -fsSL -o "$tmp/release.json" "$base/release.json"
    timeout 60 curl -fsSL -o "$tmp/release.json.bundle" "$base/release.json.bundle"
    # FARO_UPDATE_SIGNATURE=report (while signing is being rolled out): the result is written down
    # and the update goes on; anything else: a signature that is not good stops the update.
    local verdict=good
    timeout 120 /usr/local/bin/cosign verify-blob --bundle "$tmp/release.json.bundle" \
      --certificate-identity "https://github.com/$repo/.github/workflows/ci.yml@refs/heads/main" \
      --certificate-oidc-issuer https://token.actions.githubusercontent.com \
      "$tmp/release.json" >"$tmp/cosign.log" 2>&1 || verdict="bad: $(tail -n 2 "$tmp/cosign.log" | tr -d '\000-\037"' | cut -c1-300)"
    printf '{"verdict":"%s","at":"%s","mode":"%s"}\n' "$verdict" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${FARO_UPDATE_SIGNATURE:-enforce}" > /var/lib/faro/update-signature.json
    chmod 0644 /var/lib/faro/update-signature.json
    if [[ "$verdict" != good && "${FARO_UPDATE_SIGNATURE:-enforce}" != report ]]; then
      echo "Faro OS update: the release's signature is not valid ($verdict); nothing installed" >&2
      exit 1
    fi
    [[ "$(jq -r '.repo' "$tmp/release.json")" == "$repo" ]] || { echo "Faro OS update: the release is for another repository" >&2; exit 1; }
    commit="$(jq -r '.commit' "$tmp/release.json")"
    rm -rf "$tmp"
    [[ "$commit" =~ ^[0-9a-f]{40}$ ]] || { echo "Faro OS update: the release names no commit" >&2; exit 1; }
    echo "Faro OS update: signature good; fetching ${commit:0:7}"
    timeout 180 git -C "$src" -c safe.directory="$src" fetch --quiet --depth 1 origin "$commit"
  fi
  git -C "$src" -c safe.directory="$src" reset --quiet --hard "$commit"
  [[ "$(git -C "$src" -c safe.directory="$src" rev-parse HEAD)" == "$commit" ]] || { echo "Faro OS update: wrong commit after fetching" >&2; exit 1; }

  echo "Faro OS update: installing $(git -C "$src" -c safe.directory="$src" rev-parse --short HEAD)"
  exec "$src/install/install.sh" --domain "$domain"
}

main "$@"
exit
