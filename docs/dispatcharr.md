# Dispatcharr integration

Two ways to put NHL Tonight on a Dispatcharr channel: the **companion plugin** (recommended, Dispatcharr 0.34+)
or a **manual** custom stream + EPG source.

## Companion plugin (recommended)

The plugin runs inside Dispatcharr and controls the NHL Tonight container. The heavy work (Chromium, encoder,
music) stays in the container.

| | |
|---|---|
| **Set up / repair channel** | Creates or adopts the custom stream (`<container>/stream.ts`), the channel (number, name, group, logo, profiles), an XMLTV EPG source for `<container>/epg.xml` (hourly), and links the `nhl-tonight` guide entry to the channel. Safe to run again; never takes over a channel number used by another channel. |
| **Source of truth** | A leader-elected service pushes the plugin's settings to the container about once a minute (only when something changed, plus a 10-minute heartbeat). The container's settings page shows a *Managed by Dispatcharr* banner and becomes read-only. |
| **Channel numbers** | Read directly from Dispatcharr's channels that use the selected Teamarr EPG source, matched by guide id — no M3U link or Network Access rule needed. |
| **Teamarr guide** | Pick your Teamarr EPG source from a list; the plugin sends its URL to the container. |
| **Buttons** | Push settings now · Container status · Refresh game data · Skip music track · Restart video stream |
| **Capabilities** | `outbound_network` (talk to the container), `persistent_service` (the sync service) |

### Install from the plugin repository (gets updates automatically)

1. Dispatcharr → **Plugins → Repositories → Add**, URL:
   `https://github.com/mstanka11/nhl-tonight/releases/download/plugin-repo/manifest.json`
2. **NHL Tonight** appears under the available plugins → **Install**. New versions show an **Update** button.
   If the plugin was imported by hand before, installing from the repository takes it over; its settings are kept.
3. Continue with step 3 below.

The repository is unsigned, so Dispatcharr may label it as not verified; that is expected for a personal repository.

### Install from a zip

1. Download `nhl-tonight-plugin.zip` from this repository's
   [Releases](https://github.com/mstanka11/nhl-tonight/releases) (or install from Dispatcharr's Plugin Hub
   once listed).
2. Dispatcharr → **Plugins → Import Plugin** → choose the zip.
3. **Enable** it and approve the two capabilities.
4. Click the **reload** icon so the dropdowns fill with your EPG sources, channel groups and profiles
   (Dispatcharr only runs a plugin's code once it is enabled).
5. Set your preferences (theme, music, …) **before** entering the container address — once the address is
   saved, the plugin's values replace the container's.
6. Enter the **container address** (e.g. `http://192.168.1.50:8095`), check **Teamarr guide**, **Save**.
7. Click **Set up / repair channel**, then **Container status**.

Removing or disabling the plugin leaves the container running with the last settings it received.
`DELETE http://<container>:8095/api/managed` clears the *managed* banner.

## Manual setup

1. **Guide:** M3U & EPG Manager → add an **XMLTV** EPG source with URL `http://<container>:8095/epg.xml`
   (refresh hourly).
2. **Stream:** create a custom stream with URL `http://<container>:8095/stream.ts`.
3. **Channel:** create a channel (e.g. 1001), attach the stream, set EPG to `nhl-tonight`, logo
   `http://<container>:8095/logo.png`.
4. Use a pass-through (proxy) stream profile — the video is already H.264 720p.
5. For channel numbers on screen, set the container's **Dispatcharr M3U URL** and allow Docker's networks
   (`172.16.0.0/12`) under **Settings → Network Access → M3U/EPG**.

## Clients

Any client of your Dispatcharr (M3U, XC codes, HDHomeRun) sees the channel like any other. Tested with AerioTV
via Dispatcharr XC.
