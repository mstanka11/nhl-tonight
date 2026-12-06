# NHL Tonight — Dispatcharr plugin (companion)

Requires Dispatcharr 0.34.0+ and the NHL Tonight container (app 1.0.0+):
https://github.com/YOUR_GITHUB_USER/nhl-tonight

What it does
- **Set up / repair channel**: creates or adopts the custom stream (`<container>/stream.ts`), the channel
  (number/name/group/logo), the XMLTV EPG source (`<container>/epg.xml`, hourly) and links the
  `nhl-tonight` guide entry to the channel. Safe to run again; never takes over a channel number used by
  another channel.
- **Settings are the source of truth**: a background service pushes them to the container about once a
  minute (only when something changed, plus a 10-minute heartbeat). "Push settings now" sends immediately.
- **Channel numbers**: read from Dispatcharr's own channels that use the selected Teamarr EPG source
  (matched by guide id), so the container no longer needs the M3U link.
- Buttons: Container status, Refresh game data, Skip music track, Restart video stream.

Capabilities requested: `outbound_network` (talk to the container) and `persistent_service` (the sync service).
