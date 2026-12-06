# Installation

## 1. Requirements

| | |
|---|---|
| Host | Linux x86-64 with Docker (LXC containers work), ~1.5 GB disk for the image |
| CPU / RAM | 1 core while encoding with the GPU (≈80% of one core during live games, ≈0 in on-demand standby); 700 MB RAM |
| GPU (recommended) | NVIDIA GPU + [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html), driver 470 or newer. Without a GPU the CPU encoder (libx264) is used automatically. |
| Guide | A Teamarr XMLTV URL that includes NHL event channels (`teamarr-event-<ESPN id>`) |
| Network | Outbound HTTPS to `site.api.espn.com` / `site.web.api.espn.com` (game data, logos) |

### Check GPU encoding first (optional, NVIDIA only)

```bash
docker run --rm --gpus all -e NVIDIA_DRIVER_CAPABILITIES=compute,video,utility \
  --entrypoint ffmpeg ghcr.io/YOUR_GITHUB_USER/nhl-tonight:latest \
  -hide_banner -f lavfi -i testsrc2=size=1280x720:rate=30 -t 10 -c:v h264_nvenc -f null -
```
It should finish with `frame=  300 … speed=…x`. If your Docker uses the `nvidia` runtime instead of
`--gpus`, replace `--gpus all` with `--runtime=nvidia -e NVIDIA_VISIBLE_DEVICES=all`.

## 2. Deploy

### Docker Compose

```bash
mkdir -p /opt/nhl-tonight/{data,music} && cd /opt/nhl-tonight
curl -LO https://raw.githubusercontent.com/YOUR_GITHUB_USER/nhl-tonight/main/docker-compose.yml
curl -L  https://raw.githubusercontent.com/YOUR_GITHUB_USER/nhl-tonight/main/.env.example -o .env
nano .env
docker compose up -d
docker logs -f nhl-tonight
```

### Portainer

1. **Stacks → Add stack → Web editor**, paste [`docker-compose.yml`](../docker-compose.yml).
2. Under **Environment variables**, add the values from [`.env.example`](../.env.example)
   (or use **Load variables from .env file**).
3. **Deploy the stack.**

### Build from source instead of pulling

```bash
git clone https://github.com/YOUR_GITHUB_USER/nhl-tonight.git && cd nhl-tonight
docker compose -f docker-compose.yml -f docker-compose.build.yml up -d --build
```

### No NVIDIA GPU?

Delete the `deploy:` block at the bottom of `docker-compose.yml`. The status page will show
`encoder: libx264` and use more CPU while encoding (on-demand mode keeps that to viewing time).

## 3. First check

Open `http://<host>:8095/`:

- **Data sources** cards are green (Teamarr XMLTV, ESPN scoreboard/teams/standings/leaders).
- The slate lists today's games with ESPN ✓ and channel numbers (needs `M3U_URL` or the Dispatcharr plugin).
- **Video stream** shows `standby` (on-demand) or `running` with `encoder: h264_nvenc`.

Then play `http://<host>:8095/stream.ts` in VLC (Media → Open Network Stream).

> **Dispatcharr M3U returns 403?** Dispatcharr only serves M3U/EPG to allowed networks. Add Docker's
> networks (`172.16.0.0/12`) under Dispatcharr **Settings → Network Access → M3U/EPG**, or use the
> Dispatcharr plugin, which supplies channel numbers directly.

## 4. Music

Put MP3/M4A/OGG/FLAC/WAV files in the music folder (`NHL_TONIGHT_MUSIC`, mounted at `/music`) or upload them on
the settings page. They play shuffled with fades; new files are picked up automatically. With an empty folder the
channel plays the stream URL from settings — by default Radiomast's royalty-free reference stream.

Royalty-free sources: [Pixabay Music](https://pixabay.com/music/) (free, no attribution required),
[Free Music Archive](https://freemusicarchive.org/) (check each track's license).

## 5. Updating

```bash
docker compose pull && docker compose up -d        # Compose
```
Portainer: **Stacks → nhl-tonight → Editor → Update the stack** with **Re-pull image** enabled.

**Roll back** by pinning a previous version in `.env`, e.g. `NHL_TONIGHT_IMAGE=ghcr.io/YOUR_GITHUB_USER/nhl-tonight:1.0.0`,
then `docker compose up -d`. Remove old images with `docker image prune`.

## 6. Backups

Everything you configured lives in the data folder: `settings.json`, `managed.json`, optional
`team-history.json` overrides, and the generated `logo.png`. Back it up with:

```bash
scripts/backup.sh /mnt/sport-nhl-highlight/data /mnt/backups/nhl-tonight
# nightly at 03:30:
# 30 3 * * * /opt/nhl-tonight/scripts/backup.sh /mnt/sport-nhl-highlight/data /mnt/backups/nhl-tonight
```
