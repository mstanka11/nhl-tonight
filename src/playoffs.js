// Stanley Cup Playoffs.
//
// Every postseason game seen on ESPN's daily scoreboards is kept (on disk, data/playoffs.json), so the bracket
// survives restarts. A container started mid-playoffs walks back one day per request until it reaches the
// regular season, once, to fill in the earlier rounds. The bracket is placed with the final regular-season
// standings of that season (division ranks give the NHL bracket's fixed slots and the C1 / WC2 seed labels).
const fs = require('fs');
const path = require('path');
const cfg = require('./config');
const T = require('./util/time');
const espn = require('./sources/espn');

const DAY = 24 * 60 * 60 * 1000;
const CONFS = { West: ['Central', 'Pacific'], East: ['Atlantic', 'Metropolitan'] };
const ROUND = { 1: 'First Round', 2: 'Second Round', 3: 'Conference Final', 4: 'Stanley Cup Final' };

const fresh = season => ({
  season,               // season year: 2026 = the 2025-26 season
  events: {},           // eventId -> compact playoff game
  fetchedDays: [],      // past days whose scoreboard has been read completely
  stopDay: null,        // last regular-season day found by the walk back
  standings: null,      // final regular-season standings of this season
  standingsAt: 0
});
let P = fresh(null);
let walk = { done: false, cursor: null, requests: 0, err: null };
let boardsHavePostseason = false;

const file = () => path.join(cfg.DATA_DIR, 'playoffs.json');

function load() {
  try {
    const j = JSON.parse(fs.readFileSync(file(), 'utf8'));
    P = { ...fresh(j.season), ...j };
    console.log(`[playoffs] loaded ${Object.keys(P.events).length} postseason games of the ${P.season - 1}-${String(P.season).slice(2)} season`);
  } catch { /* first run or no playoffs yet */ }
}

let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try { fs.writeFileSync(file(), JSON.stringify(P)); }
    catch (e) { console.error('[playoffs] save failed:', e.message); }
  }, 2000);
}

function clear(reason) {
  if (!P.season) return;
  console.log(`[playoffs] ${reason}; playoff data of ${P.season} cleared`);
  P = fresh(null);
  walk = { done: false, cursor: null, requests: 0, err: null };
  try { fs.unlinkSync(file()); } catch {}
}

// ---------------------------------------------------------------- parsing
function roundOf(ev) {
  const n = ev.note || '';
  if (/stanley cup final/i.test(n)) return 4;
  if (/1st round|first round/i.test(n)) return 1;
  if (/2nd round|second round/i.test(n)) return 2;
  if (/final/i.test(n)) return 3;                       // "West Final", "Western Conference Final"
  return { RD16: 1, QTR: 2, SEMI: 3, FINAL: 4 }[ev.roundAbbr] || null;
}
function confOf(ev, round) {
  if (round === 4) return 'Final';
  const n = ev.note || '';
  return /\beast/i.test(n) ? 'East' : /\bwest/i.test(n) ? 'West' : null;
}
const gameOf = ev => { const m = String(ev.note || '').match(/game\s*(\d+)/i); return m ? Number(m[1]) : null; };
const side = t => t && { id: String(t.id), abbr: t.abbr, score: t.score, winner: !!t.winner };

function compact(ev) {
  const round = roundOf(ev);
  return {
    id: ev.id, date: new Date(ev.date).toISOString(), state: ev.state, completed: ev.completed, detail: ev.detail,
    round, conf: confOf(ev, round), game: gameOf(ev),
    home: side(ev.home), away: side(ev.away), series: ev.series || null
  };
}

// Called with every scoreboard ESPN returns. `complete` = the day is in the past, so its board won't change.
function ingest(events, dayKey, complete) {
  let changed = false;
  for (const ev of events || []) {
    if (ev.seasonType === 3 && ev.seasonYear) {
      if (P.season !== ev.seasonYear) {
        if (P.season) clear(`new postseason (${ev.seasonYear})`);
        P = fresh(ev.seasonYear);
        walk = { done: false, cursor: null, requests: 0, err: null };
        console.log(`[playoffs] postseason ${ev.seasonYear} detected`);
      }
      P.events[ev.id] = compact(ev);
      changed = true;
    } else if (P.season && ev.seasonYear && ev.seasonYear > P.season) {
      clear(`season ${ev.seasonYear} has started`);
      return;
    }
  }
  if (P.season && complete && dayKey && !P.fetchedDays.includes(dayKey)) { P.fetchedDays.push(dayKey); changed = true; }
  if (changed) save();
}

