# Changelog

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
