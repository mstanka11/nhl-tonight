# Architecture

```
 Teamarr XMLTV ──┐                                 ┌─► /stream.ts  (MPEG-TS, H.264 + AAC)
 Dispatcharr ────┤   Node.js data service          │
  (M3U or plugin)│   state.js: games, modes,       │   Xvfb :99 ── Chromium (/tv, 1280×720)
 ESPN API ───────┘   goals, guide, settings ──────►┤            │
                                                   │      FFmpeg x11grab ─► NVENC/libx264 ─┐
                      music folder / stream URL ──►│      audio feeder ─► PCM pump ────────┤─► MPEG-TS mux
                                                   │                                       │
                                                   └─► /epg.xml  /playlist.m3u  /logo.png  ▼
                                                                                    HTTP fan-out to viewers
```

## Components (`src/`)

| File | Role |
|---|---|
| `server.js` | Express on port 8095: pages, API, stream, guide, plugin endpoint |
| `config.js` | Defaults from environment; `data/settings.json` overrides |
| `state.js` | Refreshes sources on a schedule; builds the current state and mode; detects goals; the `/api/tv` payload |
| `sources/xmltv.js` | Parses Teamarr XMLTV into games (event channels carry the ESPN id) |
| `sources/m3u.js` | Channel numbers from the Dispatcharr M3U |
| `sources/espn.js` | ESPN scoreboard, game summaries, standings, league leaders, teams |
| `epg.js` | The channel's own XMLTV guide |
| `stream/pipeline.js` | Xvfb + Chromium + FFmpeg lifecycle, on-demand start/stop, keep-alive, viewer fan-out |
| `stream/audio.js` | Music feeder, real-time PCM pump, fades, goal horn mixing |
| `web/tv/*` | The broadcast screens (vanilla HTML/CSS/JS) |
| `web/*.html` | Status, preview and settings pages |
| `data/team-history.json` | Franchise facts for the history screens |

## Notes

- **Timing:** ESPN refreshes every 15 s while a game is in progress (`ESPN_LIVE_REFRESH_SEC`), 30 s around puck drop and finals, 15 min otherwise. While a game is in progress, scores, clock and goals come from the NHL's own feed (`api-web.nhle.com/v1/score/<date>`) when it is ahead of ESPN, with ESPN as fallback (`LIVE_SOURCE`). Score changes and goals are pushed to the TV page at once over `/api/events` (server-sent events); an optional live delay (`LIVE_DELAY_SEC`) holds them back; summaries every 2 min live,
  once after final; standings and leaders hourly; Teamarr guide every 15 min.
- **Being polite to ESPN** (an unofficial API with no published limits):
  - one set of requests per container, however many people watch (everything is served from a cache);
  - during live polling only today's scoreboard is re-fetched; yesterday's and tomorrow's only when stale or
    while a game on them is still in progress (late games run past midnight);
  - every schedule has ±10 % random spread so copies of the app don't hit ESPN in lock-step;
  - an HTTP 429 or 5xx pauses requests to that host (Retry-After, else 30 s / 60 s doubling, max 15 min);
  - requests identify themselves with a `nhl-tonight/<version>` User-Agent.
  Typical load: about 30–40 requests an hour when idle, roughly 200–300 an hour on a busy live night.
- **Logs:** every line starts with a timestamp in the configured time zone; the first line shows the version.
- **A/V sync:** the PCM pump writes audio at exactly real-time rate with silence filling gaps, so the encoder
  never stalls when a track ends or a music stream drops.
- **Fast tune-in:** the last ~3 s of output is buffered; a new viewer starts at the latest keyframe with fresh
  PAT/PMT. During on-demand warm-up, MPEG-TS null packets keep the connection alive.
- **CPU:** screen animations use compositor-only properties (transforms/opacity); a full-screen
  `background-position` animation cost ~0.9 core in software rendering and was replaced.
- **On-demand:** Chromium stays loaded but blanks itself (≈3% CPU) until the encoder starts.
