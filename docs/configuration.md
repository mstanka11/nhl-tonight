# Configuration

Most options are on the **settings page** — `http://<host>:8095/settings` — with a live preview. Saved values go
to `data/settings.json` and override the environment variables. **Reset to compose defaults** deletes that file.
When the [Dispatcharr plugin](dispatcharr.md) manages the container, the settings page is read-only and the plugin
is the source of truth.

## How the channel decides what to show

| Mode | When | Screens |
|---|---|---|
| `pregame` | Today's games exist, none started | Slate, spotlight (countdown), matchups, goalies, standings, leaders, history |
| `live` | At least one game in progress | Live games first, then upcoming, finals; goal alerts; score bug |
| `mixed` | Some finals, others still to come, none live | Same, with a final-scores grid |
| `results` | All games final | Final-scores grid and a final card per game |
| `offair` | `OFFAIR_DELAY_MIN` after the last final, until `DAY_START_HOUR` and the new guide | Static "That's a wrap" screen with the next game day's slate; silent unless **Off-air music** is on |
| `nogames` | No NHL games today | Next game day, spotlight, standings, leaders, history |

- A game counts as **finished** when its guide slot has ended **and** ESPN marks it final (whichever is later).
- Today's games come only from Teamarr **event** channels (`teamarr-event-<ESPN id>`), matched to ESPN by id.
- Off-air holds until at least `DAY_START_HOUR`; if ESPN lists games but the guide doesn't yet, it waits for Teamarr.

## Settings and environment variables

| Setting | Env variable | Default | Notes |
|---|---|---|---|
| Teamarr XMLTV URL | `XMLTV_URL` | — | Required unless the plugin sets it |
| Dispatcharr M3U URL | `M3U_URL` | — | Channel numbers, matched by channel name (the plugin replaces this) |
| Channel name / number | `CHANNEL_NAME` / `CHANNEL_NUMBER` | NHL Tonight / 1001 | Shown on screen, in the guide and M3U |
| Guide channel id | `EPG_CHANNEL_ID` | `nhl-tonight` | |
| Time zone | `TZ` | `America/Denver` | Any IANA name (`America/New_York`, `Europe/Stockholm`, …). Used for every time on screen and in the guide, and for when the day starts. Settings page: **Schedule → Time zone**; plugin: **Schedule → Time zone** (*Container setting* keeps `TZ`) |
| Clock | `TIME_FORMAT` | `12h` | `12h` (7:05 PM) or `24h` (19:05) |
| Public base URL | `PUBLIC_URL` | (request host) | Used for logo/stream links in the guide and M3U |
| Favorite team | `FAVORITE_TEAM` | `COL` | ESPN abbreviation |
| Extra channels for favorite | `FAVORITE_EXTRA_CHANNELS` | — | e.g. `Altitude=1000` |
| Show live scores | `SHOW_LIVE_SCORES` | true | Off = spoiler mode (no goal alerts) |
| Theme | `THEME` | `dark-ice` | `dark-ice`, `team-colors`, `broadcast`, `neon`, `minimal` |
| Rotation indicator | `INDICATOR` | `dots` | `dots`, `segments`, `counter`, `none` |
| Timer bar | `PROGRESS_BAR` | `full` | `full`, `subtle`, `off` — the line under the header that fills until the next screen |
| Seconds per screen | `SCREEN_SECONDS` | 12 | Slate/finals/standings/leaders +3 s |
| Screens in rotation | (settings page) | all | slate, spotlight, matchups, goalies, finals, standings, leaders, history, ticker |
| Playoff mode | `PLAYOFF_MODE` | `auto` | `auto` (on while ESPN lists postseason games, through the summer, off when the next season starts), `on`, `off` |
| Playoff race from | `RACE_START` | `03-01` | MM-DD; wild-card race screens run from this date to the end of April (until the playoffs start) |
| Playoff screens | (settings page) | all | bracket, favorite team's series, series decided, playoff race |
| GOAL! banner | `GOAL_ALERTS` | true | All games; bigger for the favorite |
| Goal horn | `GOAL_SOUND` | `favorite` | `favorite`, `all`, `off` |
| Favorite score bug | `FAV_SCORE_BUG` | true | Live score top-left during favorite games |
| Music source | `MUSIC_SOURCE` | `folder` | `folder` (uses URL when empty), `url`, `off` |
| Music stream URL | `MUSIC_URL` | Radiomast royalty-free stream | Any MP3/AAC/Icecast URL |
| Music volume | `MUSIC_VOLUME` | 35 | 0–100 |
| Off-air music | `OFFAIR_MUSIC` | false | Keep music playing on the off-air screen |
| Off-air delay (min) | `OFFAIR_DELAY_MIN` | 60 | |
| Day starts at (hour) | `DAY_START_HOUR` | 7 | |
| No-games day off-air hour | `NO_GAMES_OFFAIR_HOUR` | 23 | |
| When to run | `STREAM_MODE` | `on-demand` | `on-demand` or `always` |
| On-demand idle stop (min) | `IDLE_STOP_MIN` | 3 | |
| Encoder | `VIDEO_ENCODER` | `auto` | `auto`, `h264_nvenc`, `libx264` |
| Video bitrate (kbps) | `VIDEO_BITRATE_K` | 4000 | Restart the stream after changing |
| Refresh intervals | `XMLTV_REFRESH_MIN` / `M3U_REFRESH_MIN` | 15 / 15 | |
| Live score refresh | `ESPN_LIVE_REFRESH_SEC` | 15 | 10–60 s; how often ESPN is checked while a game is in progress (30 s around puck drop and finals) |
| TV networks (where to watch) | `WATCH_TV` | `true` | also list TV networks carrying each game (NHL TV listings, Canada and US), matched to your channels by name. Needs the full channel list: from the Dispatcharr plugin (1.3.0+) or `M3U_URL` |
| Countries | `WATCH_COUNTRIES` | `all` | `all`, `CA`, `US` |
| Channels on slate cards | `SLATE_CHANNELS` | `2` | `0` = all; the rest show as "+N" |
| Custom network rules | `WATCH_RULES` | — | one per line: `NETWORK = 97, 98` (channel numbers), `NETWORK = TSN 3` (name text), `NETWORK = -` (hide). Codes are the NHL's: SN, SNE, SNW, SNO, SNP, SN1, TSN1–TSN5, TVAS, RDS, CBC, ESPN, TNT, NESN … |
| Live scores from | `LIVE_SOURCE` | `nhl` | `nhl` = the NHL's own live feed for scores, clock and goals of games in progress (ESPN for everything else, and as fallback); `espn` = ESPN only |
| Live delay | `LIVE_DELAY_SEC` | 0 | 0–180 s; holds live scores and goal alerts back to match game streams that run behind real time |
| Force mode (testing) | `FORCE_MODE` | — | Any mode above |
| Pretend time (testing) | `TEST_NOW` | — | ISO time, e.g. `2026-12-05T22:40:00Z`. `2026-05-10T19:00:00-06:00` previews playoff mode with the real 2025-26 playoffs |

