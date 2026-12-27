// Central state: refreshes the sources on a schedule and combines them into
// one "what should the channel be showing right now" object.
const cfg = require('./config');
const { getText } = require('./util/http');
const { parseXmltv } = require('./sources/xmltv');
const { parseM3u, normName } = require('./sources/m3u');
const espn = require('./sources/espn');
const playoffs = require('./playoffs');
const nhl = require('./sources/nhl');
const watch = require('./watch');
const T = require('./util/time');
const fs = require('fs');
const path = require('path');

const MIN = 60000;

const store = {
  xmltv: { games: [], channels: {}, at: null, err: null, count: 0 },
  m3u: { channels: [], byName: new Map(), byTvgId: new Map(), at: null, err: null, source: 'm3u' },
  managed: null,         // { by, version, at } when the Dispatcharr plugin is the source of truth
  boards: {},            // dateKey -> { events, at }
  espn: { at: null, err: null },
  nhl: { at: null, err: null, live: 0 },  // NHL live feed (scores and goals of games in progress)
  broadcasts: {},        // Eastern date -> { at, games: [{ away, home, start, broadcasts }] } (NHL's TV listings)
  broadcastsErr: null,
  m3uAll: { channels: [], at: null },     // every channel of the Dispatcharr M3U (for TV networks carrying games)
  teams: { list: [], at: null, err: null },
  standings: { groups: [], at: null, err: null },
  finalSeen: {},         // game key -> Date first seen as final
  summaries: {},         // eventId -> normalised ESPN game summary
  leaders: { boards: [], at: null, err: null },
  history: { teams: {}, at: null, err: null },
  goals: [],             // recent goals (live score increases)
  lastScores: {},        // eventId -> {a, h}
  lastState: null
};

// ---- clock (TEST_NOW lets us pretend it's another time; the clock keeps running) ----
let clockOffset = 0;
function initClock() {
  const t = cfg.get().testNow;
  clockOffset = t ? (new Date(t).getTime() - Date.now()) : 0;
  if (t) console.log(`[clock] TEST_NOW active, pretending it is ${new Date(Date.now() + clockOffset).toISOString()}`);
}
function now() { return new Date(Date.now() + clockOffset); }

// ---- refreshers ----
async function refreshXmltv() {
  const url = cfg.get().xmltvUrl;
  if (!url) { store.xmltv.err = 'XMLTV URL not set (settings page, XMLTV_URL, or the Dispatcharr plugin)'; return; }
  try {
    const text = await getText(url, 30000);
    const parsed = parseXmltv(text);
    store.xmltv = { ...parsed, at: new Date(), err: null, count: parsed.games.length };
    resolveGuideTeams();
    const nhlCount = parsed.games.filter(g => g.nhl).length;
    const noNames = parsed.games.filter(g => g.nhl && g.fromEventChannel && g.teamsFrom !== 'guide').length;
    console.log(`[xmltv] ok: ${nhlCount} NHL game blocks (${parsed.games.length} in the guide), ${Object.keys(parsed.channels).length} channels` +
      (noNames ? ` (${noNames} without team names in the sub-title; teams taken from ESPN by event id)` : ''));
  } catch (e) {
    store.xmltv.err = e.message;
    console.error('[xmltv] failed:', e.message);
  }
}

// Teamarr event channels carry the ESPN event id, so ESPN's team names are used for those games. This keeps the
// slate working with custom Teamarr title/sub-title templates that leave the team names out.
//
// It also decides which guide games are NHL games (g.nhl): Teamarr's guide covers every sport. A game on an event
// channel is NHL when its ESPN event id is on ESPN's NHL scoreboard. For a day whose NHL scoreboard isn't loaded
// (later days in the guide), or a team channel without an event id, the guide's own hockey markers decide.
function resolveGuideTeams() {
  const tz = cfg.get().timezone;
  const byId = new Map();
  const loaded = new Set();
  for (const [k, b] of Object.entries(store.boards)) { if (b.events.length) loaded.add(k); for (const e of b.events) byId.set(String(e.id), e); }
  for (const g of store.xmltv.games || []) {
    const e = g.eventId && byId.get(String(g.eventId));
    if (e && e.home && e.away && e.home.name && e.away.name) { g.away = e.away.name; g.home = e.home.name; if (!g.teamsFrom) g.teamsFrom = 'espn'; }
    g.nhl = !!e || (g.hockey && !(g.eventId && loaded.has(T.dateKey(g.start, tz))));
  }
}

// Every numbered Dispatcharr channel, pushed by the plugin (1.3.0+), for finding TV networks (where to watch)
function applyAllChannels(list) {
  const channels = list.filter(x => x && x.name && x.chno).map(x => ({ name: String(x.name), chno: String(x.chno) }));
  store.m3uAll = { channels, at: new Date(), source: 'dispatcharr-plugin' };
}

// Channel numbers pushed by the Dispatcharr plugin: [{ name, tvgId, chno }]
function applyChannelMap(list) {
  const byName = new Map(), byTvgId = new Map(), channels = [];
  for (const c of list || []) {
    if (!c || c.chno == null || c.chno === '') continue;
    const ch = { name: String(c.name || ''), tvgName: String(c.name || ''), chno: String(c.chno), tvgId: c.tvgId || null };
    channels.push(ch);
    if (ch.name) byName.set(normName(ch.name), ch);
    if (ch.tvgId) byTvgId.set(String(ch.tvgId), ch);
  }
  store.m3u = { channels, byName, byTvgId, at: new Date(), err: null, source: 'dispatcharr-plugin' };
}

