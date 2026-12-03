#!/usr/bin/env python3
"""Channel organization for your human's own YouTube channel.

READ subcommands run freely. WRITE subcommands refuse to run unless you pass
--confirm, and they always print the exact before/after first. The flag is a
mechanical guard, not permission: per RULES.md you still need explicit
yes before changing anything on the channel.

Read:
  yt-channel.py list-videos [--limit 50]
  yt-channel.py get <videoId>
  yt-channel.py list-playlists
  yt-channel.py playlist-items <playlistId>

Write (require --confirm):
  yt-channel.py set-title <videoId> "New title" --confirm
  yt-channel.py set-description <videoId> --file desc.txt --confirm
  yt-channel.py add-to-playlist <playlistId> <videoId> --confirm
  yt-channel.py create-playlist "Name" [--description "..."] [--private] --confirm

Exit codes: 0=success, 1=auth/API error, 2=bad usage, 3=write blocked (no --confirm)
"""

import argparse
import sys

from yt_auth import DATA_API, ApiError, AuthError, api_call, channel_id, die, get_access_token

WRITE_COMMANDS = {"set-title", "set-description", "add-to-playlist", "create-playlist"}


def uploads_playlist(token, cid):
    body = api_call(DATA_API, "channels", token, {"part": "contentDetails", "id": cid})
    items = body.get("items") or []
    if not items:
        raise ApiError(f"Channel {cid} not found.")
    return items[0]["contentDetails"]["relatedPlaylists"]["uploads"]


def fetch_video(token, video_id):
    body = api_call(DATA_API, "videos", token, {"part": "snippet,status,statistics", "id": video_id})
    items = body.get("items") or []
    if not items:
        raise ApiError(f"Video {video_id} not found, or not visible to this account.")
    return items[0]


def cmd_list_videos(token, cid, args):
    playlist = uploads_playlist(token, cid)
    fetched, page = 0, None
    while fetched < args.limit:
        params = {
            "part": "snippet,contentDetails",
            "playlistId": playlist,
            "maxResults": min(50, args.limit - fetched),
        }
        if page:
            params["pageToken"] = page
        body = api_call(DATA_API, "playlistItems", token, params)
        for item in body.get("items", []):
            snip = item["snippet"]
            vid = item["contentDetails"]["videoId"]
            print(f"{vid}  {snip.get('publishedAt', '')[:10]}  {snip.get('title', '')}")
            fetched += 1
        page = body.get("nextPageToken")
        if not page:
            break
    print(f"\n{fetched} video(s).")


def cmd_get(token, args):
    v = fetch_video(token, args.video_id)
    snip, stats = v["snippet"], v.get("statistics", {})
    print(f"id          : {v['id']}")
    print(f"title       : {snip.get('title')}")
    print(f"published   : {snip.get('publishedAt')}")
    print(f"privacy     : {v.get('status', {}).get('privacyStatus')}")
    print(f"views       : {stats.get('viewCount')}")
    print(f"likes       : {stats.get('likeCount')}")
    print(f"comments    : {stats.get('commentCount')}")
    print(f"tags        : {', '.join(snip.get('tags', []) or []) or '(none)'}")
    print(f"\ndescription :\n{snip.get('description', '')}")


def cmd_list_playlists(token, cid):
    page = None
    count = 0
    while True:
        params = {"part": "snippet,contentDetails", "channelId": cid, "maxResults": 50}
        if page:
            params["pageToken"] = page
        body = api_call(DATA_API, "playlists", token, params)
        for item in body.get("items", []):
            n = item["contentDetails"]["itemCount"]
            print(f"{item['id']}  {n:>4} items  {item['snippet']['title']}")
            count += 1
        page = body.get("nextPageToken")
        if not page:
            break
    print(f"\n{count} playlist(s).")


def cmd_playlist_items(token, args):
    page = None
    while True:
        params = {"part": "snippet,contentDetails", "playlistId": args.playlist_id, "maxResults": 50}
        if page:
            params["pageToken"] = page
        body = api_call(DATA_API, "playlistItems", token, params)
        for item in body.get("items", []):
            print(f"{item['contentDetails']['videoId']}  {item['snippet'].get('title', '')}")
        page = body.get("nextPageToken")
        if not page:
            break


