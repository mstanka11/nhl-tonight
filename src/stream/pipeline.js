// Video pipeline: Xvfb (virtual screen) -> Chromium showing /tv -> FFmpeg x11grab
// -> H.264 (NVENC on the GPU, libx264 fallback) + AAC music -> MPEG-TS -> HTTP clients.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const { Audio } = require('./audio');

const DISPLAY = process.env.X_DISPLAY || ':99';
const W = 1280, H = 720, FPS = 30;
const wait = ms => new Promise(r => setTimeout(r, ms));

function firstExisting(list, fallback) {
  for (const p of list) if (p && fs.existsSync(p)) return p;
  return fallback;
}

const FFMPEG = process.env.FFMPEG_PATH || firstExisting(['/usr/lib/jellyfin-ffmpeg/ffmpeg'], 'ffmpeg');
const FFPROBE = process.env.FFPROBE_PATH || firstExisting(['/usr/lib/jellyfin-ffmpeg/ffprobe'], 'ffprobe');
const CHROMIUM = process.env.CHROMIUM_PATH || firstExisting(['/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/google-chrome'], 'chromium');

// ---------------------------------------------------------------- HTTP fan-out
class Broadcaster {
  constructor() {
    this.clients = new Set(); this.recent = []; this.recentBytes = 0; this.bytes = 0; this.lastData = 0; this.pat = null; this.pmt = null;
    // while the encoder is starting (on-demand), send MPEG-TS null packets so players/proxies don't time out
    const NULLPKT = Buffer.alloc(188, 0xff); NULLPKT[0] = 0x47; NULLPKT[1] = 0x1f; NULLPKT[2] = 0xff; NULLPKT[3] = 0x10;
    const KEEP = Buffer.concat(Array(7).fill(NULLPKT));
    setInterval(() => {
      if (!this.clients.size || Date.now() - this.lastData < 1000) return;
      for (const res of this.clients) res.write(KEEP);
    }, 500);
  }

  // chunk is always a whole number of 188-byte TS packets
  push(chunk) {
    this.bytes += chunk.length; this.lastData = Date.now();
    let kf = -1;
    for (let o = 0; o + 188 <= chunk.length; o += 188) {
      if (chunk[o] !== 0x47) continue;
      const pid = ((chunk[o + 1] & 0x1f) << 8) | chunk[o + 2];
      if (pid === 0x0000) this.pat = Buffer.from(chunk.subarray(o, o + 188));
      else if (pid === 0x1000) this.pmt = Buffer.from(chunk.subarray(o, o + 188));
      else if (pid === 0x0100 && kf < 0 && (chunk[o + 1] & 0x40)) {
        const afc = (chunk[o + 3] >> 4) & 3;
        if ((afc === 2 || afc === 3) && chunk[o + 4] > 0 && (chunk[o + 5] & 0x40)) kf = o; // random-access (keyframe) start
      }
    }
    // keep ~3 s so a new viewer can start at the latest keyframe instantly
    this.recent.push({ t: Date.now(), chunk, kf }); this.recentBytes += chunk.length;
    while (this.recent.length && Date.now() - this.recent[0].t > 3000) this.recentBytes -= this.recent.shift().chunk.length;
    for (const res of this.clients) {
      if (res.writableLength > 16 * 1024 * 1024) { res.destroy(); this.clients.delete(res); continue; }
      res.write(chunk);
    }
  }

  add(req, res) {
    res.writeHead(200, { 'Content-Type': 'video/mp2t', 'Cache-Control': 'no-cache, no-store', Connection: 'keep-alive', 'Access-Control-Allow-Origin': '*' });
    if (req.method === 'HEAD') return res.end();
    if (Date.now() - this.lastData > 3000) { this.recent = []; this.recentBytes = 0; }
    let i = -1;
    for (let k = this.recent.length - 1; k >= 0; k--) if (this.recent[k].kf >= 0) { i = k; break; }
    if (i >= 0) {
      if (this.pat) res.write(this.pat);
      if (this.pmt) res.write(this.pmt);
      res.write(this.recent[i].chunk.subarray(this.recent[i].kf));
      for (let k = i + 1; k < this.recent.length; k++) res.write(this.recent[k].chunk);
    }
    this.clients.add(res);
    const who = req.headers['x-forwarded-for'] || req.socket.remoteAddress;
    console.log(`[stream] viewer connected (${who}), ${this.clients.size} watching`);
    if (this.onCount) this.onCount(this.clients.size);
    req.on('close', () => {
      this.clients.delete(res);
      console.log(`[stream] viewer left (${who}), ${this.clients.size} watching`);
      if (this.onCount) this.onCount(this.clients.size);
    });
  }
}