async function refreshM3u() {
  // The plugin keeps the Teamarr channel numbers current; while its map is fresh the M3U is still read (if set)
  // for the full channel list, which the "where to watch" TV-network matching uses.
  const pluginFresh = store.m3u.source === 'dispatcharr-plugin' && store.m3u.at && Date.now() - store.m3u.at < 30 * MIN;
  const url = cfg.get().m3uUrl;
  if (!url) { if (!pluginFresh) store.m3u.err = 'M3U_URL not set (channel numbers disabled)'; return; }
  try {
    const parsed = parseM3u(await getText(url, 20000));
    // the plugin's full channel list (exactly what is in Dispatcharr) wins over the M3U's
    if (!(store.m3uAll.source === 'dispatcharr-plugin' && Date.now() - store.m3uAll.at < 30 * MIN)) store.m3uAll = { channels: parsed.channels, at: new Date(), source: 'M3U' };
    if (pluginFresh) return;
    store.m3u = { ...parsed, byTvgId: new Map(), at: new Date(), err: null, source: 'm3u' };
    console.log(`[m3u] ok: ${parsed.channels.length} channels`);
  } catch (e) {
    store.m3u.err = e.message;
    console.error('[m3u] failed:', e.message);
  }
}

// ---- live updates pushed to the TV page (server-sent events) ----
const updateListeners = new Set();
function onUpdate(fn) { updateListeners.add(fn); return () => updateListeners.delete(fn); }
function emit(type, payload) { for (const fn of updateListeners) { try { fn(type, payload); } catch {} } }
const scoreSig = events => JSON.stringify((events || []).map(e => [e.id, e.state, e.home && e.home.score, e.away && e.away.score, e.detail]));

let boardSeq = 0;
function applyBoard(key, events, at, seq) {
  const prev = store.boards[key];
  if (prev && prev.seq > seq) return false;               // a newer read already landed
  store.boards[key] = { events, at, seq };
  const today = T.dateKey(now(), cfg.get().timezone);
  playoffs.ingest(events, key, key < today && events.every(e => e.completed));
  if (!prev || scoreSig(prev.events) !== scoreSig(events)) emit('scores');
  return true;
}

// NHL TV listings (which networks carry each game), for the Eastern dates of today's and tomorrow's games.
async function refreshBroadcasts() {
  const c = cfg.get();
  if (c.watchTv === false) return;
  const tz = c.timezone, today = T.dateKey(now(), tz);
  const dates = new Set([T.dateKey(now(), 'America/New_York')]);
  for (const g of store.xmltv.games || []) {
    const k = T.dateKey(g.start, tz);
    if (g.nhl && (k === today || k === T.addDays(today, 1))) dates.add(T.dateKey(g.start, 'America/New_York'));
  }
  for (const d of dates) {
    try {
      const games = await nhl.scores(d);
      store.broadcasts[d] = { at: new Date(), games: games.map(g => ({ away: g.away.abbr, home: g.home.abbr, start: g.start, broadcasts: g.broadcasts })) };
      store.broadcastsErr = null;
    } catch (e) { store.broadcastsErr = e.message; console.error(`[nhl] TV listings ${d} failed:`, e.message); }
  }
  for (const d of Object.keys(store.broadcasts)) if (d < T.addDays(today, -2)) delete store.broadcasts[d];
}

function broadcastsFor(start, awayAbbr, homeAbbr) {
  const day = store.broadcasts[T.dateKey(start, 'America/New_York')];
  if (!day) return [];
  const A = nhl.espnAbbr;
  const g = day.games.find(x => x.away === A(awayAbbr) && x.home === A(homeAbbr));
  return g ? g.broadcasts : [];
}

// NHL live feed: for games in progress (or due to start), take scores, clock and goals from the NHL's own feed
// when it is ahead of ESPN. A team's score only ever moves up here; ESPN corrects disallowed goals later.
async function overlayNhl(events) {
  if (cfg.get().liveSource === 'espn') return;
  const t = now().getTime();
  const cand = events.filter(e => e.home && e.away && (e.state === 'in' ||
    (e.state === 'pre' && t >= e.date.getTime() - 5 * MIN && t < e.date.getTime() + 5 * 60 * MIN)));
  if (!cand.length) return;
  const byDate = {};
  try {
    for (const e of cand) {
      const d = T.dateKey(e.date, 'America/New_York');        // the NHL groups games by Eastern date
      if (!byDate[d]) byDate[d] = await nhl.scores(d);
      const A = nhl.espnAbbr, nick = s => String(s || '').toLowerCase();
      const ng = byDate[d].find(x => x.away.abbr === A(e.away.abbr) && x.home.abbr === A(e.home.abbr)) ||
        byDate[d].find(x => x.home.name && nick(x.home.name) === nick(e.home.shortName) && x.start && Math.abs(x.start - e.date) < 30 * MIN);
      if (!ng || !ng.live) continue;
      let changed = false;
      for (const side of ['away', 'home']) {
        if (ng[side].score != null && ng[side].score > (e[side].score ?? 0)) { e[side].score = ng[side].score; changed = true; }
      }
      if (e.state === 'pre') { e.state = 'in'; changed = true; }
      if (ng.detail) e.detail = ng.detail;
      e.nhlGoals = ng.goals;
      if (changed) e.liveSource = 'nhl';
    }
    if (store.nhl.err) console.log('[nhl] live feed is answering again');
    store.nhl = { at: new Date(), err: null, live: Object.values(byDate).flat().filter(g => g.live).length };
  } catch (e) {
    if (!store.nhl.err) console.error('[nhl] live feed failed (using ESPN only until it answers):', e.message);
    store.nhl = { ...store.nhl, err: e.message };
  }
}

