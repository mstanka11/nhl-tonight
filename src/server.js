// NHL Tonight - web server (port 8095)
// Step 4: data service, screens (/tv, /preview) and the MPEG-TS video stream (/stream.ts).
require('./util/log');                 // timestamps on every log line
const path = require('path');
const express = require('express');
const cfg = require('./config');
const state = require('./state');
const { Pipeline, CHROMIUM } = require('./stream/pipeline');
const { buildEpg, buildM3u } = require('./epg');
const fs = require('fs');
const { execFile } = require('child_process');

cfg.load();
const VERSION = require('../package.json').version;
console.log(`[server] NHL Tonight v${VERSION} starting (Node ${process.version}, time zone ${cfg.get().timezone})`);
const PORT = Number(process.env.PORT || 8095);
const app = express();
app.use(express.json());

app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'web', 'status.html')));
app.get('/tv', (req, res) => res.sendFile(path.join(__dirname, 'web', 'tv', 'tv.html')));
app.get('/preview', (req, res) => res.sendFile(path.join(__dirname, 'web', 'preview.html')));
app.use('/tv-assets', express.static(path.join(__dirname, 'web', 'tv')));
app.use('/fonts', express.static(path.join(__dirname, '..', 'node_modules', '@fontsource')));
app.get('/api/tv', (req, res) => res.json(state.tvPayload()));
// Server-sent events: tells the TV page the moment scores change or a goal is detected, so it does not wait
// for its next regular refresh. Events: "scores", "goal"; a comment line every 25 s keeps proxies from closing it.
app.get('/api/events', (req, res) => {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.write('retry: 3000\n\n');
  const off = state.onUpdate((type, payload) => res.write(`event: ${type}\ndata: ${JSON.stringify(payload || {})}\n\n`));
  const ka = setInterval(() => res.write(': keep-alive\n\n'), 25000);
  req.on('close', () => { off(); clearInterval(ka); });
});
app.get('/api/debug/summary/:id', (req, res) => res.json(state.store.summaries[req.params.id] || { error: 'not loaded yet' }));
app.get('/favicon.ico', (req, res) => res.status(204).end());

// ---- guide / playlist / logo for Dispatcharr and IPTV clients ----
const baseUrl = req => (cfg.get().publicUrl || `http://${req.headers.host}`).replace(/\/$/, '');
const sendEpg = (req, res) => { res.type('application/xml').send(buildEpg(state, baseUrl(req))); };
app.get(['/epg.xml', '/xmltv', '/xmltv.xml'], sendEpg);
app.get(['/playlist.m3u', '/m3u'], (req, res) => res.type('audio/x-mpegurl').send(buildM3u(baseUrl(req))));
app.get('/logo.svg', (req, res) => res.sendFile(path.join(__dirname, 'web', 'logo.svg')));
let logoJob = null;
app.get('/logo.png', async (req, res) => {
  const out = path.join(cfg.DATA_DIR, 'logo.png');
  if (!fs.existsSync(out)) {
    // render the SVG to PNG once with headless Chromium (many IPTV apps don't show SVG icons)
    logoJob = logoJob || new Promise(resolve => {
      fs.mkdirSync(cfg.DATA_DIR, { recursive: true });
      execFile(CHROMIUM, ['--headless', '--no-sandbox', '--disable-gpu', '--hide-scrollbars', '--default-background-color=00000000',
        '--window-size=400,400', `--screenshot=${out}`, `http://127.0.0.1:${PORT}/logo.svg`], { timeout: 30000 }, () => resolve());
    });
    await logoJob; logoJob = null;
  }
  if (fs.existsSync(out)) return res.sendFile(out);
  res.sendFile(path.join(__dirname, 'web', 'logo.svg'));
});

