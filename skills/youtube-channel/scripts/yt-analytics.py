#!/usr/bin/env python3
"""Read-only YouTube Analytics for your human's own channel.

Every subcommand here is a READ. Nothing in this script changes the channel,
so it is safe to run without asking first.

Usage:
  yt-analytics.py overview [--days 28]
  yt-analytics.py top-videos [--days 28] [--limit 10]
  yt-analytics.py traffic [--days 28]
  yt-analytics.py retention <videoId>
  yt-analytics.py subscribers [--days 28]

Exit codes: 0=success, 1=auth/API error, 2=bad usage
"""

import argparse
import datetime as dt
import sys

from yt_auth import ANALYTICS_API, ApiError, AuthError, api_call, channel_id, die, get_access_token


def date_range(days):
    end = dt.date.today()
    start = end - dt.timedelta(days=days)
    return start.isoformat(), end.isoformat()


def query(token, cid, days, metrics, dimensions=None, sort=None, filters=None, limit=None):
    start, end = date_range(days)
    params = {
        "ids": f"channel=={cid}",
        "startDate": start,
        "endDate": end,
        "metrics": metrics,
    }
    if dimensions:
        params["dimensions"] = dimensions
    if sort:
        params["sort"] = sort
    if filters:
        params["filters"] = filters
    if limit:
        params["maxResults"] = limit
    return api_call(ANALYTICS_API, "reports", token, params)


def render(body, title):
    headers = [h["name"] for h in body.get("columnHeaders", [])]
    rows = body.get("rows") or []
    print(f"\n{title}")
    print("-" * len(title))
    if not rows:
        print("(no data for this period)")
        return
    widths = [max(len(h), 12) for h in headers]
    for row in rows:
        for i, cell in enumerate(row):
            widths[i] = max(widths[i], len(str(cell)))
    print("  ".join(h.ljust(widths[i]) for i, h in enumerate(headers)))
    for row in rows:
        print("  ".join(str(c).ljust(widths[i]) for i, c in enumerate(row)))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)

    for name in ("overview", "top-videos", "traffic", "subscribers"):
        p = sub.add_parser(name)
        p.add_argument("--days", type=int, default=28)
        if name == "top-videos":
            p.add_argument("--limit", type=int, default=10)

    p = sub.add_parser("retention")
    p.add_argument("video_id")
    p.add_argument("--days", type=int, default=90)

    args = parser.parse_args()

    try:
        token = get_access_token()
        cid = channel_id(token)

        if args.command == "overview":
            body = query(
                token, cid, args.days,
                "views,estimatedMinutesWatched,averageViewDuration,"
                "averageViewPercentage,subscribersGained,subscribersLost,likes,comments",
            )
            render(body, f"Channel overview — last {args.days} days")

        elif args.command == "top-videos":
            body = query(
                token, cid, args.days,
                "views,estimatedMinutesWatched,averageViewDuration,subscribersGained",
                dimensions="video", sort="-views", limit=args.limit,
            )
            render(body, f"Top {args.limit} videos by views — last {args.days} days")
            print("\nNote: rows are video IDs. Use yt-channel.py get <videoId> for titles.")

        elif args.command == "traffic":
            body = query(
                token, cid, args.days,
                "views,estimatedMinutesWatched",
                dimensions="insightTrafficSourceType", sort="-views",
            )
            render(body, f"Traffic sources — last {args.days} days")

        elif args.command == "subscribers":
            body = query(
                token, cid, args.days,
                "subscribersGained,subscribersLost",
                dimensions="day", sort="day",
            )
            render(body, f"Subscriber movement by day — last {args.days} days")

        elif args.command == "retention":
            body = query(
                token, cid, args.days,
                "audienceWatchRatio,relativeRetentionPerformance",
                dimensions="elapsedVideoTimeRatio",
                filters=f"video=={args.video_id}",
            )
            render(body, f"Audience retention — {args.video_id}")

    except (AuthError, ApiError) as exc:
        die(exc)


if __name__ == "__main__":
    sys.exit(main())