// Live delay (setting liveDelaySec): a board with a game in progress is read now but shown that many seconds
// later, so scores and goal alerts on the channel line up with game streams that run behind real time.
async function refreshBoard(key) {
  const events = await espn.scoreboard(key);
  await overlayNhl(events);
  const seq = ++boardSeq, at = new Date();
  const delayMs = Math.min(180, Math.max(0, Number(cfg.get().liveDelaySec) || 0)) * 1000;
  const prev = store.boards[key];
  const live = events.some(e => e.state === 'in') || (prev && prev.events.some(e => e.state === 'in'));
  if (delayMs > 0 && live && prev) {
    setTimeout(async () => {
      if (applyBoard(key, events, at, seq)) await detectGoals([key]);
    }, delayMs);
    return prev.events;
  }
  applyBoard(key, events, at, seq);
  return events;
}

async function refreshEspn() {
  const tz = cfg.get().timezone;
  const today = T.dateKey(now(), tz);
  const keys = [T.addDays(today, -1), today, T.addDays(today, 1)];
  // Today's board is always re-fetched. Yesterday's and tomorrow's only when they are stale (idle interval) or
  // still have a game in progress / about to start (late games run past midnight), so fast live polling
  // doesn't re-download boards that cannot change.
  const idleMs = cfg.get().espnIdleRefreshMin * MIN;
  const active = k => ((store.boards[k] || {}).events || [])
    .some(e => e.state === 'in' || (e.state === 'pre' && e.date - now() < 15 * MIN));
  try {
    for (const k of keys) {
      const b = store.boards[k];
      if (k === today || !b || Date.now() - b.at >= idleMs * 0.9 || active(k)) await refreshBoard(k);
    }
    // look further ahead (up to 7 days) for the next game day if tomorrow is empty
    if (!store.boards[keys[2]].events.length) {
      for (let i = 2; i <= 7; i++) {
        const k = T.addDays(today, i);
        const b = store.boards[k];
        const events = (b && Date.now() - b.at < 6 * 60 * MIN) ? b.events : await refreshBoard(k);
        if (events.length) break;
      }
    }
    // forget boards older than 3 days
    for (const k of Object.keys(store.boards)) if (k < T.addDays(today, -3)) delete store.boards[k];
    resolveGuideTeams();
    playoffs.setBoardsPostseason(Object.entries(store.boards).some(([k, b]) => k >= keys[0] && b.events.some(e => e.seasonType === 3)));
    store.espn = { at: new Date(), err: null };
    await detectGoals([keys[0], keys[1]]);
  } catch (e) {
    store.espn.err = e.message;
    console.error('[espn] scoreboard failed:', e.message);
  }
}

// ---- goal detection (score increases between refreshes) ----
let goalListener = null;
function onGoal(fn) { goalListener = fn; }

async function detectGoals(dayKeys) {
  const c = cfg.get();
  const fav = c.favoriteTeam;
  const fresh = [];
  for (const k of dayKeys) {
    for (const e of ((store.boards[k] || {}).events || [])) {
      if (!e.home || !e.away || e.home.score == null || e.away.score == null) continue;
      const cur = { a: e.away.score, h: e.home.score };
      const prev = store.lastScores[e.id];
      store.lastScores[e.id] = cur;
      if (!prev || e.state === 'pre') continue;              // first look at this game: no alert
      for (const [side, before, after] of [['away', prev.a, cur.a], ['home', prev.h, cur.h]]) {
        if (after > before) {
          const t = e[side];
          const ng = (e.nhlGoals || []).filter(x => x.team === nhl.espnAbbr(t.abbr) && (x.away == null || (x.away === cur.a && x.home === cur.h)));
          const nhlScorer = ng.length ? `${ng[ng.length - 1].name}${ng[ng.length - 1].toDate ? ` (${ng[ng.length - 1].toDate})` : ''}` : null;
          fresh.push({
            id: `${e.id}:${cur.a}-${cur.h}:${side}`, eventId: e.id, at: new Date(),
            team: { abbr: t.abbr, name: t.name, shortName: t.shortName, id: t.id, color: t.color, altColor: t.altColor },
            away: { abbr: e.away.abbr, score: cur.a, id: e.away.id }, home: { abbr: e.home.abbr, score: cur.h, id: e.home.id },
            detail: e.detail, favGoal: t.abbr === fav, favGame: [e.home.abbr, e.away.abbr].includes(fav), scorer: nhlScorer, source: e.liveSource || 'espn'
          });
        }
      }
    }
  }
  for (const g of fresh) {
    // name the scorer: the NHL feed usually has it already; otherwise ESPN's play-by-play (at most 2.5 s)
    if (!g.scorer) try {
      const sm = await Promise.race([espn.summary(g.eventId), new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 2500))]);
      store.summaries[g.eventId] = sm;
      const mine = sm.scoring.filter(p => p.teamId === String(g.team.id));
      if (mine.length) g.scorer = mine[mine.length - 1].text;
    } catch {}
    console.log(`[goal] ${g.team.abbr} scores: ${g.away.abbr} ${g.away.score} - ${g.home.score} ${g.home.abbr}${g.scorer ? ' · ' + g.scorer : ''} (via ${g.source === 'nhl' ? 'NHL feed' : 'ESPN'})`);
    store.goals.push(g);
    if (goalListener) { try { goalListener(g); } catch {} }
    emit('goal', { id: g.id });
  }
  store.goals = store.goals.filter(g => Date.now() - g.at < 15 * MIN);
}