// Whether today's/tomorrow's boards contain postseason games (set by the state module after each refresh).
function setBoardsPostseason(v) { boardsHavePostseason = !!v; }

function active() {
  const m = cfg.get().playoffMode;
  if (m === 'off') return false;
  if (m === 'on') return true;
  return boardsHavePostseason || (!!P.season && Object.keys(P.events).length > 0);
}
const hasData = () => !!P.season && Object.keys(P.events).length > 0;

// ---------------------------------------------------------------- background work (one request per call)
function needsWork() {
  if (!P.season || Date.now() < (walk.retryAt || 0)) return false;
  return !walk.done || !P.standings;
}

// after a failed request, wait a minute before trying again (on top of the HTTP layer's own backoff)
const failed = (e, what) => { walk.err = e.message; walk.retryAt = Date.now() + 60 * 1000; console.error(`[playoffs] ${what} failed:`, e.message); };

async function workStep(todayKey) {
  if (!P.season) return;
  if (!P.standings) {
    try {
      P.standings = await espn.standings(P.season);
      P.standingsAt = Date.now(); save();
      console.log(`[playoffs] ${P.season} regular-season standings loaded (${P.standings.length} groups)`);
    } catch (e) { P.standings = null; failed(e, 'standings'); }
    return;
  }
  if (walk.done) return;
  // walk back from yesterday over every day not read yet, until the regular season is reached
  let k = walk.cursor || T.addDays(todayKey, -1);
  while (P.fetchedDays.includes(k) && !(P.stopDay && k <= P.stopDay)) k = T.addDays(k, -1);
  if ((P.stopDay && k <= P.stopDay) || walk.requests >= 120) {
    walk.done = true;
    console.log(`[playoffs] history complete: ${Object.keys(P.events).length} postseason games (${walk.requests} day${walk.requests === 1 ? '' : 's'} read)`);
    return;
  }
  try {
    const events = await espn.scoreboard(k);
    walk.requests++;
    ingest(events, k, true);
    if (events.some(e => e.seasonType === 2 || e.seasonType === 1)) { P.stopDay = k; save(); }
    walk.cursor = T.addDays(k, -1);
    walk.err = null;
  } catch (e) { failed(e, `history ${k}`); }
}

// ---------------------------------------------------------------- model
function standingsIndex() {
  const idx = {};
  for (const g of P.standings || []) {
    const div = (CONFS.West.concat(CONFS.East)).find(d => String(g.name).startsWith(d));
    if (!div) continue;
    const conf = CONFS.West.includes(div) ? 'West' : 'East';
    g.entries.forEach((e, i) => { idx[String(e.teamId)] = { div, conf, divRank: i + 1, pts: Number(e.pts) || 0, gp: Number(e.gp) || 0, rw: Number(e.rw) || 0, clincher: e.clincher }; });
  }
  // wild-card order: non-top-3 teams of each conference by points, fewer games played, regulation wins
  for (const conf of ['West', 'East']) {
    Object.entries(idx).filter(([, x]) => x.conf === conf && x.divRank > 3)
      .sort(([, a], [, b]) => (b.pts - a.pts) || (a.gp - b.gp) || (b.rw - a.rw))
      .forEach(([, x], i) => { x.wc = i + 1; });
  }
  return idx;
}
function seedLabel(si) {
  if (!si) return '';
  return si.divRank <= 3 ? `${si.div[0]}${si.divRank}` : (si.wc ? `WC${si.wc}` : '');
}
const seedOrder = si => (!si ? 99 : si.divRank <= 3 ? si.divRank : 3 + (si.wc || 9));

