// Background music engine.
// A "feeder" FFmpeg decodes the current track (or a stream URL) to raw PCM.
// We pump that PCM into the main encoder at exactly real-time speed, filling gaps
// with silence, so the video never stalls if a track ends or a stream drops.
const { spawn, execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

const RATE = 48000, CH = 2, BPS = RATE * CH * 2;          // bytes per second of s16le stereo
const EXTS = new Set(['.mp3', '.m4a', '.aac', '.ogg', '.opus', '.flac', '.wav']);

class Audio {
  constructor({ ffmpeg, ffprobe, getCfg, getMode, log, isActive }) {
    Object.assign(this, { ffmpeg, ffprobe, getCfg, getMode, log });
    this.isActive = isActive || (() => true);
    this.horns = {}; this.sting = null;
    this.bufs = []; this.bufLen = 0;
    this.out = null; this.timer = null; this.feeder = null;
    this.order = []; this.pos = 0;
    this.nowPlaying = null; this.source = null;
    this.fails = 0; this.holdUntil = 0;
    this.ctl = setInterval(() => this.update(), 2000);
  }

  // ---- output side (main encoder stdin for audio) ----
  attach(writable) {
    this.out = writable;
    writable.on('error', () => {});
    this.t0 = Date.now(); this.sent = 0;
    clearInterval(this.timer);
    this.timer = setInterval(() => this.pump(), 20);
  }
  detach() { clearInterval(this.timer); this.timer = null; this.out = null; }

  pump() {
    if (!this.out) return;
    const target = Math.floor(((Date.now() - this.t0) * BPS) / 1000 / 4) * 4;
    let need = target - this.sent;
    if (need <= 0) return;
    if (need > BPS / 2) { this.sent = target - BPS / 2; need = BPS / 2; } // event loop stalled: don't burst
    const chunk = this.take(need);
    if (this.sting) this.mixSting(chunk);
    this.out.write(chunk);
    this.sent += need;
    if (this.feeder && this.bufLen < BPS * 2 && this.feeder.stdout.isPaused()) this.feeder.stdout.resume();
  }

  take(n) {
    const out = Buffer.alloc(n); // zero-filled = silence
    let off = 0;
    while (off < n && this.bufs.length) {
      const b = this.bufs[0];
      const k = Math.min(b.length, n - off);
      b.copy(out, off, 0, k);
      off += k;
      if (k === b.length) this.bufs.shift(); else this.bufs[0] = b.subarray(k);
      this.bufLen -= k;
    }
    return out;
  }

  push(b) {
    this.bufs.push(b); this.bufLen += b.length;
    if (this.bufLen > BPS * 4 && this.feeder) this.feeder.stdout.pause();
  }

  // fade whatever is buffered (max 1.5 s) down to silence, drop the rest
  fadeOutBuffer() {
    const keep = Math.min(this.bufLen, Math.floor(BPS * 1.5 / 4) * 4);
    const b = this.take(keep);
    this.bufs = []; this.bufLen = 0;
    const samples = b.length / 2;
    for (let i = 0; i < samples; i++) {
      const g = 1 - i / samples;
      b.writeInt16LE(Math.round(b.readInt16LE(i * 2) * g), i * 2);
    }
    if (b.length) { this.bufs.push(b); this.bufLen = b.length; }
  }

  // ---- music selection ----
  scan(dir) {
    const out = [];
    const walk = d => {
      let ents = [];
      try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
      for (const e of ents) {
        const p = path.join(d, e.name);
        if (e.isDirectory()) walk(p);
        else if (EXTS.has(path.extname(e.name).toLowerCase())) out.push(p);
      }
    };
    walk(dir);
    return out;
  }

  nextFile() {
    const files = this.scan(this.getCfg().musicDir);
    if (!files.length) return null;
    const known = new Set(this.order);
    if (this.pos >= this.order.length || files.some(f => !known.has(f)) || this.order.some(f => !files.includes(f))) {
      this.order = files.sort(() => Math.random() - 0.5);
      this.pos = 0;
    }
    return this.order[this.pos++];
  }

  duration(file) {
    return new Promise(resolve => {
      execFile(this.ffprobe, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file], { timeout: 8000 },
        (err, out) => resolve(err ? null : parseFloat(out) || null));
    });
  }

  wanted() {
    const c = this.getCfg();
    return c.musicSource !== 'off' && (this.getMode() !== 'offair' || c.offAirMusic === true) && this.isActive();
  }

  // ---- goal horn ----
  // Synthesised once with FFmpeg: a bright major chord with harmonics and a quick attack.
  makeHorn(seconds) {
    const notes = [233.08, 293.66, 349.23, 466.16];
    const tone = notes.map(f => `(sin(2*PI*${f}*t)+0.55*sin(4*PI*${f}*t)+0.35*sin(6*PI*${f}*t)+0.2*sin(8*PI*${f}*t))`).join('+');
    const env = `min(1,t*14)*min(1,(${seconds}-t)*2.5)*(1+0.08*sin(2*PI*6*t))`;
    const expr = `0.085*(${tone})*${env}`;
    return new Promise(resolve => {
      execFile(this.ffmpeg, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', `aevalsrc='${expr}':s=${RATE}:d=${seconds}`,
        '-af', 'lowpass=f=3200,alimiter=limit=0.9', '-ac', '2', '-ar', String(RATE), '-f', 's16le', 'pipe:1'],
        { encoding: 'buffer', maxBuffer: 64 * 1024 * 1024, timeout: 20000 }, (err, out) => resolve(err ? null : out));
    });
  }

  async playGoal(big) {
    if (this.getCfg().goalSound === 'off' || !this.out) return;
    const key = big ? 'big' : 'small';
    if (!this.horns[key]) this.horns[key] = await this.makeHorn(big ? 3.2 : 1.6);
    if (this.horns[key]) this.sting = { buf: this.horns[key], pos: 0 };
  }

  // mix the horn over the music (music ducked to 40% while it plays)
  mixSting(chunk) {
    const st = this.sting;
    const n = Math.min(chunk.length, st.buf.length - st.pos) & ~1;
    for (let i = 0; i < n; i += 2) {
      const v = Math.round(chunk.readInt16LE(i) * 0.4 + st.buf.readInt16LE(st.pos + i));
      chunk.writeInt16LE(Math.max(-32768, Math.min(32767, v)), i);
    }
    st.pos += n;
    if (st.pos >= st.buf.length) this.sting = null;
  }

  update() {
    if (!this.wanted()) { if (this.feeder) this.stop(true); return; }
    // folder mode is using the URL fallback, but files have appeared: switch to the folder
    if (this.getCfg().musicSource === 'folder' && this.source === 'url' && Date.now() - (this.lastScan || 0) > 10000) {
      this.lastScan = Date.now();
      if (this.scan(this.getCfg().musicDir).length) { this.log('[music] files found in music folder, switching from stream'); this.reload(); return; }
    }
    if (!this.feeder && Date.now() >= this.holdUntil && !this.starting) this.startNext();
  }

  async startNext() {
    this.starting = true;
    try {
      const c = this.getCfg();
      let src = null, isUrl = false;
      if (c.musicSource === 'folder') src = this.nextFile();
      if (!src && c.musicUrl && c.musicSource !== 'off') { src = c.musicUrl; isUrl = true; }
      if (!src) { this.nowPlaying = null; this.source = 'none (no files in music folder and no URL)'; this.holdUntil = Date.now() + 30000; return; }

      const vol = Math.max(0, Math.min(100, Number(c.musicVolume))) / 100;
      let af = `volume=${vol.toFixed(2)}`;
      if (!isUrl) {
        af += ',afade=t=in:d=2';
        const dur = await this.duration(src);
        if (dur && dur > 10) af += `,afade=t=out:st=${(dur - 3).toFixed(2)}:d=3`;
      }
      const args = ['-hide_banner', '-loglevel', 'error', '-nostdin'];
      if (isUrl && /^https?:/i.test(src)) args.push('-reconnect', '1', '-reconnect_streamed', '1', '-reconnect_delay_max', '10', '-rw_timeout', '20000000');
      args.push('-i', src, '-vn', '-af', af, '-f', 's16le', '-ar', String(RATE), '-ac', String(CH), 'pipe:1');

      const p = spawn(this.ffmpeg, args, { stdio: ['ignore', 'pipe', 'pipe'] });
      const started = Date.now();
      let errText = '';
      this.feeder = p;
      this.nowPlaying = isUrl ? src : path.basename(src);
      this.source = isUrl ? 'url' : 'folder';
      this.lastScan = Date.now();
      this.log(`[music] playing ${this.nowPlaying}`);
      p.stdout.on('data', b => this.push(b));
      p.stderr.on('data', d => { errText = (errText + d).slice(-400); });
      p.on('exit', code => {
        if (this.feeder !== p) return;
        this.feeder = null;
        const quick = Date.now() - started < 3000;
        if (code !== 0 && code !== null) this.log(`[music] ${this.nowPlaying} ended with error: ${errText.trim().split('\n').pop()}`);
        if (quick || (isUrl && code !== 0)) {
          this.fails++;
          this.holdUntil = Date.now() + Math.min(60000, 3000 * this.fails);
        } else {
          this.fails = 0;
        }
      });
    } finally {
      this.starting = false;
    }
  }

  stop(fade) {
    const p = this.feeder;
    this.feeder = null;
    if (p) { try { p.kill('SIGKILL'); } catch {} }
    if (fade) this.fadeOutBuffer(); else { this.bufs = []; this.bufLen = 0; }
    this.nowPlaying = null;
    this.log('[music] stopped');
  }

  // restart the current source (e.g. after a settings change)
  reload() { this.stop(true); this.order = []; this.fails = 0; this.holdUntil = 0; }

  status() {
    const c = this.getCfg();
    return {
      setting: c.musicSource, volume: c.musicVolume, dir: c.musicDir, url: c.musicUrl,
      playing: this.nowPlaying, playingFrom: this.nowPlaying ? this.source : null,
      filesInFolder: this.scan(c.musicDir).length,
      bufferedSec: +(this.bufLen / BPS).toFixed(1)
    };
  }
}

module.exports = { Audio };