async function refreshTeams() {
  try { store.teams = { list: await espn.teams(), at: new Date(), err: null }; }
  catch (e) { store.teams.err = e.message; console.error('[espn] teams failed:', e.message); }
}

async function refreshStandings() {
  try { store.standings = { groups: await espn.standings(), at: new Date(), err: null }; }
  catch (e) { store.standings.err = e.message; console.error('[espn] standings failed:', e.message); }
}

async function refreshLeaders() {
  const po = playoffs.active() && playoffs.hasData();
  try { store.leaders = { boards: await espn.leagueLeaders(5, po, po ? playoffs.season() : null), at: new Date(), err: null, playoffs: po }; }
  catch (e) { store.leaders.err = e.message; store.leaders.playoffs = po; console.error('[espn] leaders failed:', e.message); }
}

function loadHistory() {
  const user = path.join(cfg.DATA_DIR, 'team-history.json');
  const builtIn = path.join(__dirname, 'data', 'team-history.json');
  try {
    const file = fs.existsSync(user) ? user : builtIn;
    store.history = { teams: JSON.parse(fs.readFileSync(file, 'utf8')).teams || {}, at: new Date(), err: null, file };
  } catch (e) { store.history.err = e.message; console.error('[history] failed:', e.message); }
}

// Summaries: pregame every 30 min, live every 2 min, final once (then kept).
async function refreshSummaries() {
  const st = store.lastState || buildState();
  const t = Date.now();
  let n = 0;
  for (const g of st.games) {
    if (!g.eventId || !g.espnFound) continue;
    const cur = store.summaries[g.eventId];
    const age = cur ? t - cur.fetchedAt : Infinity;
    const need = !cur
      || (g.phase === 'upcoming' && age > 30 * MIN)
      || (g.phase === 'live' && age > 2 * MIN)
      || (g.phase === 'done' && !cur.completed && age > 2 * MIN);
    if (!need) continue;
    try { store.summaries[g.eventId] = await espn.summary(g.eventId); n++; }
    catch (e) { console.error(`[espn] summary ${g.eventId} failed:`, e.message); }
  }
  // drop summaries for games no longer on any recent slate
  const keep = new Set(st.games.map(g => g.eventId));
  for (const id of Object.keys(store.summaries)) if (!keep.has(id) && t - store.summaries[id].fetchedAt > 36 * 60 * MIN) delete store.summaries[id];
  if (n) console.log(`[espn] summaries refreshed: ${n}`);
}

// ---- combining ----
function findEspnEvent(g) {
  const tz = cfg.get().timezone;
  const k = T.dateKey(g.start, tz);
  const pool = [k, T.addDays(k, -1), T.addDays(k, 1)].flatMap(d => (store.boards[d] || {}).events || []);
  if (g.eventId) {
    const byId = pool.find(e => e.id === g.eventId);
    if (byId) return byId;
  }
  const want = normName(`${g.away} at ${g.home}`);
  return pool.find(e => normName(e.name) === want && Math.abs(e.date - g.start) < 6 * 60 * MIN) || null;
}

// Every channel showing a game, in this order: Teamarr feeds (lowest number first, labelled Home / Away / French …),
// the favourite team's extra channels, then TV networks carrying it (from the NHL's listings, matched to the user's
// channel names; setting watchTv). Each: { chno, name, label, kind: 'event' | 'extra' | 'tv', team?, network? }
function channelsFor(g, ev) {
  const c = cfg.get();
  const out = [];
  const seen = new Set();
  for (const ch of g.channels) {
    const m = store.m3u.byTvgId.get(String(ch.id)) || store.m3u.byName.get(normName(ch.displayName));
    if (m && m.chno && !seen.has(m.chno)) { seen.add(m.chno); out.push({ name: m.name, chno: m.chno, label: watch.feedLabel(ch.variant, m.name), kind: 'event' }); }
  }
  // lowest channel number first (e.g. Teamarr home feed on the first channel, away feed on the next)
  out.sort((a, b) => (parseFloat(a.chno) || 0) - (parseFloat(b.chno) || 0));
  const fav = c.favoriteTeam;
  const involvesFav = ev ? [ev.home && ev.home.abbr, ev.away && ev.away.abbr].includes(fav)
    : (store.teams.list.find(t => t.abbr === fav) || {}).name && [g.home, g.away].includes(store.teams.list.find(t => t.abbr === fav).name);
  if (involvesFav) {
    for (const x of c.favoriteExtraChannels || []) {
      if (!seen.has(x.chno)) { seen.add(x.chno); out.push({ name: x.name, chno: x.chno, extra: true, label: x.name, kind: 'extra' }); }
    }
  }
  if (c.watchTv !== false) {
    const awayAbbr = ev && ev.away ? ev.away.abbr : (store.teams.list.find(t => t.name === g.away) || {}).abbr;
    const homeAbbr = ev && ev.home ? ev.home.abbr : (store.teams.list.find(t => t.name === g.home) || {}).abbr;
    if (awayAbbr && homeAbbr) {
      const list = (ev ? (ev.broadcasts || []).map(n => ({ network: n, market: null, country: 'US' })) : []);
      const all = [...broadcastsFor(g.start, awayAbbr, homeAbbr), ...list];
      const exclude = new Set([...seen, String(c.channelNumber)]);
      const tv = watch.tvChannels(all, store.m3uAll.channels.length ? store.m3uAll.channels : store.m3u.channels,
        { rules: watch.parseRules(c.watchRules), countries: c.watchCountries || 'all', exclude, homeAbbr, awayAbbr });
      out.push(...tv);
    }
  }
  return out;
}

