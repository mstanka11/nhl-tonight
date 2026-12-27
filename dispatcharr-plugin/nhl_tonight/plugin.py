"""NHL Tonight - Dispatcharr companion plugin.

Dispatcharr is the source of truth for the NHL Tonight container:
  * "Set up / repair channel" creates (or adopts) the custom stream, the channel,
    the XMLTV EPG source and links the guide entry to the channel.
  * A leader-elected background service pushes these settings, plus the channel
    numbers of the Teamarr event channels, to the container every minute.
  * Buttons proxy a few container controls (restart stream, skip track, refresh).

The heavy lifting (Chromium, encoder, music) stays in the NHL Tonight container.
"""
import hashlib
import json
import time

import requests

PLUGIN_VERSION = "1.3.0"
SYNC_SECONDS = 60          # how often the service checks for changes
HEARTBEAT_SECONDS = 600    # push even without changes this often
HTTP_TIMEOUT = 8

TEAMS = [
    ("ANA", "Anaheim Ducks"), ("BOS", "Boston Bruins"), ("BUF", "Buffalo Sabres"), ("CGY", "Calgary Flames"),
    ("CAR", "Carolina Hurricanes"), ("CHI", "Chicago Blackhawks"), ("COL", "Colorado Avalanche"),
    ("CBJ", "Columbus Blue Jackets"), ("DAL", "Dallas Stars"), ("DET", "Detroit Red Wings"), ("EDM", "Edmonton Oilers"),
    ("FLA", "Florida Panthers"), ("LA", "Los Angeles Kings"), ("MIN", "Minnesota Wild"), ("MTL", "Montreal Canadiens"),
    ("NSH", "Nashville Predators"), ("NJ", "New Jersey Devils"), ("NYI", "New York Islanders"), ("NYR", "New York Rangers"),
    ("OTT", "Ottawa Senators"), ("PHI", "Philadelphia Flyers"), ("PIT", "Pittsburgh Penguins"), ("SJ", "San Jose Sharks"),
    ("SEA", "Seattle Kraken"), ("STL", "St. Louis Blues"), ("TB", "Tampa Bay Lightning"), ("TOR", "Toronto Maple Leafs"),
    ("UTA", "Utah Mammoth"), ("VAN", "Vancouver Canucks"), ("VGK", "Vegas Golden Knights"), ("WSH", "Washington Capitals"),
    ("WPG", "Winnipeg Jets"),
]
SCREENS = [
    ("slate", "Tonight's slate"), ("spotlight", "Favorite spotlight"), ("matchups", "Matchups"),
    ("goalies", "Tonight's goalies"), ("finals", "Finals"), ("standings", "Standings"),
    ("leaders", "League leaders"), ("history", "Franchise history"), ("ticker", "Score ticker"),
]
# separate list so plugins saved before these existed still get them switched on
PLAYOFF_SCREENS = [
    ("bracket", "Playoff bracket"), ("playoffSeries", "Favorite team's series"),
    ("clinched", "Series decided (advanced / eliminated)"), ("race", "Playoff race (regular season)"),
]


TIME_ZONES = [
    ("container", "Container setting (TZ variable)"),
    ("America/St_Johns", "Newfoundland"), ("America/Halifax", "Atlantic (Halifax)"),
    ("America/New_York", "Eastern (New York, Toronto)"), ("America/Chicago", "Central (Chicago, Dallas)"),
    ("America/Winnipeg", "Central (Winnipeg)"), ("America/Denver", "Mountain (Denver)"),
    ("America/Edmonton", "Mountain (Calgary, Edmonton)"), ("America/Phoenix", "Arizona (no DST)"),
    ("America/Los_Angeles", "Pacific (Los Angeles, Seattle)"), ("America/Vancouver", "Pacific (Vancouver)"),
    ("America/Anchorage", "Alaska"), ("Pacific/Honolulu", "Hawaii"),
    ("Europe/London", "UK (London)"), ("Europe/Berlin", "Central Europe (Berlin, Prague)"),
    ("Europe/Stockholm", "Sweden (Stockholm)"), ("Europe/Helsinki", "Finland (Helsinki)"),
    ("Australia/Sydney", "Australia (Sydney)"), ("UTC", "UTC"),
]


