# Troubleshooting

Start with the status page (`http://<host>:8095/`) and `docker logs nhl-tonight --tail 50`.

| Symptom | Cause | Fix |
|---|---|---|
| `Driver does not support the required nvenc API version` | The FFmpeg build is newer than your NVIDIA driver supports | Use this image (Debian FFmpeg works with driver 470+) or update the driver |
| `encoder: libx264` although you have a GPU | GPU not passed to the container, or `video` capability missing | Keep the `deploy:` GPU block and `NVIDIA_DRIVER_CAPABILITIES=compute,video,utility`; test with the command in [installation](installation.md) |
| `[m3u] failed: HTTP 403` | Dispatcharr Network Access blocks Docker networks | Allow `172.16.0.0/12` for M3U/EPG, or use the Dispatcharr plugin |
| Channel numbers missing for new games | M3U re-read every 15 min; Teamarr just created new channels | `curl -X POST http://<host>:8095/api/refresh`, or the plugin's *Push settings now* |
| Slate empty although Teamarr lists today's games | Before 1.1.1: a custom Teamarr sub-title template without the team names | Update to 1.1.1+: games on Teamarr event channels are recognised by their ESPN event id, whatever the title and sub-title templates say. The log line `[xmltv] ok: …` notes how many games had no team names |
| `XMLTV URL not set` | No Teamarr URL configured | Settings page, `XMLTV_URL`, or select the Teamarr guide in the plugin |
| Tuning in fails / stalls (on-demand) | Proxy gives up before the picture starts (~2 s) | Settings → Video stream → **Always on** |
| Music silent | Off-air, music off, or nothing in folder and stream unreachable | Status page → Music card; try **Skip** |
| Guide empty in the client | EPG source not refreshed yet, or not linked to the channel | Refresh the EPG source in Dispatcharr; run the plugin's *Set up / repair channel* |
| Status page shows `not enough frames to estimate rate` / `Guessed Channel Layout` | Routine FFmpeg start-up notices (older builds) | Harmless; hidden in 1.0.0+ |
| `docker build` says "requires 1 argument" | Missing build context | `docker build -t nhl-tonight:local .` (note the final `.`) |
| Stream restarts repeatedly | Chromium out of shared memory or killed | Keep `shm_size: "512m"`; check `docker logs` for `[stream] restarting:` reasons |
| ESPN data missing | ESPN's unofficial API changed or is unreachable | Screens fall back to guide data; check outbound HTTPS from the container |

### Useful commands

```bash
curl -s http://<host>:8095/api/state  | python3 -m json.tool | head -40    # mode, games, sources
curl -s http://<host>:8095/api/stream | python3 -m json.tool              # stream + music
curl -X POST http://<host>:8095/api/stream/restart                        # restart encoder
docker stats nhl-tonight --no-stream                                      # CPU / memory
```

### Test any time of day

Set **Force mode** on the settings page (or `FORCE_MODE`) to preview pregame/live/results/off-air, and set it
back to *Automatic* afterwards. `TEST_NOW=2026-12-05T22:40:00Z` makes the app pretend it is another time.