function enrich(g, n) {
  const c = cfg.get();
  const tz = c.timezone;
  const ev = findEspnEvent(g);
  // ESPN flips to "in" at the real puck drop (often 5-10 min after the listed time);
  // from the listed time onward we treat the game as started ("Puck drop soon").
  const started = ev ? (ev.state !== 'pre' || n >= g.start) : n >= g.start;
  // Final = ESPN says completed. If ESPN has no data for the game, fall back to the
  // EPG "Final:" postgame line (only once the game has started), or 30 min past the EPG block.
  const isFinal = ev ? ev.completed
    : (n >= g.start && (!!g.epgFinal || n >= new Date(g.stop.getTime() + 30 * MIN)));
  // When did it end? If we watched it go from live -> final, use that moment.
  // Otherwise (e.g. container restarted after the game) the best estimate is the EPG stop time.
  if (!isFinal) { store.finalSeen[g.key] = null; }
  else if (store.finalSeen[g.key] === undefined) { store.finalSeen[g.key] = g.stop; }
  else if (store.finalSeen[g.key] === null) { store.finalSeen[g.key] = n; }
  // "Whichever comes later": EPG block must have ended AND the game must be final.
  const doneAt = isFinal ? new Date(Math.max(g.stop.getTime(), store.finalSeen[g.key].getTime())) : null;
  const phase = (isFinal && n >= g.stop) ? 'done' : (started ? 'live' : 'upcoming');

  const team = (side) => {
    const e = ev && ev[side];
    const fullName = side === 'home' ? g.home : g.away;
    const t = e || store.teams.list.find(x => x.name === fullName) || {};
    const tl = store.teams.list.find(x => (t.id && x.id === t.id) || x.name === fullName) || {};
    let score = (e && started) ? e.score : null;
    if (score === null && g.epgFinal && isFinal) {
      if (g.epgFinal.teamA === fullName) score = g.epgFinal.scoreA;
      if (g.epgFinal.teamB === fullName) score = g.epgFinal.scoreB;
    }
    return {
      name: fullName,
      abbr: t.abbr || null,
      shortName: t.shortName || null,
      id: t.id || tl.id || null,
      logo: t.logo || tl.logo || null,
      logoDark: tl.logoDark || t.logo || null,
      color: t.color || null,
      altColor: t.altColor || null,
      record: e ? e.record : null,
      homeRecord: e ? e.homeRecord : null,
      awayRecord: e ? e.awayRecord : null,
      score,
      winner: e ? e.winner : null,
      linescores: e ? e.linescores : [],
      probables: e ? e.probables : [],
      leaders: e ? e.leaders : []
    };
  };

  return {
    key: g.key,
    eventId: (ev && ev.id) || g.eventId,
    start: g.start,
    stop: g.stop,
    startText: T.fmtTime(g.start, tz),
    windowText: `${T.fmtTime(g.start, tz)} – ${T.fmtTime(g.stop, tz)}`,
    phase,                       // upcoming | live | done
    started,
    isFinal,
    doneAt,
    espnFound: !!ev,
    espnState: ev ? ev.state : null,
    statusText: ev
      ? (ev.state === 'pre' ? (n >= g.start ? 'Puck drop soon' : T.fmtTime(g.start, tz)) : ev.detail)
      : (isFinal ? 'Final (from guide)' : (started ? 'In progress (guide)' : T.fmtTime(g.start, tz))),
    period: ev ? ev.period : null,
    clock: ev ? ev.clock : null,
    venue: (ev && ev.venue) || g.venueText,
    city: ev ? ev.city : null,
    broadcasts: ev ? ev.broadcasts : [],
    headline: ev ? ev.headline : null,
    // playoff game: round, game number and the series as ESPN reports it for this game
    playoff: ev && playoffs.active() ? playoffs.gameLabel(ev, id => ((String(ev.home && ev.home.id) === String(id) ? ev.home : ev.away) || {}).abbr || '') : null,
    channels: channelsFor(g, ev),
    away: team('away'),
    home: team('home'),
    favorite: [ev && ev.home && ev.home.abbr, ev && ev.away && ev.away.abbr].includes(c.favoriteTeam)
  };
}

function slateInfo(games) {
  if (!games.length) return null;
  const allDone = games.every(g => g.phase === 'done');
  const lastDone = allDone ? new Date(Math.max(...games.map(g => g.doneAt.getTime()))) : null;
  return { allDone, lastDone };
}

function phaseMode(games) {
  if (games.some(g => g.phase === 'live')) return 'live';
  if (games.every(g => g.phase === 'upcoming')) return 'pregame';
  if (games.every(g => g.phase === 'done')) return 'results';
  return 'mixed';   // some finished, others still to come, none in progress
}

