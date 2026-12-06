# NHL Tonight - Step 4 image: data service + screens + MPEG-TS stream
#  - Debian 13 (trixie): Chromium (renders the screens) + FFmpeg 7.1 (screen capture + NVIDIA NVENC)
#  - Node.js 22 copied from the official image
FROM node:22-bookworm-slim AS nodebin

FROM debian:trixie-slim

ENV NODE_ENV=production \
    PORT=8095 \
    DATA_DIR=/data \
    MUSIC_DIR=/music \
    TZ=America/Denver \
    NVIDIA_VISIBLE_DEVICES=all \
    NVIDIA_DRIVER_CAPABILITIES=compute,video,utility

RUN apt-get update \
 && apt-get install -y --no-install-recommends \
      ffmpeg chromium xvfb procps tzdata ca-certificates fonts-dejavu-core \
 && rm -rf /var/lib/apt/lists/* \
 && echo "checking ffmpeg features..." \
 && ffmpeg -hide_banner -encoders 2>/dev/null | grep -q h264_nvenc \
 && ffmpeg -hide_banner -devices 2>/dev/null | grep -q x11grab \
 && echo "ffmpeg OK: x11grab + h264_nvenc present"

COPY --from=nodebin /usr/local/bin/node /usr/local/bin/node
COPY --from=nodebin /usr/local/lib/node_modules /usr/local/lib/node_modules
RUN ln -sf /usr/local/lib/node_modules/npm/bin/npm-cli.js /usr/local/bin/npm && node -v && npm -v

WORKDIR /app
COPY package.json ./
RUN npm install --omit=dev --no-audit --no-fund
COPY src ./src

VOLUME ["/data", "/music"]
EXPOSE 8095

HEALTHCHECK --interval=60s --timeout=10s --start-period=90s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:8095/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "src/server.js"]