function seriesText(wins, abbr, completed) {
  const ids = Object.keys(wins || {});
  if (ids.length < 2) return '';
  const [a, b] = ids.sort((x, y) => wins[y] - wins[x]);
  const wa = wins[a], wb = wins[b];
  if (wa === wb) return wa === 0 ? 'Series starts' : `Series tied ${wa}–${wb}`;
  return `${abbr(a)} ${completed || wa >= 4 ? 'wins' : 'leads'} ${wa}–${wb}`;
}

function roundName(round, conf) {
  if (round === 3 && conf && conf !== 'Final') return `${conf === 'West' ? 'Western' : 'Eastern'} Conference Final`;
  if ((round === 1 || round === 2) && conf) return `${conf} ${ROUND[round]}`;
  return ROUND[round] || 'Playoffs';
}

// One playoff game's line for cards: "Game 5 · COL leads 3–1" (the series as ESPN reports it for that game).
function gameLabel(ev, abbrOf) {
  if (!ev || ev.seasonType !== 3) return null;
  const round = roundOf(ev), conf = confOf(ev, round), game = gameOf(ev);
  const wins = (ev.series && ev.series.wins) || {};
  const text = seriesText(wins, id => abbrOf(id), ev.series && ev.series.completed);
  return { round, conf, game, roundText: roundName(round, conf), seriesText: text,
    line: [game ? `Game ${game}` : null, text].filter(Boolean).join(' · ') };
}

function seriesList() {
  const map = {};
  for (const e of Object.values(P.events)) {
    if (!e.home || !e.away) continue;
    const ids = [e.home.id, e.away.id].sort();
    const key = ids.join('-');
    const s = map[key] || (map[key] = { key, teams: ids, round: null, conf: null, games: [], abbr: {} });
    s.games.push(e);
    s.abbr[e.home.id] = e.home.abbr; s.abbr[e.away.id] = e.away.abbr;
    if (e.round) s.round = Math.max(s.round || 0, e.round);
    if (e.conf) s.conf = e.conf;
  }
  for (const s of Object.values(map)) {
    s.games.sort((a, b) => new Date(a.date) - new Date(b.date));
    // wins: ESPN's series record on the latest game that has one; else count finished games
    const withSeries = s.games.filter(g => g.series && Object.keys(g.series.wins || {}).length);
    const latest = withSeries[withSeries.length - 1];
    const counted = Object.fromEntries(s.teams.map(id => [id, 0]));
    for (const g of s.games) if (g.completed) {
      const w = [g.home, g.away].find(t => t.winner) || ((g.home.score ?? 0) > (g.away.score ?? 0) ? g.home : g.away);
      if (w && counted[w.id] !== undefined) counted[w.id]++;
    }
    s.wins = latest ? Object.fromEntries(s.teams.map(id => [id, Math.max(latest.series.wins[id] || 0, counted[id])])) : counted;
    const max = Math.max(...Object.values(s.wins));
    s.completed = max >= 4 || !!(latest && latest.series.completed && s.games.every(g => g.completed || g.state !== 'pre'));
    s.winnerId = s.completed ? s.teams.find(id => s.wins[id] === max) : null;
    s.live = s.games.some(g => g.state === 'in');
    s.next = s.completed ? null : s.games.find(g => g.state === 'pre') || null;
    s.last = [...s.games].reverse().find(g => g.completed) || null;
    s.endedAt = s.completed && s.last ? s.last.date : null;
  }
  return Object.values(map);
}