function eventsSummary(key) {
  const b = store.boards[key];
  if (!b) return null;
  const tz = cfg.get().timezone;
  return {
    dateKey: key,
    dateText: T.fmtDateLong(key),
    games: b.events.map(e => ({
      id: e.id,
      startText: T.fmtTime(e.date, tz),
      start: e.date,
      away: e.away && { abbr: e.away.abbr, name: e.away.name, logo: e.away.logo, record: e.away.record },
      home: e.home && { abbr: e.home.abbr, name: e.home.name, logo: e.home.logo, record: e.home.record },
      venue: e.venue,
      playoff: playoffs.active() ? playoffs.gameLabel(e, id => ((String(e.home && e.home.id) === String(id) ? e.home : e.away) || {}).abbr || '') : null
    }))
  };
}

function buildState() {
  const c = cfg.get();
  const tz = c.timezone;
  const n = now();
  const today = T.dateKey(n, tz);
  const yday = T.addDays(today, -1);
  const hour = T.localHour(n, tz);
  const delay = c.offAirDelayMin * MIN;

  // Today's slate only comes from Teamarr event channels; team channels also list
  // future games, which would otherwise appear before the guide is regenerated.
  const slateGames = store.xmltv.games.filter(g => g.nhl && g.fromEventChannel && g.home && g.away);
  const forDay = d => slateGames.filter(g => T.dateKey(g.start, tz) === d).map(g => enrich(g, n));

  const yGames = forDay(yday);
  const tGames = forDay(today);
  const ys = slateInfo(yGames);

  let slateKey, games, mode, reason;
  if (ys && !(ys.allDone && n >= new Date(ys.lastDone.getTime() + delay))) {
    slateKey = yday; games = yGames; mode = phaseMode(yGames);
    reason = "Yesterday's slate is still wrapping up";
  } else if (tGames.length) {
    slateKey = today; games = tGames;
    const ts = slateInfo(tGames);
    if (ts.allDone && n >= new Date(ts.lastDone.getTime() + delay)) {
      mode = 'offair'; reason = `All games final; off-air since ${T.fmtTime(new Date(ts.lastDone.getTime() + delay), tz)}`;
    } else if (hour < c.dayStartHour && !tGames.some(g => g.started)) {
      mode = 'offair'; reason = `Before ${c.dayStartHour}:00 day start`;
    } else {
      mode = phaseMode(tGames); reason = 'Following today\'s guide';
    }
  } else {
    slateKey = today; games = [];
    const espnToday = (store.boards[today] || {}).events || [];
    if (hour < c.dayStartHour) { mode = 'offair'; reason = `Before ${c.dayStartHour}:00 day start`; }
    else if (espnToday.length) { mode = 'offair'; reason = `ESPN lists ${espnToday.length} games today but the guide has none yet (waiting for Teamarr refresh)`; }
    else if (hour >= c.noGamesOffAirHour) { mode = 'offair'; reason = 'No games today; past no-games off-air hour'; }
    else { mode = 'nogames'; reason = 'No NHL games in the guide or on ESPN today'; }
  }
  if (c.forceMode) { reason = `FORCED (actual: ${mode} — ${reason})`; mode = c.forceMode; }

  // next game day (for off-air / no-games screens). Start at the slate's own day when none of its
  // games have started — e.g. after midnight the slate is "today" but Teamarr hasn't listed it yet.
  let next = null;
  const fromToday = !games.length || games.every(g => g.phase === 'upcoming');
  for (let i = fromToday ? 0 : 1; i <= 7 && !next; i++) {
    const s = eventsSummary(T.addDays(slateKey, i));
    if (s && s.games.length) next = s;
  }

  const fav = store.teams.list.find(t => t.abbr === c.favoriteTeam) || { abbr: c.favoriteTeam };

  const state = {
    generatedAt: n,
    nowText: `${T.fmtTime(n, tz)} ${T.tzAbbr(n, tz)}`,
    timezone: tz,
    today,
    slateKey,
    slateText: T.fmtDateLong(slateKey),
    mode,
    modeReason: reason,
    counts: {
      total: games.length,
      upcoming: games.filter(g => g.phase === 'upcoming').length,
      live: games.filter(g => g.phase === 'live').length,
      done: games.filter(g => g.phase === 'done').length
    },
    games,
    next,
    favorite: fav,
    standings: store.standings.groups,
    playoffs: playoffs.status(),
    settings: {
      channelName: c.channelName,
      channelNumber: c.channelNumber,
      showLiveScores: c.showLiveScores,
      favoriteTeam: c.favoriteTeam
    },
    sources: {
      xmltv: { url: c.xmltvUrl, at: store.xmltv.at, err: store.xmltv.err, gameBlocks: store.xmltv.count },
      m3u: { url: store.m3u.source === 'dispatcharr-plugin' ? 'from Dispatcharr plugin' : c.m3uUrl, at: store.m3u.at, err: store.m3u.err, channels: store.m3u.channels.length },
      espnScoreboard: { at: store.espn.at, err: store.espn.err, days: Object.keys(store.boards).sort() },
      espnTeams: { at: store.teams.at, err: store.teams.err, teams: store.teams.list.length },
      espnStandings: { at: store.standings.at, err: store.standings.err, groups: store.standings.groups.map(g => g.name) },
      espnLeaders: { at: store.leaders.at, err: store.leaders.err, boards: store.leaders.boards.map(b => b.key) },
      espnSummaries: { count: Object.keys(store.summaries).length },
      nhlLive: { ...store.nhl, enabled: c.liveSource !== 'espn' },
      tvListings: { enabled: c.watchTv !== false, at: Object.values(store.broadcasts).map(b => b.at).sort().pop() || null, err: store.broadcastsErr,
        days: Object.keys(store.broadcasts).length, channels: (store.m3uAll.channels.length ? store.m3uAll.channels : store.m3u.channels).length,
        channelSource: store.m3uAll.channels.length ? (store.m3uAll.source === 'dispatcharr-plugin' ? 'Dispatcharr plugin' : 'M3U') : 'Teamarr channels only (update the plugin or set M3U_URL for TV networks)' },
      teamHistory: { at: store.history.at, err: store.history.err, teams: Object.keys(store.history.teams).length }
    }
  };
  store.lastState = state;
  return state;
}

