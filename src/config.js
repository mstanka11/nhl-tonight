// Settings: defaults come from environment variables (docker-compose),
// and anything saved later from the settings page (/data/settings.json) overrides them.
const fs = require('fs');
const path = require('path');

const DATA_DIR = process.env.DATA_DIR || '/data';
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');

function envBool(name, def) {
  const v = process.env[name];
  if (v === undefined || v === '') return def;
  return ['1', 'true', 'yes', 'on'].includes(String(v).toLowerCase());
}
function envNum(name, def) {
  const v = Number(process.env[name]);
  return Number.isFinite(v) && process.env[name] !== '' ? v : def;
}

function parseExtraChannels(s) {
  // Format: "Altitude=1000,Another Channel=1234"
  if (!s) return [];
  return s.split(',').map(p => p.trim()).filter(Boolean).map(p => {
    const [name, chno] = p.split('=').map(x => (x || '').trim());
    return { name, chno };
  }).filter(c => c.name && c.chno);
}

// returns the IANA time zone name if Node knows it, else ''
function validTz(z) {
  z = String(z || '').trim();
  if (!z) return '';
  try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return z; } catch { return ''; }
}

const defaults = {
  xmltvUrl: process.env.XMLTV_URL || '',               // Teamarr XMLTV (or set by the Dispatcharr plugin)
  m3uUrl: process.env.M3U_URL || '',
  timezone: validTz(process.env.DISPLAY_TZ) || validTz(process.env.TZ) || 'America/Denver', // IANA name
  timeFormat: process.env.TIME_FORMAT === '24h' ? '24h' : '12h',   // 12h (7:05 PM) | 24h (19:05)
  favoriteTeam: (process.env.FAVORITE_TEAM || 'COL').toUpperCase(),
  favoriteExtraChannels: parseExtraChannels(process.env.FAVORITE_EXTRA_CHANNELS),
  channelName: process.env.CHANNEL_NAME || 'NHL Tonight',
  channelNumber: process.env.CHANNEL_NUMBER || '1001',
  epgChannelId: process.env.EPG_CHANNEL_ID || 'nhl-tonight',
  publicUrl: process.env.PUBLIC_URL || '',              // e.g. http://192.168.1.50:8095 (blank = use the request's host)
  showLiveScores: envBool('SHOW_LIVE_SCORES', true),
  dayStartHour: envNum('DAY_START_HOUR', 7),          // off-air holds until at least this hour (local)
  noGamesOffAirHour: envNum('NO_GAMES_OFFAIR_HOUR', 23), // on a no-games day, go off-air at this hour
  offAirDelayMin: envNum('OFFAIR_DELAY_MIN', 60),
  xmltvRefreshMin: envNum('XMLTV_REFRESH_MIN', 15),
  m3uRefreshMin: envNum('M3U_REFRESH_MIN', 15),
  espnLiveRefreshSec: envNum('ESPN_LIVE_REFRESH_SEC', 15),   // while a game is in progress (10-60)
  liveDelaySec: envNum('LIVE_DELAY_SEC', 0),
  liveSource: process.env.LIVE_SOURCE === 'espn' ? 'espn' : 'nhl',
  // ---- where to watch ----
  watchTv: process.env.WATCH_TV !== 'false',                  // also list TV networks carrying a game (matched to your channels)
  watchCountries: ['CA', 'US'].includes(process.env.WATCH_COUNTRIES) ? process.env.WATCH_COUNTRIES : 'all',
  watchRules: process.env.WATCH_RULES || '',                  // "NETWORK = 97" lines; see src/watch.js
  slateChannels: envNum('SLATE_CHANNELS', 2),                 // channels on each slate card (0 = all)   // nhl = NHL live feed for scores/goals (ESPN fallback) | espn                  // hold live scores and goal alerts back (0-180) to match delayed game streams
  espnIdleRefreshMin: envNum('ESPN_IDLE_REFRESH_MIN', 15),
  standingsRefreshMin: envNum('STANDINGS_REFRESH_MIN', 60),
  theme: process.env.THEME || 'dark-ice',             // dark-ice | team-colors | broadcast | neon | minimal
  screenSeconds: envNum('SCREEN_SECONDS', 12),
  indicator: process.env.INDICATOR || 'dots',          // dots | segments | counter | none
  progressBar: process.env.PROGRESS_BAR || 'full',    // full | subtle | off  (timer bar under the header)
  screens: {                                          // which screen types are in the rotation
    slate: true, spotlight: true, matchups: true, finals: true,
    standings: true, leaders: true, history: true, ticker: true, goalies: true,
    bracket: true, playoffSeries: true, clinched: true, race: true,  // playoff screens (race = regular season, from raceStart)
    watch: true                                                       // Where to Watch (only when a game has several channels)
  },
  // ---- playoffs ----
  playoffMode: ['auto', 'on', 'off'].includes(process.env.PLAYOFF_MODE) ? process.env.PLAYOFF_MODE : 'auto', // auto follows ESPN's season
  raceStart: /^\d\d-\d\d$/.test(process.env.RACE_START || '') ? process.env.RACE_START : '03-01',      // MM-DD: playoff race screens from this date
  goalAlerts: envBool('GOAL_ALERTS', true),            // full-screen GOAL banner
  goalSound: process.env.GOAL_SOUND || 'favorite',     // goal horn: favorite | all | off
  favScoreBug: envBool('FAV_SCORE_BUG', true),         // favorite-team live score in the top-left corner
  streamMode: process.env.STREAM_MODE || 'on-demand',  // always | on-demand
  idleStopMin: envNum('IDLE_STOP_MIN', 3),             // on-demand: stop encoding this long after the last viewer leaves
  // ---- stream / video ----
  streamEnabled: envBool('STREAM_ENABLED', true),
  videoEncoder: process.env.VIDEO_ENCODER || 'auto',     // auto | h264_nvenc | libx264
  videoBitrateK: envNum('VIDEO_BITRATE_K', 4000),
  // ---- music ----
  musicSource: process.env.MUSIC_SOURCE || 'folder',     // folder | url | off  (folder falls back to url when empty)
  musicDir: process.env.MUSIC_DIR || '/music',
  musicUrl: process.env.MUSIC_URL || 'https://streams.radiomast.io/ref-128k-mp3-stereo',
  musicVolume: envNum('MUSIC_VOLUME', 35),               // 0-100
  offAirMusic: envBool('OFFAIR_MUSIC', false),          // keep the music playing on the off-air screen
  forceMode: process.env.FORCE_MODE || null, // pregame | live | mixed | results | nogames | offair
  testNow: process.env.TEST_NOW || null       // ISO time to pretend "now" is (testing only)
};