function bracket(teamLookup) {
  const list = seriesList();
  const si = standingsIndex();
  const team = (id, s) => {
    const t = teamLookup(id) || {};
    const x = si[id];
    return { id, abbr: t.abbr || s.abbr[id], name: t.name || null, shortName: t.shortName || null, logo: t.logo || null, logoDark: t.logoDark || t.logo || null,
      color: t.color || null, seed: seedLabel(x), wins: s.wins[id] ?? 0, winner: s.winnerId === id, out: !!s.winnerId && s.winnerId !== id };
  };
  const cell = s => {
    if (!s) return null;
    const teams = s.teams.map(id => team(id, s)).sort((a, b) => seedOrder(si[a.id]) - seedOrder(si[b.id]) || (b.wins - a.wins));
    return {
      key: s.key, round: s.round, conf: s.conf, roundText: roundName(s.round, s.conf), teams,
      text: seriesText(s.wins, id => team(id, s).abbr, s.completed), completed: s.completed, live: s.live,
      winnerId: s.winnerId, next: s.next ? { date: s.next.date, game: s.next.game } : null
    };
  };
  const out = { West: { r1: [null, null, null, null], r2: [null, null], r3: null }, East: { r1: [null, null, null, null], r2: [null, null], r3: null }, final: null };
  const posOf = {};   // teamId -> r1 position in its conference
  for (const conf of ['West', 'East']) {
    const r1 = list.filter(s => s.round === 1 && s.conf === conf);
    for (const s of r1) {
      const top = s.teams.map(id => si[id]).filter(x => x && x.divRank <= 3);
      const div = top.length ? top[0].div : null;
      const sideIx = div ? CONFS[conf].indexOf(div) : -1;
      let pos = sideIx >= 0 ? sideIx * 2 + (top.some(x => x.divRank === 1) ? 0 : 1) : -1;
      if (pos < 0 || out[conf].r1[pos]) pos = out[conf].r1.findIndex(x => !x);
      if (pos < 0) continue;
      out[conf].r1[pos] = cell(s);
      for (const id of s.teams) posOf[id] = pos;
    }
    for (const s of list.filter(s => s.round === 2 && s.conf === conf)) {
      const p = s.teams.map(id => posOf[id]).find(v => v !== undefined);
      let ix = p !== undefined ? Math.floor(p / 2) : -1;
      if (ix < 0 || out[conf].r2[ix]) ix = out[conf].r2.findIndex(x => !x);
      if (ix >= 0) out[conf].r2[ix] = cell(s);
    }
    const r3 = list.find(s => s.round === 3 && s.conf === conf);
    out[conf].r3 = cell(r3);
  }
  out.final = cell(list.find(s => s.round === 4));
  const champ = out.final && out.final.completed ? out.final.teams.find(t => t.winner) : null;
  const currentRound = Math.max(0, ...list.map(s => s.round || 0));
  return { ...out, champion: champ || null, currentRound, currentRoundText: ROUND[currentRound] || 'Playoffs', count: list.length };
}

// The favourite team's latest series, game by game.
function favoriteSeries(favId, teamLookup, tz) {
  if (!favId) return null;
  const s = seriesList().filter(x => x.teams.includes(String(favId))).sort((a, b) => (b.round || 0) - (a.round || 0))[0];
  if (!s) return null;
  const oppId = s.teams.find(id => id !== String(favId));
  const t = id => { const x = teamLookup(id) || {}; return { id, abbr: x.abbr || s.abbr[id], name: x.name, shortName: x.shortName, logo: x.logo, logoDark: x.logoDark || x.logo, color: x.color, wins: s.wins[id] ?? 0 }; };
  const fav = t(String(favId)), opp = t(oppId);
  const games = s.games.map(g => {
    const home = g.home.id === String(favId);
    const fs = home ? g.home.score : g.away.score, os = home ? g.away.score : g.home.score;
    return {
      game: g.game, date: g.date, dayText: new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(new Date(g.date)),
      timeText: T.fmtTime(new Date(g.date), tz), home, state: g.state, completed: g.completed,
      favScore: fs, oppScore: os, result: g.completed ? (fs > os ? 'W' : 'L') : null,
      ot: /OT|SO/.test(g.detail || '') ? (String(g.detail).match(/\d*OT|SO/) || ['OT'])[0] : null, detail: g.detail
    };
  });
  let status;
  if (s.completed) {
    status = s.winnerId === String(favId)
      ? (s.round === 4 ? `${fav.abbr} won the Stanley Cup ${fav.wins}–${opp.wins}` : `${fav.abbr} won the series ${fav.wins}–${opp.wins}`)
      : `Eliminated by ${opp.abbr} ${opp.wins}–${fav.wins}`;
  } else status = seriesText(s.wins, id => t(id).abbr, false);
  return { round: s.round, conf: s.conf, roundText: roundName(s.round, s.conf), fav, opp, games, status, completed: s.completed,
    favWon: s.completed && s.winnerId === String(favId), live: s.live };
}

