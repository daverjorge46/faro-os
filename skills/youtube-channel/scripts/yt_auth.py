#!/usr/bin/env python3
"""Shared OAuth helper for the youtube-channel skill.

Exchanges a long-lived refresh token for a short-lived access token against
Google's OAuth token endpoint. Nothing is written to disk — the access token
lives only for the duration of the calling process.

Required environment (set in the engine's environment):
  YOUTUBE_OAUTH_CLIENT_ID
  YOUTUBE_OAUTH_CLIENT_SECRET
  YOUTUBE_OAUTH_REFRESH_TOKEN

Optional:
  YOUTUBE_CHANNEL_ID   # defaults to the authenticated user's own channel
"""

import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

TOKEN_URL = "https://oauth2.googleapis.com/token"

DATA_API = "https://www.googleapis.com/youtube/v3"
ANALYTICS_API = "https://youtubeanalytics.googleapis.com/v2"


class AuthError(RuntimeError):
    pass


class ApiError(RuntimeError):
    pass


def _require_env(name):
    value = os.environ.get(name, "").strip()
    if not value:
        raise AuthError(
            f"{name} is not set. The YouTube OAuth credentials have not been "
            f"registered on this server yet — say so plainly rather than "
            f"guessing, and do not attempt an unauthenticated fallback."
        )
    return value


def get_access_token():
    """Return a fresh access token, or raise AuthError with a plain explanation."""
    payload = urllib.parse.urlencode(
        {
            "client_id": _require_env("YOUTUBE_OAUTH_CLIENT_ID"),
            "client_secret": _require_env("YOUTUBE_OAUTH_CLIENT_SECRET"),
            "refresh_token": _require_env("YOUTUBE_OAUTH_REFRESH_TOKEN"),
            "grant_type": "refresh_token",
        }
    ).encode("utf-8")

    req = urllib.request.Request(
        TOKEN_URL,
        data=payload,
        headers={"Content-Type": "application/x-www-form-urlencoded"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as resp:
            body = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:400]
        raise AuthError(
            f"Token refresh failed (HTTP {exc.code}). Google said: {detail}\n"
            "Most common causes: the refresh token was revoked, the OAuth "
            "consent screen is still in Testing mode (tokens expire after 7 "
            "days), or the client secret was rotated."
        ) from exc
    except urllib.error.URLError as exc:
        raise AuthError(f"Could not reach Google's token endpoint: {exc.reason}") from exc

    token = body.get("access_token")
    if not token:
        raise AuthError(f"Token endpoint returned no access_token: {body}")
    return token


def api_call(base, path, token, params=None, method="GET", body=None):
    """Call a Google API endpoint and return the decoded JSON response."""
    url = f"{base}/{path}"
    if params:
        url = f"{url}?{urllib.parse.urlencode(params, doseq=True)}"

    data = None
    headers = {"Authorization": f"Bearer {token}"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"

    req = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(req, timeout=60) as resp:
            raw = resp.read().decode("utf-8")
            return json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        detail = exc.read().decode("utf-8", "replace")[:600]
        if exc.code == 403 and "quota" in detail.lower():
            raise ApiError(
                "YouTube API quota exceeded. Stop and report this — do not "
                f"retry around it.\n{detail}"
            ) from exc
        raise ApiError(f"HTTP {exc.code} from {path}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise ApiError(f"Network error calling {path}: {exc.reason}") from exc


def channel_id(token):
    """Resolve the channel to operate on."""
    explicit = os.environ.get("YOUTUBE_CHANNEL_ID", "").strip()
    if explicit:
        return explicit
    body = api_call(DATA_API, "channels", token, {"part": "id", "mine": "true"})
    items = body.get("items") or []
    if not items:
        raise ApiError(
            "The authenticated account owns no YouTube channel. Check that the "
            "OAuth consent was granted with the channel's own Google account."
        )
    return items[0]["id"]


def die(exc):
    """Print a human-readable failure and exit non-zero."""
    print(f"ERROR: {exc}", file=sys.stderr)
    sys.exit(1)