def guard(args):
    """Refuse a write unless --confirm was passed."""
    if not getattr(args, "confirm", False):
        print(
            "BLOCKED: this is a write to the live channel and --confirm was not "
            "passed.\nShow your human the exact change first, get their yes, "
            "then re-run with --confirm.",
            file=sys.stderr,
        )
        sys.exit(3)


def cmd_set_title(token, args):
    v = fetch_video(token, args.video_id)
    snip = v["snippet"]
    print(f"BEFORE: {snip.get('title')}")
    print(f"AFTER : {args.title}")
    guard(args)
    snip["title"] = args.title
    api_call(DATA_API, "videos", token, {"part": "snippet"}, method="PUT",
             body={"id": v["id"], "snippet": snip})
    print("Title updated.")


def cmd_set_description(token, args):
    v = fetch_video(token, args.video_id)
    snip = v["snippet"]
    with open(args.file, encoding="utf-8") as fh:
        new_desc = fh.read()
    print(f"BEFORE ({len(snip.get('description', ''))} chars):\n{snip.get('description', '')}\n")
    print(f"AFTER ({len(new_desc)} chars):\n{new_desc}")
    guard(args)
    snip["description"] = new_desc
    api_call(DATA_API, "videos", token, {"part": "snippet"}, method="PUT",
             body={"id": v["id"], "snippet": snip})
    print("\nDescription updated.")


def cmd_add_to_playlist(token, args):
    v = fetch_video(token, args.video_id)
    print(f"Add '{v['snippet'].get('title')}' ({args.video_id}) to playlist {args.playlist_id}")
    guard(args)
    api_call(DATA_API, "playlistItems", token, {"part": "snippet"}, method="POST",
             body={"snippet": {"playlistId": args.playlist_id,
                               "resourceId": {"kind": "youtube#video", "videoId": args.video_id}}})
    print("Added.")


def cmd_create_playlist(token, args):
    privacy = "private" if args.private else "public"
    print(f"Create {privacy} playlist: {args.name}")
    if args.description:
        print(f"Description: {args.description}")
    guard(args)
    body = api_call(DATA_API, "playlists", token, {"part": "snippet,status"}, method="POST",
                    body={"snippet": {"title": args.name, "description": args.description or ""},
                          "status": {"privacyStatus": privacy}})
    print(f"Created playlist {body['id']}")


def build_parser():
    parser = argparse.ArgumentParser(description=__doc__,
                                     formatter_class=argparse.RawDescriptionHelpFormatter)
    sub = parser.add_subparsers(dest="command", required=True)

    p = sub.add_parser("list-videos"); p.add_argument("--limit", type=int, default=50)
    p = sub.add_parser("get"); p.add_argument("video_id")
    sub.add_parser("list-playlists")
    p = sub.add_parser("playlist-items"); p.add_argument("playlist_id")

    p = sub.add_parser("set-title")
    p.add_argument("video_id"); p.add_argument("title"); p.add_argument("--confirm", action="store_true")

    p = sub.add_parser("set-description")
    p.add_argument("video_id"); p.add_argument("--file", required=True)
    p.add_argument("--confirm", action="store_true")

    p = sub.add_parser("add-to-playlist")
    p.add_argument("playlist_id"); p.add_argument("video_id"); p.add_argument("--confirm", action="store_true")

    p = sub.add_parser("create-playlist")
    p.add_argument("name"); p.add_argument("--description"); p.add_argument("--private", action="store_true")
    p.add_argument("--confirm", action="store_true")
    return parser


def main():
    args = build_parser().parse_args()
    try:
        token = get_access_token()
        if args.command == "list-videos":
            cmd_list_videos(token, channel_id(token), args)
        elif args.command == "get":
            cmd_get(token, args)
        elif args.command == "list-playlists":
            cmd_list_playlists(token, channel_id(token))
        elif args.command == "playlist-items":
            cmd_playlist_items(token, args)
        elif args.command == "set-title":
            cmd_set_title(token, args)
        elif args.command == "set-description":
            cmd_set_description(token, args)
        elif args.command == "add-to-playlist":
            cmd_add_to_playlist(token, args)
        elif args.command == "create-playlist":
            cmd_create_playlist(token, args)
    except (AuthError, ApiError) as exc:
        die(exc)


if __name__ == "__main__":
    sys.exit(main())