// ---- video stream ----
const pipeline = new Pipeline({
  getCfg: cfg.get,
  getMode: () => (state.store.lastState ? state.store.lastState.mode : 'pregame'),
  port: PORT
});
app.get('/stream.ts', (req, res) => pipeline.out.add(req, res));
app.head('/stream.ts', (req, res) => pipeline.out.add(req, res));
app.get('/api/stream', (req, res) => res.json(pipeline.status()));
app.get('/api/tv/active', (req, res) => res.json({ active: pipeline.active() }));
state.onGoal(g => {
  const c = cfg.get();
  if (!pipeline.encoding || !c.goalAlerts || !c.showLiveScores) return;
  if (c.goalSound === 'all' || (c.goalSound === 'favorite' && g.favGoal)) pipeline.audio.playGoal(g.favGoal);
});
app.post('/api/stream/restart', (req, res) => { pipeline.encoder = null; pipeline.restart('requested from settings'); res.json({ ok: true }); });
app.post('/api/music/next', (req, res) => { pipeline.audio.reload(); res.json({ ok: true }); });
app.get('/api/state', (req, res) => res.json({ ...state.getState(), version: VERSION }));
app.get('/api/health', (req, res) => {
  const s = state.getState();
  const ok = !s.sources.xmltv.err && !!s.sources.xmltv.at;
  res.status(ok ? 200 : 503).json({ ok, version: VERSION, mode: s.mode, sources: s.sources });
});
app.get('/settings', (req, res) => res.sendFile(path.join(__dirname, 'web', 'settings.html')));
app.get('/api/settings', (req, res) => res.json(cfg.get()));
app.get('/api/settings/meta', (req, res) => res.json({
  defaults: cfg.defaults,
  teams: state.store.teams.list.map(t => ({ abbr: t.abbr, name: t.name })).sort((a, b) => a.name.localeCompare(b.name)),
  music: pipeline.audio.status(),
  stream: pipeline.status(),
  mode: state.store.lastState ? state.store.lastState.mode : null,
  managed: state.store.managed,
  timezones: (Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : []),
  commonTimezones: COMMON_TZ
}));
const COMMON_TZ = [
  ['America/St_Johns', 'Newfoundland'], ['America/Halifax', 'Atlantic (Halifax)'], ['America/New_York', 'Eastern (New York, Toronto)'],
  ['America/Chicago', 'Central (Chicago, Dallas)'], ['America/Winnipeg', 'Central (Winnipeg)'], ['America/Denver', 'Mountain (Denver)'],
  ['America/Edmonton', 'Mountain (Calgary, Edmonton)'], ['America/Phoenix', 'Arizona (no DST)'], ['America/Los_Angeles', 'Pacific (Los Angeles, Seattle)'],
  ['America/Vancouver', 'Pacific (Vancouver)'], ['America/Anchorage', 'Alaska'], ['Pacific/Honolulu', 'Hawaii'],
  ['Europe/London', 'UK (London)'], ['Europe/Berlin', 'Central Europe (Berlin, Prague)'], ['Europe/Stockholm', 'Sweden (Stockholm)'],
  ['Europe/Helsinki', 'Finland (Helsinki)'], ['Australia/Sydney', 'Australia (Sydney)'], ['UTC', 'UTC']
];
const MUSIC_KEYS = ['musicSource', 'musicUrl', 'musicVolume', 'musicDir', 'offAirMusic'];
const VIDEO_KEYS = ['videoEncoder', 'videoBitrateK'];
// apply a settings patch and its side effects (used by the settings page and the Dispatcharr plugin)
async function applySettings(raw) {
  const patch = cfg.coerce(raw);
  delete patch.testNow;
  const before = { ...cfg.get() };
  cfg.save(patch);
  const changed = Object.keys(patch).filter(k => JSON.stringify(before[k]) !== JSON.stringify(cfg.get()[k]));
  if (changed.some(k => MUSIC_KEYS.includes(k))) pipeline.audio.reload();
  if (changed.includes('videoEncoder')) pipeline.encoder = null;
  if (changed.includes('streamMode') || changed.includes('idleStopMin')) pipeline.applyMode();
  if (changed.length) await state.refreshAll();
  return { changed, needsStreamRestart: changed.some(k => VIDEO_KEYS.includes(k)) };
}
app.post('/api/settings', async (req, res) => {
  const r = await applySettings(req.body);
  res.json({ settings: cfg.get(), ...r });
});