// ---- scheduler ----
const due = { xmltv: 0, m3u: 0, espn: 0, teams: 0, standings: 0, leaders: 0, summaries: 0, playoffs: 0, broadcasts: 0 };
// +/-10 % random spread so the many copies of this app don't all hit ESPN at the same moment
const jit = ms => Math.round(ms * (0.9 + Math.random() * 0.2));
let running = false;

async function tick() {
  if (running) return;
  running = true;
  try {
    const c = cfg.get();
    const t = Date.now();
    if (t >= due.xmltv) { await refreshXmltv(); due.xmltv = t + c.xmltvRefreshMin * MIN; }
    if (t >= due.m3u) { await refreshM3u(); due.m3u = t + c.m3uRefreshMin * MIN; }
    if (t >= due.teams) { await refreshTeams(); due.teams = t + jit(24 * 60 * MIN); }
    if (t >= due.espn) {
      await refreshEspn();
      const s = buildState();
      // a game in progress: fast (espnLiveRefreshSec, default 15 s); about to start or wrapping up: 30 s; else idle
      const inPlay = Object.values(store.boards).some(b => b.events.some(e => e.state === 'in'));
      const busy = s.counts.live > 0 || s.games.some(g => g.phase === 'upcoming' && g.start - now() < 15 * MIN);
      due.espn = t + jit(inPlay ? Math.max(10, c.espnLiveRefreshSec) * 1000 : busy ? 30 * 1000 : c.espnIdleRefreshMin * MIN);
    }
    if (t >= due.standings) { await refreshStandings(); due.standings = t + jit(c.standingsRefreshMin * MIN); }
    // leaders switch between season and playoff stats when playoff mode turns on or off
    if (t >= due.leaders || !!store.leaders.playoffs !== (playoffs.active() && playoffs.hasData())) { await refreshLeaders(); due.leaders = t + jit(60 * MIN); }
    // TV listings for today's and tomorrow's games
    if (t >= due.broadcasts && store.xmltv.at) { await refreshBroadcasts(); due.broadcasts = t + jit(30 * MIN); }
    // playoff history and that season's standings: one request every few seconds until complete
    if (t >= due.playoffs && playoffs.needsWork()) { await playoffs.workStep(T.dateKey(now(), c.timezone)); due.playoffs = t + jit(3000); }
    buildState();
    if (t >= due.summaries) { await refreshSummaries(); due.summaries = t + jit(60 * 1000); }
  } catch (e) {
    console.error('[state] tick error:', e);
  } finally {
    running = false;
  }
}

function start() {
  initClock();
  loadHistory();
  playoffs.load();
  tick();
  setInterval(tick, 2000);   // fine-grained so live polling lands close to its target interval
}

function refreshAll() {
  for (const k of Object.keys(due)) due[k] = 0;
  return tick();
}

function getState() { return buildState(); }