def _opts(pairs):
    return [{"value": v, "label": l} for v, l in pairs]


def build_fields(epg_options=None, epg_default="none", group_options=None, group_default="__default__", profile_options=None):
    """Settings schema. Dynamic option lists are filled in by get_fields()."""
    return [
        {"id": "intro", "type": "info", "label": "NHL Tonight",
         "description": "Settings here are the source of truth for the NHL Tonight container. Changes are pushed within about a minute (or use Push settings now). Run 'Set up / repair channel' once after entering the container address."},

        {"id": "sec_container", "type": "section", "label": "Container"},
        {"id": "container_url", "label": "NHL Tonight container address", "type": "string", "default": "",
         "placeholder": "http://192.168.1.50:8095", "section": "sec_container",
         "help_text": "Base URL of the nhl-tonight container, reachable from Dispatcharr."},
        {"id": "auto_sync", "label": "Keep the container in sync automatically", "type": "boolean", "default": True,
         "section": "sec_container"},

        {"id": "sec_channel", "type": "section", "label": "Channel"},
        {"id": "channel_number", "label": "Channel number", "type": "number", "default": 1001, "section": "sec_channel"},
        {"id": "channel_name", "label": "Channel name", "type": "string", "default": "NHL Tonight", "section": "sec_channel"},
        {"id": "channel_group", "label": "Channel group", "type": "select", "default": group_default,
         "options": group_options or [{"value": "__default__", "label": "Default Group"}], "section": "sec_channel"},
        {"id": "channel_profiles", "label": "Channel profiles (new channel only)", "type": "multiselect", "default": [],
         "options": profile_options or [], "section": "sec_channel",
         "help_text": "Leave empty to add the channel to all profiles."},

        {"id": "sec_data", "type": "section", "label": "Game data"},
        {"id": "teamarr_epg_source", "label": "Teamarr guide (EPG source)", "type": "select", "default": epg_default,
         "options": epg_options or [{"value": "none", "label": "(none)"}], "section": "sec_data",
         "help_text": "The container reads today's games from this XMLTV source. Its channels also provide the channel numbers."},
        {"id": "teamarr_url_override", "label": "Teamarr XMLTV URL override", "type": "string", "default": "",
         "placeholder": "optional, e.g. http://192.168.1.50:9195/api/v1/epg/xmltv", "section": "sec_data"},
        {"id": "favorite_team", "label": "Favorite team", "type": "select", "default": "COL",
         "options": _opts([(a, f"{n} ({a})") for a, n in TEAMS]), "section": "sec_data"},
        {"id": "favorite_extra_channels", "label": "Extra channels for favorite-team games", "type": "table", "default": [],
         "columns": [{"id": "name", "label": "Name", "type": "string"}, {"id": "chno", "label": "Channel #", "type": "string"}],
         "section": "sec_data", "help_text": "Example: Altitude / 1000"},
        {"id": "show_live_scores", "label": "Show live scores", "type": "boolean", "default": True, "section": "sec_data",
         "help_text": "Off = spoiler mode (also disables goal alerts)."},

        {"id": "sec_look", "type": "section", "label": "Look & rotation"},
        {"id": "theme", "label": "Theme", "type": "select", "default": "dark-ice", "section": "sec_look",
         "options": _opts([("dark-ice", "Dark Ice"), ("team-colors", "Team Colors"), ("broadcast", "Broadcast Classic"), ("neon", "Neon Arena"), ("minimal", "Minimal")])},
        {"id": "indicator", "label": "Rotation indicator", "type": "select", "default": "dots", "section": "sec_look",
         "options": _opts([("dots", "Dots"), ("segments", "Segments"), ("counter", "Counter (4 / 18)"), ("none", "None")])},
        {"id": "progress_bar", "label": "Timer bar under the header", "type": "select", "default": "full", "section": "sec_look",
         "options": _opts([("full", "Full"), ("subtle", "Subtle (thin, faint)"), ("off", "Off")])},
        {"id": "screen_seconds", "label": "Seconds per screen", "type": "number", "default": 12, "section": "sec_look"},
        {"id": "screens", "label": "Screens in rotation", "type": "multiselect", "default": [k for k, _ in SCREENS],
         "options": _opts(SCREENS), "section": "sec_look"},

        {"id": "sec_playoffs", "type": "section", "label": "Playoffs", "collapsed": True},
        {"id": "playoff_mode", "label": "Playoff mode", "type": "select", "default": "auto", "section": "sec_playoffs",
         "options": _opts([("auto", "Automatic (follows ESPN's season)"), ("on", "Always on"), ("off", "Off")]),
         "help_text": "Automatic turns on the bracket, series screens and playoff leaders when the postseason starts."},
        {"id": "race_start", "label": "Show the playoff race from (MM-DD)", "type": "string", "default": "03-01", "section": "sec_playoffs",
         "help_text": "Wild-card race screens run from this date until the playoffs begin."},
        {"id": "playoff_screens", "label": "Playoff screens", "type": "multiselect", "default": [k for k, _ in PLAYOFF_SCREENS],
         "options": _opts(PLAYOFF_SCREENS), "section": "sec_playoffs"},
        {"id": "sec_game", "type": "section", "label": "Game night"},
        {"id": "goal_alerts", "label": "GOAL! banner", "type": "boolean", "default": True, "section": "sec_game"},
        {"id": "goal_sound", "label": "Goal horn", "type": "select", "default": "favorite", "section": "sec_game",
         "options": _opts([("favorite", "Favorite team goals"), ("all", "Every goal"), ("off", "Off")])},
        {"id": "fav_score_bug", "label": "Favorite live score in the corner", "type": "boolean", "default": True, "section": "sec_game"},
        {"id": "live_refresh_sec", "label": "Live score refresh", "type": "select", "default": "15", "section": "sec_game",
         "options": _opts([("10", "Every 10 seconds"), ("15", "Every 15 seconds"), ("20", "Every 20 seconds"), ("30", "Every 30 seconds")]),
         "help_text": "How often ESPN is checked while a game is in progress."},
        {"id": "live_delay_sec", "label": "Live delay (seconds, 0-180)", "type": "number", "default": 0, "section": "sec_game",
         "help_text": "Holds live scores and goal alerts back to match game streams that run behind real time (often 30-60). 0 = no delay."},
        {"id": "live_source", "label": "Live scores from", "type": "select", "default": "nhl", "section": "sec_game",
         "options": _opts([("nhl", "NHL live feed (faster, ESPN as fallback)"), ("espn", "ESPN only")])},
        {"id": "sec_watch", "type": "section", "label": "Where to watch", "collapsed": True},
        {"id": "watch_tv", "label": "Also show TV networks carrying each game", "type": "boolean", "default": True, "section": "sec_watch",
         "help_text": "Uses the NHL's TV listings (Canada and US) and finds those networks among your Dispatcharr channels by name, e.g. 'CN | TSN 3'."},
        {"id": "watch_countries", "label": "TV networks from", "type": "select", "default": "all", "section": "sec_watch",
         "options": _opts([("all", "Canada and US"), ("CA", "Canada"), ("US", "US")])},
        {"id": "slate_channels", "label": "Channels on slate cards", "type": "select", "default": "2", "section": "sec_watch",
         "options": _opts([("1", "1"), ("2", "2"), ("0", "All")]),
         "help_text": "The rest show as +N. Matchup and Where to Watch screens list them all."},
        {"id": "show_watch_screen", "label": "Where to Watch screen", "type": "boolean", "default": True, "section": "sec_watch",
         "help_text": "Every game with all its channels; only shown when some game has more than one channel."},
        {"id": "watch_rules", "label": "Custom network rules (optional)", "type": "text", "default": "", "section": "sec_watch",
         "placeholder": "SN = 201, 202\nTSN3 = 97\nESPN+ = -",
         "help_text": "One per line: NETWORK = channel numbers, NETWORK = part of a channel name, or NETWORK = - to hide it. Codes are the NHL's: SN, SNE, SNW, SNO, SNP, SN1, TSN1-TSN5, TVAS, RDS, CBC, ESPN, TNT, NESN ..."},

        {"id": "sec_music", "type": "section", "label": "Music"},
        {"id": "music_source", "label": "Music source", "type": "select", "default": "folder", "section": "sec_music",
         "options": _opts([("folder", "Music folder (stream URL if empty)"), ("url", "Stream URL"), ("off", "Off")])},
        {"id": "music_url", "label": "Music stream URL", "type": "string", "default": "https://streams.radiomast.io/ref-128k-mp3-stereo", "section": "sec_music"},
        {"id": "music_volume", "label": "Music volume (0-100)", "type": "number", "default": 35, "section": "sec_music"},
        {"id": "off_air_music", "label": "Keep music playing on the off-air (That's a wrap) screen", "type": "boolean", "default": False, "section": "sec_music"},

        {"id": "sec_schedule", "type": "section", "label": "Schedule", "collapsed": True},
        {"id": "time_zone", "label": "Time zone", "type": "select", "default": "container", "section": "sec_schedule",
         "options": _opts(TIME_ZONES),
         "help_text": "Times on screen and in the guide, and when the day starts. 'Container setting' keeps the TZ variable of the container."},
        {"id": "time_zone_other", "label": "Other time zone (optional)", "type": "string", "default": "", "section": "sec_schedule",
         "placeholder": "e.g. America/Regina", "help_text": "Any IANA time zone name; overrides the list above when filled in."},
        {"id": "time_format", "label": "Clock", "type": "select", "default": "12h", "section": "sec_schedule",
         "options": _opts([("12h", "12-hour (7:05 PM)"), ("24h", "24-hour (19:05)")])},
        {"id": "off_air_delay_min", "label": "Final scores stay on for (minutes)", "type": "number", "default": 60, "section": "sec_schedule"},
        {"id": "day_start_hour", "label": "Day starts at (hour, 0-23)", "type": "number", "default": 7, "section": "sec_schedule"},
        {"id": "no_games_offair_hour", "label": "No-games day: off-air at (hour)", "type": "number", "default": 23, "section": "sec_schedule"},
        {"id": "force_mode", "label": "Force mode (testing)", "type": "select", "default": "auto", "section": "sec_schedule",
         "options": _opts([("auto", "Automatic (normal)"), ("pregame", "Pregame"), ("live", "Live"), ("mixed", "Mixed"), ("results", "Results"), ("nogames", "No games"), ("offair", "Off-air")])},

        {"id": "sec_stream", "type": "section", "label": "Video stream", "collapsed": True},
        {"id": "stream_mode", "label": "When to run", "type": "select", "default": "on-demand", "section": "sec_stream",
         "options": _opts([("on-demand", "On demand (saves CPU)"), ("always", "Always on")])},
        {"id": "idle_stop_min", "label": "On demand: stop after (minutes idle)", "type": "number", "default": 3, "section": "sec_stream"},
        {"id": "video_encoder", "label": "Encoder", "type": "select", "default": "auto", "section": "sec_stream",
         "options": _opts([("auto", "Auto (NVIDIA GPU, CPU fallback)"), ("h264_nvenc", "NVIDIA GPU only"), ("libx264", "CPU (libx264)")])},
        {"id": "video_bitrate_k", "label": "Video bitrate (kbps)", "type": "number", "default": 4000, "section": "sec_stream",
         "help_text": "Encoder/bitrate changes apply after 'Restart stream'."},
    ]


