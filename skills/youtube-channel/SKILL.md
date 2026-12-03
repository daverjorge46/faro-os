---
name: youtube-channel
description: Read YouTube Analytics and organize your own channel (playlists, titles, descriptions) through the official Data API v3 and Analytics API v2 with owner OAuth. Reads run autonomously; every write requires the user's explicit approval.
homepage: https://developers.google.com/youtube/analytics
metadata:
  {
    "openclaw":
      {
        "emoji": "📊",
        "skillKey": "youtube-channel",
        "requires":
          {
            "bins": ["python3"],
            "env":
              [
                "YOUTUBE_OAUTH_CLIENT_ID",
                "YOUTUBE_OAUTH_CLIENT_SECRET",
                "YOUTUBE_OAUTH_REFRESH_TOKEN",
              ],
          },
      },
  }
---

# YouTube Channel (Analytics + Organization)

Owner-level access to **your human's own YouTube channel** through the
**official APIs only** — YouTube Data API v3 and YouTube Analytics API v2,
authenticated with OAuth as the channel owner.

This is different from `youtube-processor`, which reads *public* data about
*any* video (transcripts, metadata). Use this skill for **the channel your
human owns**: performance numbers and channel organization.

## The rule that governs this skill

> **Reading is autonomous. Writing to the channel requires explicit approval.**

- Every `yt-analytics.py` subcommand is a read. Run them freely.
- Every write in `yt-channel.py` refuses to execute without `--confirm`, and
  prints the exact before/after first.
- `--confirm` is a mechanical guard, **not** permission. Show your human the
  change, wait for their yes, *then* re-run with the flag. Never pass
  `--confirm` on the first attempt.

## Analytics (read — go ahead)

```bash
python3 {baseDir}/scripts/yt-analytics.py overview --days 28
python3 {baseDir}/scripts/yt-analytics.py top-videos --days 28 --limit 10
python3 {baseDir}/scripts/yt-analytics.py traffic --days 28
python3 {baseDir}/scripts/yt-analytics.py subscribers --days 28
python3 {baseDir}/scripts/yt-analytics.py retention <videoId>
```

`overview` returns views, watch time, average view duration, average view
percentage, subscribers gained/lost, likes and comments for the window.
`top-videos` returns video IDs — pair it with `yt-channel.py get <videoId>` to
resolve titles.

## Channel organization

Read:

```bash
python3 {baseDir}/scripts/yt-channel.py list-videos --limit 50
python3 {baseDir}/scripts/yt-channel.py get <videoId>
python3 {baseDir}/scripts/yt-channel.py list-playlists
python3 {baseDir}/scripts/yt-channel.py playlist-items <playlistId>
```

Write — **ask first**:

```bash
python3 {baseDir}/scripts/yt-channel.py set-title <videoId> "New title" --confirm
python3 {baseDir}/scripts/yt-channel.py set-description <videoId> --file new-desc.txt --confirm
python3 {baseDir}/scripts/yt-channel.py add-to-playlist <playlistId> <videoId> --confirm
python3 {baseDir}/scripts/yt-channel.py create-playlist "Name" --description "..." --confirm
```

Descriptions are passed as a **file**, not an argument — they are long and
multi-line, and a file keeps newlines and quoting intact. Write the draft to the
workspace first so your human can read it before approving.

## How to run an analytics review

When asked how the channel is doing, don't dump raw tables:

1. `overview` for the headline numbers, and the same window one period earlier
   for comparison — a number without a trend is not an insight.
2. `top-videos` to see what carried the period, then `get` on the top two or
   three for their titles.
3. `traffic` to see where views came from (browse, search, suggested, external).
4. Lead with what changed and what you'd do about it. Put the tables underneath
   for the reader who wants them.

## Failure modes you will actually hit

| Symptom | Cause | What to do |
|---|---|---|
| `YOUTUBE_OAUTH_* is not set` | Credentials not registered on this server | Say so plainly. Do not improvise an unauthenticated fallback. |
| Token refresh fails after ~7 days | OAuth consent screen still in **Testing** mode — Google expires those refresh tokens weekly | Ask for the consent screen to be published to Production. |
| `quota exceeded` | Daily Data API quota (10,000 units default) burned | **Stop and report.** Do not retry around a quota — that is a ToS problem, not a transient error. |
| `Video not found` on a video that is publicly visible | The OAuth account does not own the channel | Confirm which Google account granted consent. |

## Boundaries

- Official APIs only. Never scrape youtube.com, never drive a logged-in web
  session, never use an unofficial endpoint.
- Respect quotas. If you hit one, stop — do not work around it.
- Never publish, schedule, or delete a video with this skill; it deliberately
  has no such command.
