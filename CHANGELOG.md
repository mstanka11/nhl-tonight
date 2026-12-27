# Changelog

## App 1.4.1 / Plugin 1.3.0
- **Plugin:** new *Where to watch* section (TV networks on/off, countries, channels on slate cards, Where to Watch
  screen, custom network rules) and *Live scores from* (NHL live feed / ESPN only) under Game night.
- **Plugin** sends the full list of Dispatcharr channels, so TV networks are found without setting `M3U_URL`.
- Container: accepts that channel list (status page *TV listings* card shows its source).

## App 1.4.0 — Where to watch
- **Feed labels:** Teamarr feeds of a game are labelled from their channel id or name: Home, Away, French,
  Spanish, 4K, National, Alt ("CH 1102 · Away").
- **TV networks:** the NHL's TV listings (Canada and US: TSN 1–5, Sportsnet and its regions, TVA Sports, RDS, CBC,
  ESPN, TNT, NESN, MSG, Altitude …) are matched to your own channels by name ("CN | TSN 3" → CH 97 · TSN 3).
  Exact names win over partial ones; custom rules (`WATCH_RULES`) map or hide networks. Needs `M3U_URL`.
- **Where to Watch screen:** every game with all its channels and labels; shown right after the slate when some
  game has more than one channel.
- **Slate cards** show the first 1, 2 (default) or all channels, then "+N"; matchup screens list up to 6 with labels;
  the channel guide text lists every channel.
- Settings page: new *Where to watch* section; status page: *TV listings* card.

## App 1.3.1
- Fix (since 1.1.1): with a Teamarr guide that covers several sports, games of other sports (NBA, college,
  other hockey leagues) appeared on the slate and in the channel guide. A game now counts only when its ESPN event
  id is on ESPN's NHL scoreboard; for days without a loaded NHL scoreboard, the guide's hockey/NHL markers decide.
  Custom Teamarr templates keep working.

## App 1.3.0 — NHL live feed
- **Scores and goals from the NHL's own live feed** while games are in progress (`api-web.nhle.com`), which usually
  reports goals sooner than ESPN. ESPN still supplies everything else and is used automatically when the NHL feed
  is unavailable. Setting: *Live scores from* (settings page, `LIVE_SOURCE` = `nhl` | `espn`, default `nhl`).
- The goal banner names the scorer straight from the NHL feed (no extra request).
- Live polling lands within 2 s of the chosen interval (was up to 5 s late).
- Status page: new *NHL live feed* card; goal log lines say which source saw the goal first.

## App 1.2.0 / Plugin 1.2.0 — faster goal alerts
- **Instant updates:** score changes and goals are pushed to the TV page the moment they are seen
  (`/api/events`), instead of waiting for its next refresh (up to 10 s).
- **Live score refresh** while a game is in progress: every 15 s by default (was 30 s), adjustable 10 / 15 / 20 / 30 s
  (settings page, plugin, `ESPN_LIVE_REFRESH_SEC`). Around puck drop and finals: 30 s.
- **Live delay** (0–180 s, default 0): holds live scores and goal alerts back so they don't spoil games watched on a
  delayed stream (settings page, plugin, `LIVE_DELAY_SEC`).
- The scorer lookup can no longer hold a goal alert back by more than 2.5 s.

## App 1.1.1
- **Custom Teamarr templates:** games on Teamarr event channels are found by the `<live/>` game block and their
  ESPN event id, so the slate no longer depends on `{away_team} {at_vs} {home_team}` being in the sub-title. Team
  names come from ESPN for those games. Feeds of one game (home/away, language) are always joined into one card.
- **Channel order:** a game's channel numbers are listed lowest first (e.g. Teamarr home feed on the first channel,
  away feed on the next), on the slate, matchup screens and in the guide text.
- Thanks to the Dispatcharr Discord for the feedback.

## App 1.1.0 / Plugin 1.1.0 — Stanley Cup Playoffs
- **Playoff mode** (`PLAYOFF_MODE` auto | on | off, settings page and plugin). Automatic follows ESPN's season type:
  on from the first postseason game, through the summer, off when the next season starts.