// ---------------------------------------------------------------- pipeline
class Pipeline {
  constructor({ getCfg, getMode, port }) {
    this.getCfg = getCfg; this.getMode = getMode; this.port = port;
    this.out = new Broadcaster();
    this.out.onCount = n => this.viewersChanged(n);
    this.audio = new Audio({ ffmpeg: FFMPEG, ffprobe: FFPROBE, getCfg, getMode, log: m => console.log(m), isActive: () => this.encoding });
    this.procs = {}; this.restarts = 0; this.startedAt = null; this.state = 'stopped';
    this.encoder = null; this.lastErr = []; this.restarting = false; this.stopping = false;
    this.baseReady = false; this.encoding = false; this.idleTimer = null; this.encoderStartedAt = null;
  }

  log(m) { console.log(`[stream] ${m}`); }
  onDemand() { return this.getCfg().streamMode === 'on-demand'; }
  active() { return this.encoding; }

  detectEncoder() {
    const want = this.getCfg().videoEncoder;
    if (want && want !== 'auto') return Promise.resolve(want);
    return new Promise(resolve => {
      execFile(FFMPEG, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=256x144:r=30', '-frames:v', '10',
        '-c:v', 'h264_nvenc', '-f', 'null', '-'], { timeout: 20000 }, (err, so, se) => {
        if (!err) return resolve('h264_nvenc');
        this.log('WARNING: NVIDIA encoder not available, falling back to CPU (libx264). Reason: ' + String(se || err.message).trim().split('\n').pop());
        resolve('libx264');
      });
    });
  }

  encoderArgs() {
    const br = Math.round(this.getCfg().videoBitrateK) + 'k';
    const buf = Math.round(this.getCfg().videoBitrateK * 2) + 'k';
    const common = ['-b:v', br, '-maxrate', br, '-bufsize', buf, '-g', String(FPS * 2), '-bf', '0', '-profile:v', 'high'];
    if (this.encoder === 'h264_nvenc') return ['-c:v', 'h264_nvenc', '-preset', 'p4', '-rc', 'cbr', ...common, '-forced-idr', '1'];
    return ['-c:v', 'libx264', '-preset', 'veryfast', '-tune', 'zerolatency', ...common, '-x264-params', 'nal-hrd=cbr:repeat-headers=1'];
  }

  async start() {
    this.stopping = false;
    await this.launch();
    // nightly refresh while off-air and nobody watching (keeps Chromium fresh)
    clearInterval(this.nightly);
    this.nightly = setInterval(() => {
      const h = Number(new Intl.DateTimeFormat('en-US', { timeZone: this.getCfg().timezone, hour: 'numeric', hourCycle: 'h23' }).format(new Date()));
      const today = new Date().toDateString();
      if (h === 4 && this.getMode() === 'offair' && this.out.clients.size === 0 && this.lastNightly !== today) { this.lastNightly = today; this.restart('nightly refresh'); }
    }, 60000);
  }

  // Xvfb + Chromium (stay up in both modes; Chromium idles on a blank page when not encoding)
  async launch() {
    this.state = 'starting'; this.baseReady = false;
    if (!this.encoder) { this.encoder = await this.detectEncoder(); this.log(`encoder: ${this.encoder} · ffmpeg: ${FFMPEG} · chromium: ${CHROMIUM}`); }
    const env = { ...process.env, DISPLAY };
    const { spawnSync } = require('child_process');
    try { spawnSync('pkill', ['-9', '-f', `Xvfb ${DISPLAY}`]); } catch {}
    try { spawnSync('pkill', ['-9', '-f', 'user-data-dir=/tmp/nt-chrome']); } catch {}
    try { fs.rmSync(`/tmp/.X${DISPLAY.slice(1)}-lock`, { force: true }); fs.rmSync(`/tmp/.X11-unix/X${DISPLAY.slice(1)}`, { force: true }); } catch {}
    try { fs.rmSync('/tmp/nt-chrome/SingletonLock', { force: true }); } catch {}
    await wait(300);

    this.procs.xvfb = spawn('Xvfb', [DISPLAY, '-screen', '0', `${W}x${H}x24`, '-nolisten', 'tcp', '-ac'], { stdio: 'ignore' });
    this.watch('xvfb');
    await wait(1500);

    const url = `http://127.0.0.1:${this.port}/tv?pipeline=1`;
    this.procs.chrome = spawn(CHROMIUM, [
      '--no-sandbox', '--test-type', '--kiosk', `--app=${url}`, `--window-size=${W},${H}`, '--window-position=0,0',
      '--force-device-scale-factor=1', '--no-first-run', '--no-default-browser-check', '--disable-infobars',
      '--disable-session-crashed-bubble', '--noerrdialogs', '--hide-scrollbars', '--disable-dev-shm-usage',
      '--disable-features=Translate,MediaRouter,DialMediaRouteProvider', '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows', '--disable-gpu',
      '--user-data-dir=/tmp/nt-chrome', '--password-store=basic', '--mute-audio'
    ], { env, stdio: ['ignore', 'ignore', 'pipe'] });
    this.procs.chrome.stderr.on('data', () => {});
    this.watch('chrome');
    await wait(5000);

    this.baseReady = true;
    this.state = 'standby';
    this.startedAt = new Date();
    if (!this.onDemand() || this.out.clients.size > 0) await this.startEncoder();
    else this.log('on-demand: standing by until a viewer connects');
  }

  async startEncoder() {
    if (this.encoding || !this.baseReady || this.stopping) return;
    this.encoding = true;          // the /tv page wakes up within ~1 s
    this.state = 'starting encoder';
    await wait(1500);
    if (!this.encoding) return;
    const env = { ...process.env, DISPLAY };
    const args = [
      '-hide_banner', '-loglevel', 'warning', '-nostdin',
      '-thread_queue_size', '512', '-f', 'x11grab', '-draw_mouse', '0', '-framerate', String(FPS), '-video_size', `${W}x${H}`, '-i', `${DISPLAY}.0+0,0`,
      '-thread_queue_size', '1024', '-use_wallclock_as_timestamps', '1', '-f', 's16le', '-ar', '48000', '-ch_layout', 'stereo', '-i', 'pipe:3',
      '-map', '0:v', '-map', '1:a',
      '-vf', 'format=yuv420p', '-r', String(FPS),
      ...this.encoderArgs(),
      '-af', 'aresample=async=1000:first_pts=0', '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-ac', '2',
      '-f', 'mpegts', '-mpegts_pmt_start_pid', '4096', '-mpegts_start_pid', '256', '-flush_packets', '1', 'pipe:1'
    ];
    const ff = spawn(FFMPEG, args, { env, stdio: ['ignore', 'pipe', 'pipe', 'pipe'] });
    this.procs.ffmpeg = ff;
    this.audio.attach(ff.stdio[3]);
    let rem = Buffer.alloc(0);
    ff.stdout.on('data', c => {
      const b = rem.length ? Buffer.concat([rem, c]) : c;
      const n = b.length - (b.length % 188);
      rem = b.subarray(n);
      if (n) this.out.push(b.subarray(0, n));
    });
    ff.stderr.on('data', d => {
      for (const line of String(d).split('\n').map(x => x.trim()).filter(Boolean)) {
        // routine start-up notices from FFmpeg: not shown on the status page or in the logs
        if (/Past duration|non monotonic|Queue input is backward|not enough frames to estimate|consider increasing probesize|Guessed Channel Layout|^\[(x11grab|aist)[^\]]*\]$/i.test(line)) continue;
        this.lastErr.push(line); if (this.lastErr.length > 20) this.lastErr.shift();
        console.log('[ffmpeg] ' + line);
      }
    });
    this.watch('ffmpeg');
    this.encoderStartedAt = Date.now();
    this.state = 'running';
    this.log(`encoding (${this.encoder}) → /stream.ts${this.onDemand() ? ' [on-demand]' : ''}`);
    clearInterval(this.stallTimer);
    this.stallTimer = setInterval(() => {
      if (this.encoding && this.state === 'running' && Date.now() - Math.max(this.out.lastData, this.encoderStartedAt) > 20000) this.restart('no output for 20 s');
    }, 5000);
  }

  stopEncoder(reason) {
    if (!this.encoding) return;
    this.log(`encoder stopped (${reason})`);
    this.encoding = false;
    clearInterval(this.stallTimer);
    const ff = this.procs.ffmpeg; this.procs.ffmpeg = null;
    this.audio.detach();
    if (ff && ff.exitCode === null) { try { ff.kill('SIGKILL'); } catch {} }
    if (this.baseReady) this.state = 'standby';
  }

  viewersChanged(n) {
    if (!this.onDemand()) return;
    if (n > 0) {
      clearTimeout(this.idleTimer); this.idleTimer = null;
      if (!this.encoding) this.startEncoder();
    } else if (this.encoding && !this.idleTimer) {
      const min = Math.max(0, Number(this.getCfg().idleStopMin) || 0);
      this.log(`no viewers; stopping encoder in ${min} min`);
      this.idleTimer = setTimeout(() => { this.idleTimer = null; if (this.out.clients.size === 0 && this.onDemand()) this.stopEncoder('no viewers'); }, min * 60000);
    }
  }

  // called after the stream mode setting changes
  applyMode() {
    if (!this.onDemand()) { clearTimeout(this.idleTimer); this.idleTimer = null; this.startEncoder(); }
    else this.viewersChanged(this.out.clients.size);
  }

  watch(name) {
    const p = this.procs[name];
    p.on('error', e => { this.log(`${name} failed to start: ${e.message}`); this.restart(`${name} error`); });
    p.on('exit', (code, sig) => { if (this.procs[name] === p && !this.stopping) this.restart(`${name} exited (${code ?? sig})`); });
  }

  killAll() {
    this.encoding = false; this.baseReady = false;
    this.audio.detach();
    for (const k of ['ffmpeg', 'chrome', 'xvfb']) {
      const p = this.procs[k]; this.procs[k] = null;
      if (p && p.exitCode === null) { try { p.kill('SIGKILL'); } catch {} }
    }
  }

  restart(reason) {
    if (this.restarting || this.stopping) return;
    this.restarting = true; this.restarts++; this.state = 'restarting';
    this.log(`restarting: ${reason}`);
    clearInterval(this.stallTimer);
    this.killAll();
    setTimeout(async () => {
      this.restarting = false;
      try { await this.launch(); } catch (e) { this.log('launch failed: ' + e.message); setTimeout(() => this.restart('launch failed'), 10000); }
    }, 4000);
  }

  stop() { this.stopping = true; clearInterval(this.stallTimer); clearInterval(this.nightly); this.killAll(); this.state = 'stopped'; }

  status() {
    return {
      state: this.state, mode: this.getCfg().streamMode, encoding: this.encoding, encoder: this.encoder, startedAt: this.startedAt, restarts: this.restarts,
      viewers: this.out.clients.size, outputKbps: this.encoding ? Math.round(this.out.recentBytes * 8 / 3 / 1000) : 0,
      lastOutputAgoSec: this.out.lastData ? Math.round((Date.now() - this.out.lastData) / 1000) : null,
      idleStopIn: this.idleTimer ? `${this.getCfg().idleStopMin} min after last viewer` : null,
      totalMB: +(this.out.bytes / 1048576).toFixed(1), ffmpeg: FFMPEG, chromium: CHROMIUM,
      recentFfmpegMessages: this.lastErr.slice(-5), music: this.audio.status()
    };
  }
}

module.exports = { Pipeline, CHROMIUM };