def _defaults():
    out = {}
    for f in build_fields():
        if "default" in f:
            out[f["id"]] = f["default"]
    return out


def _settings(raw):
    s = _defaults()
    s.update({k: v for k, v in (raw or {}).items() if v is not None})
    return s


def _num(v, default):
    try:
        return float(v)
    except (TypeError, ValueError):
        return default


def _fmt_chno(n):
    if n is None:
        return None
    n = float(n)
    return str(int(n)) if n.is_integer() else str(n)


class Plugin:
    name = "NHL Tonight"
    version = PLUGIN_VERSION
    description = "Companion for the NHL Tonight info channel: creates the channel, guide and stream, and keeps the container's settings and channel numbers in sync."
    author = "NHL Tonight"
    help_url = "https://github.com/mstanka11/nhl-tonight/blob/main/docs/dispatcharr.md"

    fields = build_fields()
    actions = [
        {"id": "setup_channel", "label": "Set up / repair channel",
         "description": "Creates or adopts the custom stream, the channel, the XMLTV guide source and links the guide to the channel. Safe to run again.",
         "button_label": "Set up", "button_variant": "filled", "button_color": "blue",
         "confirm": {"required": True, "title": "Set up NHL Tonight?", "message": "This creates or updates the NHL Tonight stream, channel and EPG source in Dispatcharr."}},
        {"id": "push_now", "label": "Push settings now", "description": "Send the current settings and channel numbers to the container immediately.",
         "button_label": "Push", "button_variant": "outline"},
        {"id": "status", "label": "Container status", "description": "Show the stream, mode and data-source status.",
         "button_label": "Check", "button_variant": "outline"},
        {"id": "refresh_data", "label": "Refresh game data", "description": "Re-read the Teamarr guide and ESPN now.",
         "button_label": "Refresh", "button_variant": "outline"},
        {"id": "skip_track", "label": "Skip music track", "button_label": "Skip", "button_variant": "outline"},
        {"id": "restart_stream", "label": "Restart video stream", "description": "Needed after changing the encoder or bitrate. Viewers see a short interruption.",
         "button_label": "Restart", "button_variant": "outline", "button_color": "orange",
         "confirm": {"required": True, "title": "Restart the stream?", "message": "Viewers will see a short interruption."}},
    ]

    # ------------------------------------------------------------------ dynamic fields
    def get_fields(self, context):
        try:
            from apps.epg.models import EPGSource
            from apps.channels.models import Channel, ChannelProfile

            epg_options = [{"value": "none", "label": "(none)"}]
            epg_default = "none"
            for src in EPGSource.objects.filter(source_type="xmltv").order_by("name"):
                epg_options.append({"value": str(src.id), "label": f"{src.name}  —  {src.url or ''}"})
                hay = f"{src.name} {src.url or ''}".lower()
                if epg_default == "none" and ("teamarr" in hay or "/api/v1/epg/xmltv" in hay):
                    epg_default = str(src.id)

            group_names = sorted({n for n in Channel.objects.exclude(channel_group__isnull=True)
                                  .values_list("channel_group__name", flat=True).distinct() if n})
            group_options = [{"value": "__default__", "label": "Default Group"}] + [{"value": n, "label": n} for n in group_names]
            group_default = "Hockey" if "Hockey" in group_names else "__default__"

            profile_options = [{"value": str(p.id), "label": p.name} for p in ChannelProfile.objects.order_by("name")]
            return build_fields(epg_options, epg_default, group_options, group_default, profile_options)
        except Exception as e:  # never break discovery
            logger = context.get("logger")
            if logger:
                logger.warning(f"NHL Tonight: dynamic fields unavailable ({e}); using defaults")
            return build_fields()

    # ------------------------------------------------------------------ payload to the container
    def _teamarr_source(self, s):
        from apps.epg.models import EPGSource
        sid = str(s.get("teamarr_epg_source") or "").strip()
        if not sid or sid == "none":
            return None
        try:
            return EPGSource.objects.filter(id=int(sid)).first()
        except ValueError:
            return None

    def _channel_map(self, s):
        """Channel numbers for the Teamarr event channels, keyed by their guide (tvg) id."""
        from apps.channels.models import Channel
        src = self._teamarr_source(s)
        qs = Channel.objects.filter(channel_number__isnull=False)
        qs = qs.filter(epg_data__epg_source=src) if src else qs.exclude(epg_data__isnull=True)
        rows = qs.values_list("name", "channel_number", "epg_data__tvg_id")[:5000]
        return [{"name": n, "chno": _fmt_chno(c), "tvgId": t} for n, c, t in rows]

    def _container_settings(self, s):
        screens_on = set(s.get("screens") or [])
        po_saved = s.get("playoff_screens")
        po_on = set(po_saved if po_saved is not None else [k for k, _ in PLAYOFF_SCREENS])
        extra = [{"name": str(r.get("name", "")).strip(), "chno": str(r.get("chno", "")).strip()}
                 for r in (s.get("favorite_extra_channels") or []) if isinstance(r, dict)]
        out = {
            "channelName": s.get("channel_name") or "NHL Tonight",
            "channelNumber": _fmt_chno(_num(s.get("channel_number"), 1001)),
            "favoriteTeam": s.get("favorite_team") or "COL",
            "favoriteExtraChannels": [e for e in extra if e["name"] and e["chno"]],
            "showLiveScores": bool(s.get("show_live_scores")),
            "theme": s.get("theme"), "indicator": s.get("indicator"), "progressBar": s.get("progress_bar") or "full",
            "screenSeconds": _num(s.get("screen_seconds"), 12),
            "screens": {**{k: (k in screens_on) for k, _ in SCREENS}, **{k: (k in po_on) for k, _ in PLAYOFF_SCREENS},
                        "watch": s.get("show_watch_screen") is not False},
            "playoffMode": s.get("playoff_mode") if s.get("playoff_mode") in ("auto", "on", "off") else "auto",
            "raceStart": (s.get("race_start") or "03-01").strip(),
            "goalAlerts": bool(s.get("goal_alerts")), "goalSound": s.get("goal_sound"), "favScoreBug": bool(s.get("fav_score_bug")),
            "musicSource": s.get("music_source"), "musicUrl": s.get("music_url") or "", "musicVolume": _num(s.get("music_volume"), 35),
            "offAirMusic": bool(s.get("off_air_music")),
            "offAirDelayMin": _num(s.get("off_air_delay_min"), 60), "dayStartHour": _num(s.get("day_start_hour"), 7),
            "noGamesOffAirHour": _num(s.get("no_games_offair_hour"), 23),
            "forceMode": "" if (s.get("force_mode") or "auto") == "auto" else s.get("force_mode"),
            "streamMode": s.get("stream_mode"), "idleStopMin": _num(s.get("idle_stop_min"), 3),
            "videoEncoder": s.get("video_encoder"), "videoBitrateK": _num(s.get("video_bitrate_k"), 4000),
            "timeFormat": "24h" if s.get("time_format") == "24h" else "12h",
            "espnLiveRefreshSec": _num(s.get("live_refresh_sec"), 15),
            "liveDelaySec": _num(s.get("live_delay_sec"), 0),
            "liveSource": "espn" if s.get("live_source") == "espn" else "nhl",
            "watchTv": s.get("watch_tv") is not False,
            "watchCountries": s.get("watch_countries") if s.get("watch_countries") in ("CA", "US") else "all",
            "slateChannels": _num(s.get("slate_channels"), 2),
            "watchRules": str(s.get("watch_rules") or ""),
        }
        tz = (s.get("time_zone_other") or "").strip() or (s.get("time_zone") or "container")
        if tz != "container":
            out["timezone"] = tz
        url = (s.get("teamarr_url_override") or "").strip()
        if not url:
            src = self._teamarr_source(s)
            url = (src.url or "").strip() if src else ""
        if url:
            out["xmltvUrl"] = url
        return out

    def _all_channels(self):
        """Every numbered Dispatcharr channel (name + number): the container finds the TV networks carrying a game
        among these (where to watch), so no M3U address is needed."""
        from apps.channels.models import Channel
        rows = Channel.objects.filter(channel_number__isnull=False).values_list("name", "channel_number")[:10000]
        return [{"name": n, "chno": _fmt_chno(c)} for n, c in rows if n]

    def _payload(self, s):
        return {"pluginVersion": PLUGIN_VERSION, "settings": self._container_settings(s), "channelMap": self._channel_map(s),
                "allChannels": self._all_channels() if s.get("watch_tv") is not False else []}

    def _base(self, s):
        base = (s.get("container_url") or "").strip().rstrip("/")
        if not base:
            raise ValueError("Enter the NHL Tonight container address first (e.g. http://192.168.1.50:8095) and save.")
        if not base.startswith(("http://", "https://")):
            base = "http://" + base
        return base

    def _push(self, s):
        base = self._base(s)
        r = requests.post(f"{base}/api/managed", json=self._payload(s), timeout=HTTP_TIMEOUT)
        r.raise_for_status()
        return r.json()

    # ------------------------------------------------------------------ persistent sync service
    def on_leader_acquired(self, context):
        context["start_service"](lambda stop_event: self._sync_loop(context, stop_event), name="nhl-tonight-sync")

    def on_leader_lost(self, context):
        pass

    def _sync_loop(self, context, stop_event):
        from django.db import close_old_connections
        logger = context.get("logger")
        last_sig, last_push, last_err_log = None, 0.0, 0.0
        while not stop_event.is_set():
            try:
                s = _settings(context["get_settings"]())
                if s.get("auto_sync") and (s.get("container_url") or "").strip():
                    payload = self._payload(s)
                    sig = hashlib.sha1(json.dumps(payload, sort_keys=True, default=str).encode()).hexdigest()
                    now = time.time()
                    if sig != last_sig or now - last_push > HEARTBEAT_SECONDS:
                        base = self._base(s)
                        r = requests.post(f"{base}/api/managed", json=payload, timeout=HTTP_TIMEOUT)
                        r.raise_for_status()
                        res = r.json()
                        if res.get("changed") and logger:
                            logger.info(f"NHL Tonight: pushed settings ({', '.join(res['changed'])}); {len(payload['channelMap'])} channel numbers")
                        last_sig, last_push = sig, now
            except Exception as e:
                if logger and time.time() - last_err_log > 600:
                    logger.warning(f"NHL Tonight: sync failed: {e}")
                    last_err_log = time.time()
            finally:
                close_old_connections()
            stop_event.wait(SYNC_SECONDS)

    # ------------------------------------------------------------------ actions
    def run(self, action, params, context):
        s = _settings(context.get("settings"))
        logger = context.get("logger")
        try:
            if action == "setup_channel":
                return self._setup(s, logger)
            if action == "push_now":
                res = self._push(s)
                changed = ", ".join(res.get("changed") or []) or "no changes"
                return {"status": "ok", "message": f"Pushed ({changed}). Mode: {res.get('mode')}. {len(self._channel_map(s))} channel numbers sent."}
            base = self._base(s)
            if action == "status":
                st = requests.get(f"{base}/api/stream", timeout=HTTP_TIMEOUT).json()
                state = requests.get(f"{base}/api/state", timeout=HTTP_TIMEOUT).json()
                c = state.get("counts", {})
                music = (st.get("music") or {}).get("playing") or "nothing"
                bad = [k for k, v in (state.get("sources") or {}).items() if isinstance(v, dict) and v.get("err")]
                msg = (f"Mode: {state.get('mode')} ({state.get('modeReason')}). Games: {c.get('total', 0)} "
                       f"({c.get('live', 0)} live, {c.get('done', 0)} final). Stream: {st.get('state')} · {st.get('encoder')} · "
                       f"{st.get('viewers', 0)} watching. Music: {music}."
                       + (f" Problems: {', '.join(bad)}." if bad else " All data sources OK."))
                return {"status": "partial" if bad else "ok", "message": msg}
            if action == "refresh_data":
                requests.post(f"{base}/api/refresh", timeout=60).raise_for_status()
                return {"status": "ok", "message": "Game data refreshed."}
            if action == "skip_track":
                requests.post(f"{base}/api/music/next", timeout=HTTP_TIMEOUT).raise_for_status()
                return {"status": "ok", "message": "Skipped to the next track."}
            if action == "restart_stream":
                self._push(s)
                requests.post(f"{base}/api/stream/restart", timeout=HTTP_TIMEOUT).raise_for_status()
                return {"status": "ok", "message": "Stream restarting; back in about 15 seconds."}
            return {"status": "error", "message": f"Unknown action {action}"}
        except requests.RequestException as e:
            return {"status": "error", "message": f"Could not reach the NHL Tonight container: {e}"}
        except ValueError as e:
            return {"status": "error", "message": str(e)}

    # ------------------------------------------------------------------ setup / repair
    def _setup(self, s, logger):
        from django.db import transaction
        from apps.channels.models import Channel, ChannelGroup, ChannelProfile, ChannelProfileMembership, ChannelStream, Logo, Stream
        from apps.epg.models import EPGData, EPGSource

        base = self._base(s)
        info = requests.get(f"{base}/api/settings", timeout=HTTP_TIMEOUT)
        info.raise_for_status()
        epg_id = info.json().get("epgChannelId") or "nhl-tonight"

        name = (s.get("channel_name") or "NHL Tonight").strip()
        number = _num(s.get("channel_number"), 1001)
        stream_url, epg_url, logo_url = f"{base}/stream.ts", f"{base}/epg.xml", f"{base}/logo.png"
        notes = []

        with transaction.atomic():
            # logo
            logo, created = Logo.objects.get_or_create(url=logo_url, defaults={"name": name})
            # custom stream (adopt one with the same URL if it exists)
            stream = Stream.objects.filter(url=stream_url).order_by("id").first()
            if stream:
                stream.tvg_id, stream.logo_url = epg_id, logo_url
                stream.save(update_fields=["tvg_id", "logo_url"])
                notes.append(f"adopted stream '{stream.name}'")
            else:
                stream = Stream.objects.create(name=name, url=stream_url, tvg_id=epg_id, logo_url=logo_url)
                notes.append("created stream")

            # XMLTV guide source (adopt by URL, then by name)
            src = EPGSource.objects.filter(url=epg_url).first() or EPGSource.objects.filter(name=name, source_type="xmltv").first()
            if src:
                changed = []
                if src.url != epg_url:
                    src.url = epg_url; changed.append("url")
                if not src.is_active:
                    src.is_active = True; changed.append("is_active")
                if changed:
                    src.save(update_fields=changed)
                notes.append(f"adopted EPG source '{src.name}'")
            else:
                src_name = name if not EPGSource.objects.filter(name=name).exists() else f"{name} (plugin)"
                src = EPGSource.objects.create(name=src_name, source_type="xmltv", url=epg_url, refresh_interval=1, is_active=True)
                notes.append(f"created EPG source '{src_name}' (refreshes hourly)")

            # guide entry for our channel id (the EPG refresh fills in its programmes)
            epg, _ = EPGData.objects.get_or_create(tvg_id=epg_id, epg_source=src, defaults={"name": name, "icon_url": logo_url})

            # channel group
            group = None
            gname = (s.get("channel_group") or "").strip()
            if gname and gname != "__default__":
                group, _ = ChannelGroup.objects.get_or_create_manual(name=gname)

            # channel: prefer the one already carrying our stream, else the one at our number
            ours = Channel.objects.filter(streams=stream).order_by("id").first()
            at_number = Channel.objects.filter(channel_number=number).order_by("id").first()
            if at_number and ours and at_number.id != ours.id:
                return {"status": "error", "message": f"Channel {_fmt_chno(number)} is used by '{at_number.name}', while the NHL Tonight stream is on channel {_fmt_chno(ours.channel_number)} ('{ours.name}'). Pick a free number or move one of them, then run setup again."}
            if at_number and not ours and name.lower() not in (at_number.name or "").lower() and "nhl tonight" not in (at_number.name or "").lower():
                return {"status": "error", "message": f"Channel {_fmt_chno(number)} is already used by '{at_number.name}'. Choose another channel number and save, then run setup again."}
            channel = ours or at_number

            if channel:
                channel.name, channel.channel_number, channel.logo = name, number, logo
                channel.epg_data, channel.tvg_id = epg, epg_id
                fields = ["name", "channel_number", "logo", "epg_data", "tvg_id"]
                if group:
                    channel.channel_group = group; fields.append("channel_group")
                channel.save(update_fields=fields)
                notes.append(f"updated channel {_fmt_chno(number)}")
            else:
                if not group:
                    group, _ = ChannelGroup.objects.get_or_create_manual(name="Default Group")
                channel = Channel.objects.create(channel_number=number, name=name, logo=logo, epg_data=epg,
                                                 tvg_id=epg_id, channel_group=group)
                ids = [int(x) for x in (s.get("channel_profiles") or []) if str(x).isdigit()]
                profiles = ChannelProfile.objects.filter(id__in=ids) if ids else ChannelProfile.objects.all()
                ChannelProfileMembership.objects.bulk_create(
                    [ChannelProfileMembership(channel_profile=p, channel=channel, enabled=True) for p in profiles],
                    ignore_conflicts=True)
                notes.append(f"created channel {_fmt_chno(number)} in {profiles.count()} profile(s)")

            if not ChannelStream.objects.filter(channel=channel, stream=stream).exists():
                ChannelStream.objects.create(channel=channel, stream=stream, order=0)
                notes.append("attached stream to channel")

        # push settings right away
        try:
            res = self._push(s)
            notes.append(f"settings pushed (mode: {res.get('mode')})")
        except requests.RequestException as e:
            notes.append(f"settings push failed: {e}")

        if logger:
            logger.info("NHL Tonight setup: " + "; ".join(notes))
        return {"status": "ok", "message": "Done: " + "; ".join(notes) + ". The guide appears after the EPG source finishes refreshing (about a minute).",
                "_dispatcharr": {"refresh": "ui"}}