### Playoffs

- **Bracket:** all 16 teams on one screen, placed in the NHL's fixed division bracket using that season's final
  regular-season standings (seed labels such as C1, P2, WC1). Live series are outlined in red; the champion appears
  under the Stanley Cup Final.
- **Series on cards:** slate, matchup, final, off-air and no-games screens show the game number and series
  (*Game 5 · COL leads 3–1*).
- **Favorite team's series:** game by game, with a countdown to the next game, or the result once it ends.
- **Series decided:** teams that advanced or were eliminated in the last 36 hours, and the Stanley Cup champion.
- **Playoff leaders:** the leaders screen switches to postseason stats; save % only counts goalies with at least
  40 % of the leader's games played.
- **Data:** every postseason game is kept in `data/playoffs.json`. A container started mid-playoffs reads the earlier
  days once (one ESPN request every ~3 seconds) and keeps them; the file is cleared when the next season begins.
- **Playoff race (regular season):** per conference, the three division leaders and the wild-card list with the
  cut line, points back of the second wild card, games in hand and clinch letters (x, y, z, p, e).

Team history facts (founded, Stanley Cups, arena, story) are in `src/data/team-history.json`. To change them,
copy the file to `data/team-history.json` and edit it.

## Output

| Endpoint | |
|---|---|
| `/stream.ts` | MPEG-TS: H.264 High 1280×720 30 fps (CBR, 2 s GOP) + AAC-LC 160 kbps stereo |
| `/epg.xml` (`/xmltv`) | Guide for the channel: yesterday → 2 days ahead |
| `/playlist.m3u` | One-channel M3U with `x-tvg-url`, logo and channel number |
| `/logo.png`, `/logo.svg` | Channel logo |

## Web pages and API

| Path | |
|---|---|
| `/` | Status: mode, slate, data sources, stream and music |
| `/preview` | Every screen side by side, any theme |
| `/tv` | The 1280×720 page that is encoded (`?screen=…&theme=…&indicator=…` for single screens) |
| `/settings` | Settings page |
| `GET /api/state`, `/api/tv`, `/api/health` | Data used by the screens; health check |
| `GET/POST /api/settings`, `POST /api/settings/reset` | Read / change settings |
| `GET /api/stream`, `POST /api/stream/restart` | Stream status / restart |
| `POST /api/music/next`, `GET /api/music/files`, `PUT /api/music/upload?name=`, `DELETE /api/music/files/:name` | Music |
| `POST /api/refresh` | Re-read all data sources now |
| `POST /api/managed`, `DELETE /api/managed` | Used by the Dispatcharr plugin |

The web UI has no login; keep port 8095 on your private network.