let current = { ...defaults };

function load() {
  try {
    if (fs.existsSync(SETTINGS_FILE)) {
      const saved = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8'));
      current = { ...defaults, ...saved };
    } else {
      current = { ...defaults };
    }
  } catch (e) {
    console.error('[config] could not read settings.json, using defaults:', e.message);
    current = { ...defaults };
  }
  return current;
}

function save(patch) {
  current = { ...current, ...patch };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const toSave = {};
  for (const k of Object.keys(current)) {
    if (JSON.stringify(current[k]) !== JSON.stringify(defaults[k])) toSave[k] = current[k];
  }
  fs.writeFileSync(SETTINGS_FILE, JSON.stringify(toSave, null, 2));
  return current;
}

function get() { return current; }

function reset() {
  try { fs.rmSync(SETTINGS_FILE, { force: true }); } catch {}
  current = { ...defaults };
  return current;
}

// coerce incoming values to the same type as the default
function coerce(patch) {
  const out = {};
  for (const [k, v] of Object.entries(patch || {})) {
    if (!(k in defaults)) continue;
    const d = defaults[k];
    const LIMITS = { espnLiveRefreshSec: [10, 60], liveDelaySec: [0, 180], slateChannels: [0, 8] };
    if (LIMITS[k]) { const n = Math.round(Number(v)); if (Number.isFinite(n)) out[k] = Math.min(LIMITS[k][1], Math.max(LIMITS[k][0], n)); }
    else if (typeof d === 'number') { const n = Number(v); if (Number.isFinite(n)) out[k] = n; }
    else if (typeof d === 'boolean') out[k] = v === true || v === 'true' || v === 'on' || v === 1;
    else if (k === 'screens') out[k] = { ...current.screens, ...(v || {}) };
    else if (k === 'favoriteExtraChannels') out[k] = Array.isArray(v) ? v.filter(x => x && x.name && x.chno) : parseExtraChannels(String(v || ''));
    else if (k === 'timezone') { const z = validTz(v); if (z) out[k] = z; else if (v) console.warn(`[config] unknown time zone "${v}" ignored`); }
    else if (k === 'timeFormat') out[k] = v === '24h' ? '24h' : '12h';
    else if (k === 'watchCountries') out[k] = ['CA', 'US'].includes(v) ? v : 'all';
    else if (k === 'liveSource') out[k] = v === 'espn' ? 'espn' : 'nhl';
    else if (k === 'playoffMode') out[k] = ['auto', 'on', 'off'].includes(v) ? v : 'auto';
    else if (k === 'raceStart') { const m = String(v || '').trim().match(/^(\d{1,2})-(\d{1,2})$/); if (m && +m[1] >= 1 && +m[1] <= 12 && +m[2] >= 1 && +m[2] <= 31) out[k] = `${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`; }
    else if (d === null) out[k] = (v === '' || v === 'auto' || v === null) ? null : v;
    else out[k] = String(v ?? '').trim();
  }
  return out;
}

module.exports = { load, save, get, reset, coerce, defaults, DATA_DIR, validTz };
