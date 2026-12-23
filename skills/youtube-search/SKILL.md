---
name: youtube-search
description: How to find the right YouTube video, channel, song or playlist and play it. Read it for any request to search YouTube, find a video, a tutorial, a song, music, a documentary, cartoons for a child, or to put a video on the screen or the TV.
---

# Finding the right thing on YouTube

The goal is the video the owner really wants, of good quality, at the first attempt, not the first
result that matches some words.

## 1. Understand what they want

- A specific video or song ("la canción X de Y"), a kind of video ("a tutorial to change a tap"),
  music to listen to, something for a child, the latest from a channel?
- Their language, country and who will watch (a child → see `children`; an older person → clear,
  well-known channels).

## 2. Search well

**With Google connected** (skill `google-direct`, scope youtube): use the YouTube Data API.

1. `GET https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&maxResults=15&q=<query>`
   with `relevanceLanguage` (es, en…) and `regionCode` (US, ES, MX…). Add as needed:
   `videoDuration=short|medium|long`, `order=relevance|date|viewCount`, `publishedAfter=<ISO date>`,
   `videoEmbeddable=true` (to play it on the animated screen), `safeSearch=strict` (children).
2. Then `GET https://www.googleapis.com/youtube/v3/videos?part=contentDetails,statistics,snippet,status&id=<ids>`
   for duration, views, likes, channel and whether it can be embedded.
3. Try two or three different queries when the first results are weak (the exact title, the artist
   plus "official", the Spanish and the English name).

**Without Google**: search the web for the video (`site:youtube.com <query>`), or open
`https://www.youtube.com/results?search_query=<query>` in the shared browser and read the results.

## 3. Choose like a person would

- The official upload or the original channel first (the artist's channel, "Official", "VEVO",
  "- Topic" for songs), not re-uploads, lyric copies or clickbait.
- For a tutorial: a clear title, a reasonable length, many views AND a good like ratio, recent if the
  subject changes (software, prices).
- Leave out Shorts, live streams, compilations and very long videos unless that is what they asked.
- If the owner named something exact, check the title and channel really match before playing it.

## 4. Play it or show it

- On the animated screen: a `video` card with the video's URL (see `faro-screen`). It must be
  embeddable (`status.embeddable`).
- On the owner's phone or TV: open it in the YouTube app with the `faro-phone` skill.
- In the chat: the title, channel, duration and link, and one line on why you chose it.
- When the choice is not obvious, offer the best two or three with that same information and let
  them pick.

## 5. Music

- One song: the official audio or video. "Music to …" (relax, cook, sleep): a well-known playlist or
  a long mix from a reputable channel, said as such.
- The owner's own playlists and YouTube Music: use their account with Google connected, or the
  YouTube Music app on the phone.