// Series decided recently (default: within 36 hours).
function clinched(teamLookup, nowMs, hours = 36) {
  return seriesList().filter(s => s.completed && s.endedAt && nowMs - new Date(s.endedAt).getTime() < hours * 3600 * 1000 && nowMs >= new Date(s.endedAt).getTime())
    .sort((a, b) => (b.round - a.round) || (new Date(b.endedAt) - new Date(a.endedAt)))
    .map(s => {
      const w = teamLookup(s.winnerId) || {}, lId = s.teams.find(id => id !== s.winnerId), l = teamLookup(lId) || {};
      const nextRound = s.round === 4 ? null : ROUND[s.round + 1];
      return {
        round: s.round, roundText: roundName(s.round, s.conf),
        winner: { id: s.winnerId, abbr: w.abbr || s.abbr[s.winnerId], name: w.name, shortName: w.shortName, logo: w.logo, logoDark: w.logoDark || w.logo, color: w.color, wins: s.wins[s.winnerId] },
        loser: { id: lId, abbr: l.abbr || s.abbr[lId], name: l.name, shortName: l.shortName, logo: l.logo, logoDark: l.logoDark || l.logo, wins: s.wins[lId] },
        headline: s.round === 4 ? 'Stanley Cup Champions' : `Advances to the ${nextRound}`,
        games: s.games.filter(g => g.completed).length
      };
    });
}

// Regular-season playoff race for one conference: division top 3s and the wild-card list with the cut line.
function race(groups, conf) {
  const divs = CONFS[conf].map(d => (groups || []).find(g => String(g.name).startsWith(d))).filter(Boolean);
  if (divs.length < 2) return null;
  const rows = divs.flatMap(g => g.entries.map((e, i) => ({ ...e, div: CONFS[conf].find(d => String(g.name).startsWith(d)), divRank: i + 1 })));
  const n = v => Number(String(v ?? '').replace('+', '')) || 0;
  const wc = rows.filter(r => r.divRank > 3).sort((a, b) => (n(b.pts) - n(a.pts)) || (n(a.gp) - n(b.gp)) || (n(b.rw) - n(a.rw)));
  const cut = wc[1];
  for (const r of wc) {
    r.ptsBack = cut && r !== wc[0] && r !== cut ? n(cut.pts) - n(r.pts) : null;
    r.gpDiff = cut ? n(r.gp) - n(cut.gp) : null;   // > 0: played more games than the team holding WC2
  }
  return {
    conf,
    divisions: divs.map(g => ({ name: String(g.name).replace(' Division', ''), top: rows.filter(r => r.div === CONFS[conf].find(d => String(g.name).startsWith(d)) && r.divRank <= 3) })),
    wildcard: wc
  };
}

function inRaceWindow(nowDate, tz) {
  // from raceStart to the end of April; a start date in the autumn (e.g. 12-01) wraps over New Year
  const md = T.dateKey(nowDate, tz).slice(5), start = cfg.get().raceStart;
  return start > '06-30' ? (md >= start || md <= '04-30') : (md >= start && md <= '04-30');
}

function status() {
  return {
    active: active(), mode: cfg.get().playoffMode, season: P.season, games: Object.keys(P.events).length,
    boardsHavePostseason, history: { done: walk.done, daysRead: walk.requests, err: walk.err }, standings: !!P.standings
  };
}

module.exports = { load, ingest, setBoardsPostseason, active, hasData, needsWork, workStep, bracket, favoriteSeries, clinched, race,
  inRaceWindow, gameLabel, roundName, status, season: () => P.season, _test: { roundOf, confOf, gameOf, seriesText, seriesList, standingsIndex, reset: () => { P = fresh(null); walk = { done: false, cursor: null, requests: 0, err: null }; } } };
