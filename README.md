<p align="center"><img src="docs/images/logo.png" width="120" alt="NHL Tonight logo"></p>

# NHL Tonight

**A live, broadcast-style NHL info channel for your IPTV setup.** NHL Tonight renders an animated
scoreboard channel — today's games, live scores, matchups, goalies, standings, league leaders and
franchise history — with background music, and serves it as an MPEG-TS stream with its own XMLTV
guide. It is built for [Dispatcharr](https://github.com/Dispatcharr/Dispatcharr) + [Teamarr](https://github.com/Pharaoh-Labs/teamarr)
setups and any IPTV client that plays a `.ts` URL.

<p align="center">
  <img src="docs/images/slate.png" width="49%" alt="Tonight's games">
  <img src="docs/images/goal-alert.png" width="49%" alt="Goal alert">
</p>
<p align="center">
  <img src="docs/images/spotlight.png" width="49%" alt="Favorite team spotlight">
  <img src="docs/images/goalies.png" width="49%" alt="Tonight's goalies">
</p>
<sub>Screenshots rendered from test data with placeholder logos; the live channel shows real team logos and stats.</sub>

## Features

- **Follows the day automatically** — Pregame → Live → Final scores → *"That's a wrap"* off-air screen an
  hour after the last game, then back on when the next day's guide arrives. Driven by your Teamarr XMLTV
  guide and ESPN's live data (a game is finished when its guide slot has ended **and** ESPN marks it final).
- **Rotating screens** — tonight's slate (with your channel numbers), favorite-team spotlight with puck-drop
  countdown, a matchup card per game, tonight's goalies, final cards with scoring summaries, final-scores grid,
  division standings, league leaders, franchise history, no-games day.
- **Game night** — full-screen **GOAL!** alerts with the scorer, goal horn mixed into the audio, and a live
  favorite-team score bug in the corner. Spoiler mode hides live scores.
- **Where to watch** — every channel showing a game: Teamarr feeds labelled Home / Away / French, plus the TV
  networks carrying it (TSN, Sportsnet, TVA, ESPN, NESN …) found among your own channels.
- **Stanley Cup Playoffs** — switches on automatically: a full 16-team bracket, the series on every game card,
  your team's series game by game, who advanced or was eliminated, and playoff leaders. From March 1 a
  wild-card **playoff race** screen per conference.
- **Looks** — five themes (Dark Ice, Team Colors, Broadcast Classic, Neon Arena, Minimal), score ticker, and a
  rotation indicator (dots, segments or counter).
- **Background music** — shuffle a folder of MP3s (upload from the browser) or play a royalty-free stream;
  silent while off-air.
- **Efficient** — H.264 encoded on an NVIDIA GPU (NVENC, CPU fallback). **On-demand mode** encodes only while
  someone is watching; the picture appears ~2 s after tuning in.
- **Its own guide** — `/epg.xml` with Pregame / Live Scoreboard / Final Scores / Off Air blocks and a channel logo.
- **Settings page** with live preview, plus an optional **Dispatcharr plugin** that creates the channel, guide
  and stream for you and makes Dispatcharr the single place to configure everything.

## Quick start

**Requirements:** Docker on Linux (x86-64), a Teamarr XMLTV guide that includes NHL event channels, and
optionally an NVIDIA GPU with the NVIDIA Container Toolkit (driver 470+).

```bash
mkdir -p /opt/nhl-tonight && cd /opt/nhl-tonight
curl -LO https://raw.githubusercontent.com/mstanka11/nhl-tonight/main/docker-compose.yml
curl -L  https://raw.githubusercontent.com/mstanka11/nhl-tonight/main/.env.example -o .env
nano .env                      # set XMLTV_URL, paths, favorite team, channel number
docker compose up -d
```

Open `http://<docker-host>:8095/` (status), `/preview` (all screens) and `/settings`.
Add the channel to your IPTV proxy:

| What | URL |
|---|---|
| Stream (MPEG-TS) | `http://<docker-host>:8095/stream.ts` |
| Guide (XMLTV, channel id `nhl-tonight`) | `http://<docker-host>:8095/epg.xml` |
| Logo | `http://<docker-host>:8095/logo.png` |
| One-channel M3U | `http://<docker-host>:8095/playlist.m3u` |

Using **Dispatcharr 0.34+**? Install the companion plugin instead of adding these by hand —
see [Dispatcharr integration](docs/dispatcharr.md).

## Documentation

| Guide | |
|---|---|
| [Installation](docs/installation.md) | Docker / Portainer, NVIDIA GPU, music folder, updating, backups |
| [Configuration](docs/configuration.md) | Settings page, every option, modes, screens, endpoints |
| [Dispatcharr integration](docs/dispatcharr.md) | Companion plugin, or manual channel + guide setup |
| [Troubleshooting](docs/troubleshooting.md) | Common problems and fixes |
| [Architecture](docs/architecture.md) | How it works inside |
| [Publishing](docs/publishing.md) | GitHub, container registry, releases, plugin registry submission |
| [Changelog](CHANGELOG.md) | |

## Disclaimer

NHL Tonight is an independent hobby project. It is not affiliated with, endorsed by, or sponsored by the
NHL, its teams, or ESPN. Game data comes from ESPN's public but **unofficial** API, which may change without
notice; team names and logos are the property of their owners and are loaded at runtime, not distributed with
this project. Intended for personal, non-commercial use on a private network.

## License

[MIT](LICENSE)