// ---- Dispatcharr plugin: settings + channel numbers (Dispatcharr is the source of truth) ----
const MANAGED_FILE = path.join(cfg.DATA_DIR, 'managed.json');
try { state.store.managed = JSON.parse(fs.readFileSync(MANAGED_FILE, 'utf8')); } catch {}
app.post('/api/managed', async (req, res) => {
  const body = req.body || {};
  const r = await applySettings(body.settings || {});
  if (Array.isArray(body.channelMap)) state.applyChannelMap(body.channelMap);
  if (Array.isArray(body.allChannels) && body.allChannels.length) state.applyAllChannels(body.allChannels);
  state.store.managed = { by: 'Dispatcharr plugin', version: body.pluginVersion || null, at: new Date(), channels: (body.channelMap || []).length };
  try { fs.writeFileSync(MANAGED_FILE, JSON.stringify(state.store.managed)); } catch {}
  if (r.changed.length) console.log(`[managed] settings from Dispatcharr plugin: ${r.changed.join(', ')}`);
  const st = state.getState();
  res.json({ ok: true, ...r, appVersion: require('../package.json').version, epgChannelId: cfg.get().epgChannelId,
    mode: st.mode, modeReason: st.modeReason, games: st.counts, stream: pipeline.status() });
});
app.delete('/api/managed', (req, res) => {
  state.store.managed = null; try { fs.rmSync(MANAGED_FILE, { force: true }); } catch {}
  res.json({ ok: true });
});
app.post('/api/settings/reset', async (req, res) => {
  cfg.reset(); pipeline.audio.reload(); pipeline.encoder = null;
  await state.refreshAll();
  res.json({ settings: cfg.get() });
});

// ---- music folder management ----
const AUDIO_EXT = /\.(mp3|m4a|aac|ogg|opus|flac|wav)$/i;
const safeName = n => path.basename(String(n || '')).replace(/[^\w.\- ()]/g, '_');
app.get('/api/music/files', (req, res) => {
  const dir = cfg.get().musicDir;
  let files = [];
  try { files = fs.readdirSync(dir).filter(f => AUDIO_EXT.test(f)).map(f => ({ name: f, mb: +(fs.statSync(path.join(dir, f)).size / 1048576).toFixed(1) })); } catch {}
  res.json({ dir, files: files.sort((a, b) => a.name.localeCompare(b.name)), playing: pipeline.audio.status().playing });
});
app.put('/api/music/upload', express.raw({ type: '*/*', limit: '200mb' }), (req, res) => {
  const name = safeName(req.query.name);
  if (!AUDIO_EXT.test(name)) return res.status(400).json({ error: 'Only mp3, m4a, aac, ogg, opus, flac or wav files' });
  try {
    fs.mkdirSync(cfg.get().musicDir, { recursive: true });
    fs.writeFileSync(path.join(cfg.get().musicDir, name), req.body);
    res.json({ ok: true, name });
  } catch (e) { res.status(500).json({ error: e.message }); }
});
app.delete('/api/music/files/:name', (req, res) => {
  const name = safeName(req.params.name);
  try { fs.rmSync(path.join(cfg.get().musicDir, name)); res.json({ ok: true }); }
  catch (e) { res.status(404).json({ error: e.message }); }
});
app.post('/api/refresh', async (req, res) => {
  await state.refreshAll();
  res.json({ ok: true });
});

app.listen(PORT, '0.0.0.0', () => {
  console.log(`[server] NHL Tonight v${VERSION} listening on :${PORT}`);
  state.start();
  if (cfg.get().streamEnabled) setTimeout(() => pipeline.start().catch(e => console.error('[stream] start failed:', e)), 3000);
  else console.log('[stream] disabled (STREAM_ENABLED=false)');
});