// Everything the TV screens need, in one payload.
function tvPayload() {
  const st = buildState();
  const c = cfg.get();
  const tz = c.timezone;
  const teamsById = Object.fromEntries(store.teams.list.map(t => [t.id, t]));
  const standingRow = abbr => {
    for (const g of store.standings.groups) {
      const i = g.entries.findIndex(e => e.abbr === abbr);
      if (i >= 0) return { ...g.entries[i], division: g.name, divRank: i + 1 };
    }
    return null;
  };
  const historyFor = (abbr, name) => store.history.teams[abbr] || Object.values(store.history.teams).find(h => h.name === name) || null;
  const fmtDay = d => new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(d));

  const hideLive = !c.showLiveScores;
  const games = st.games.map(g => {
    const sm = store.summaries[g.eventId] || null;
    const side = t => {
      const byTeam = arr => (arr || []).find(x => x.teamId === String(t.id) || x.abbr === t.abbr) || null;
      const lf = sm && byTeam(sm.lastFive);
      const ld = sm && byTeam(sm.leaders);
      const inj = sm && byTeam(sm.injuries);
      const ts = sm && byTeam(sm.teamStats);
      const goalies = sm ? (g.home.id && String(g.home.id) === String(t.id) ? sm.goalies.home : sm.goalies.away) : null;
      const shots = ts && g.phase !== 'upcoming' ? (ts.stats.shotsTotal ?? ts.stats.shots ?? ts.stats.shotsOnGoal ?? null) : null;
      return {
        ...t,
        score: (hideLive && g.phase === 'live') ? null : t.score,
        linescores: (hideLive && g.phase === 'live') ? [] : t.linescores,
        standing: standingRow(t.abbr),
        history: historyFor(t.abbr, t.name),
        lastFive: lf ? lf.games.map(x => ({ ...x, dateText: x.date ? fmtDay(x.date) : '' })) : [],
        leaders: ld ? ld.cats : [],
        injuries: inj ? inj.list.slice(0, 4) : [],
        goalies: goalies ? goalies.list : [],
        shots
      };
    };
    const away = side(g.away);
    const home = side(g.home);
    const byId = id => (String(home.id) === String(id) ? home : (String(away.id) === String(id) ? away : null));
    return {
      ...g,
      away, home,
      scoresHidden: hideLive && g.phase === 'live',
      seasonSeries: sm ? sm.seasonSeries : null,
      scoring: sm && !(hideLive && g.phase === 'live') ? sm.scoring.map(p => {
        const tm = byId(p.teamId) || (p.teamAbbr ? { abbr: p.teamAbbr } : {});
        return { ...p, teamAbbr: tm.abbr || p.teamAbbr, teamLogo: tm.logoDark || null };
      }) : [],
      summaryAt: sm ? sm.fetchedAt : null
    };
  });

  // favourite team
  const fav = st.favorite;
  const favGame = games.find(g => g.favorite) || null;
  let favNext = null;
  // 1st choice: Teamarr's team channel lists the favourite's upcoming games for ~2 weeks
  const favFull = (teamsById[fav.id] || {}).name;
  const nowD = now();
  const upcoming = store.xmltv.games
    .filter(g => g.nhl && favFull && (g.home === favFull || g.away === favFull) && g.start > nowD && (!favGame || g.start.getTime() !== new Date(favGame.start).getTime()))
    .sort((a, b) => a.start - b.start)[0];
  if (upcoming) {
    const home = upcoming.home === favFull;
    const oppName = home ? upcoming.away : upcoming.home;
    const opp = store.teams.list.find(t => t.name === oppName) || { name: oppName };
    favNext = { start: upcoming.start, dayText: fmtDay(upcoming.start), timeText: T.fmtTime(upcoming.start, tz), home, opp: { abbr: opp.abbr || oppName, name: oppName, logoDark: opp.logoDark || opp.logo, logo: opp.logo }, venue: upcoming.venueText };
  }
  const keys = favNext ? [] : Object.keys(store.boards).sort().filter(k => k >= st.slateKey);
  for (const k of keys) {
    const ev = store.boards[k].events.find(e => (e.home && e.home.abbr === fav.abbr) || (e.away && e.away.abbr === fav.abbr));
    if (ev && ev.state === 'pre' && (!favGame || ev.id !== favGame.eventId)) {
      const home = ev.home.abbr === fav.abbr;
      const opp = home ? ev.away : ev.home;
      favNext = { start: ev.date, dayText: fmtDay(ev.date), timeText: T.fmtTime(ev.date, tz), home, opp: { abbr: opp.abbr, name: opp.name, logoDark: (teamsById[opp.id] || {}).logoDark || opp.logo, record: opp.record }, venue: ev.venue };
      break;
    }
  }
  const favTeam = teamsById[fav.id] || fav;

  const nextGames = st.next ? {
    ...st.next,
    games: st.next.games.map(x => ({
      ...x,
      away: x.away && { ...x.away, logoDark: (store.teams.list.find(t => t.abbr === x.away.abbr) || {}).logoDark || x.away.logo },
      home: x.home && { ...x.home, logoDark: (store.teams.list.find(t => t.abbr === x.home.abbr) || {}).logoDark || x.home.logo }
    }))
  } : null;

  // playoffs (bracket, favourite's series, series decided in the last 36 h) and the regular-season race
  const teamLookup = id => teamsById[String(id)] || null;
  const poActive = playoffs.active();
  const playoffData = poActive ? {
    active: true,
    season: playoffs.season(),
    bracket: playoffs.hasData() ? playoffs.bracket(teamLookup) : null,
    favSeries: playoffs.favoriteSeries(fav.id, teamLookup, tz),
    clinched: playoffs.clinched(teamLookup, now().getTime())
  } : { active: false };
  const race = (!poActive && playoffs.inRaceWindow(now(), tz))
    ? { West: playoffs.race(store.standings.groups, 'West'), East: playoffs.race(store.standings.groups, 'East') } : null;

  return {
    ...st,
    games,
    next: nextGames,
    playoffs: playoffData,
    race,
    favorite: {
      abbr: fav.abbr, name: favTeam.name, shortName: favTeam.shortName, location: favTeam.location,
      color: favTeam.color, altColor: favTeam.altColor, logo: favTeam.logo, logoDark: favTeam.logoDark,
      standing: standingRow(fav.abbr), history: historyFor(fav.abbr, favTeam.name),
      todayKey: favGame ? favGame.key : null, next: favNext
    },
    standings: store.standings.groups.map(gr => ({ name: gr.name, entries: gr.entries.map(e => ({ ...e, playingToday: games.some(g => g.home.abbr === e.abbr || g.away.abbr === e.abbr) })) })),
    goals: (c.goalAlerts && c.showLiveScores) ? store.goals : [],
    leadersPlayoffs: !!store.leaders.playoffs,
    leaders: store.leaders.boards.map(b => ({ ...b, list: b.list.map(x => ({ ...x, teamLogo: (teamsById[x.teamId] || {}).logoDark || null })) })),
    settings: { ...st.settings, theme: c.theme, screenSeconds: c.screenSeconds, screens: c.screens, indicator: c.indicator, progressBar: c.progressBar, timeFormat: c.timeFormat, slateChannels: c.slateChannels, favScoreBug: c.favScoreBug, goalAlerts: c.goalAlerts }
  };
}

module.exports = { start, getState, tvPayload, refreshAll, initClock, loadHistory, onGoal, onUpdate, applyChannelMap, applyAllChannels, channelsFor, findEspnEvent, store, _test: { refreshXmltv, refreshM3u, detectGoals } };
