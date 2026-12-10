#!/usr/bin/env bash
# Creates the signing key of the published Faro Phone (YoYoClaw) and hands it to GitHub Actions.
# Run ONCE, on your own computer (needs keytool from a Java JDK, and the GitHub CLI signed in):
#   bash phone/scripts/create-release-key.sh
# It leaves faro-phone-release.jks and its password with you: keep both in your password manager.
# Losing them means every person would have to reinstall the app if the key ever had to change.
set -euo pipefail
REPO="${REPO:-daverjorge46/faro-os}"
OUT="${1:-$PWD/faro-phone-release.jks}"
command -v keytool >/dev/null || { echo "keytool missing: install a JDK (sudo apt install openjdk-17-jdk-headless)"; exit 1; }
command -v gh >/dev/null || { echo "GitHub CLI missing: https://cli.github.com, then 'gh auth login'"; exit 1; }
[[ -e "$OUT" ]] && { echo "$OUT already exists: not overwriting it"; exit 1; }

umask 077
PW="$(head -c 48 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 40)"
keytool -genkeypair -keystore "$OUT" -storetype PKCS12 -alias faro-phone -keyalg RSA -keysize 4096 \
  -validity 36500 -storepass "$PW" -keypass "$PW" -dname "CN=YoYoClaw Faro Phone, O=YoYoClaw" 2>/dev/null

base64 -w0 "$OUT" | gh secret set FARO_PHONE_RELEASE_KEYSTORE --repo "$REPO"
printf '%s' "$PW" | gh secret set FARO_PHONE_RELEASE_PASSWORD --repo "$REPO"

echo
echo "Done. Saved in GitHub (faro-os → Settings → Secrets → Actions)."
echo "Keep these two in your password manager, then delete the file from this folder:"
echo "  file:     $OUT"
echo "  password: $PW"
echo
echo "Certificate fingerprint (public, not a secret):"
keytool -list -v -keystore "$OUT" -storepass "$PW" -alias faro-phone 2>/dev/null | sed -n 's/^[[:space:]]*SHA256: //p' | head -1
