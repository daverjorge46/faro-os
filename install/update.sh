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

  echo "Faro OS update: fetching"
  # With a limit: a stalled connection would otherwise hold every later update back.
  timeout 180 git -C "$src" -c safe.directory="$src" fetch --quiet --depth 1 origin main
  git -C "$src" -c safe.directory="$src" reset --quiet --hard FETCH_HEAD

  echo "Faro OS update: installing $(git -C "$src" -c safe.directory="$src" rev-parse --short HEAD)"
  exec "$src/install/install.sh" --domain "$domain"
}

main "$@"
exit