- **Bracket screen:** all 16 teams on one screen in the NHL division bracket, seed labels (C1, WC2…), live series
  highlighted, champion under the Final. Replaces the standings screens during the playoffs.
- **Series on game cards:** "Game 5 · COL leads 3–1" on the slate, matchup, final, off-air and no-games screens.
- **Favorite team's series screen:** game by game with scores, OT, W/L and a countdown to the next game.
- **Series decided screen:** who advanced or was eliminated in the last 36 hours; the Stanley Cup champion.
- **Playoff leaders:** postseason stats; save % limited to regular starters.
- **Playoff race screens** (regular season, from `RACE_START`, default March 1): division top 3s and the wild-card
  list with the cut line, points back, games in hand and clinch letters.
- **Clinch letters** (x, y, z, p, e) on the standings screens. Ticker shows the playoff series.
- Postseason games are kept in `data/playoffs.json`; a container started mid-playoffs reads the earlier days once.

## App 1.0.5
- Gentler on ESPN: live polling re-fetches only today's scoreboard (yesterday's/tomorrow's only when stale or
  still in progress), schedules get ±10 % random spread, and HTTP 429/5xx answers pause requests to that host
  (Retry-After, else 30 s / 60 s doubling, max 15 min). The User-Agent names the app version.
- Every log line now starts with a timestamp (configured time zone).
- The version is logged at start-up and shown on the status page and in `/api/health`.

## App 1.0.4 / Plugin 1.0.3
- Fix: the team history screen was missing from the published image (`.gitignore` excluded `src/data/`,
  so `team-history.json` never reached GitHub). The ignore rules now only cover the top-level `data/` and `music/`.
- **Time zone** is now a setting (settings page and plugin: Schedule → Time zone), with common zones listed first
  and every IANA zone available; the plugin's *Container setting* keeps the `TZ` variable. Unknown names are ignored.
- **Clock**: 12-hour (7:05 PM) or 24-hour (19:05) for every time on screen and in the guide (`TIME_FORMAT`).

## Plugin repository
- The plugin release workflow now also publishes a Dispatcharr **plugin repository** (release `plugin-repo`).
  Add `https://github.com/mstanka11/nhl-tonight/releases/download/plugin-repo/manifest.json` in Dispatcharr →
  Plugins → Repositories to install and update the plugin from there.

## App 1.0.3 / Plugin 1.0.2
- New option **Timer bar** (settings page, `PROGRESS_BAR`, plugin): the line under the header that fills
  until the next screen can be **Full** (as before), **Subtle** (thin and faint) or **Off**.

## App 1.0.2
- Game channel numbers are larger on every screen (slate, matchup, goalies) and now appear as a
  channel tag in the bottom ticker for upcoming games.
- The channel's own number (CH 1001) is no longer shown in the header or on the off-air screen.

## App 1.0.1 / Plugin 1.0.1
- Off-air screen: after midnight it now shows **today's** games as the next game day (it skipped to the
  following day before Teamarr's morning refresh), and lists the full next slate (up to 16 games) next to the
  favorite team's next game.
- New option **Off-air music** (settings page, `OFFAIR_MUSIC`, plugin): keep the music playing on the
  "That's a wrap" screen. Off by default.

## App 1.0.0 / Plugin 1.0.0 — first public release

**Channel**
- Live MPEG-TS stream (H.264 720p30 + AAC), NVIDIA NVENC with CPU fallback, on-demand or always-on.
- Modes from the Teamarr guide + ESPN: pregame, live, mixed, results, no games, off-air.
- Screens: slate, favorite spotlight with puck-drop countdown, matchups, tonight's goalies, final cards,
  final-scores grid, standings, league leaders, franchise history, no-games day, off-air.
- Goal alerts with scorer, goal horn, favorite-team score bug, spoiler mode.
- Five themes, score ticker, rotation indicator (dots / segments / counter).
- Background music from a folder (browser upload) or a stream URL; silent off-air.
- Own XMLTV guide, logo and one-channel M3U.
- Settings page with live preview; status and preview pages.

**Dispatcharr plugin**
- One-click channel, stream and EPG source setup (adopts an existing manual setup).
- Dispatcharr is the source of truth: settings and channel numbers synced to the container.
- Container status, refresh, skip track and restart actions.
