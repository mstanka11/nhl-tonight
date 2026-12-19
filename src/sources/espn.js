// ESPN public (unofficial) NHL API. Everything is normalised into small objects
// so the screens never depend on ESPN's raw shape directly.
const { getJson } = require('../util/http');

const SITE = 'https://site.api.espn.com/apis/site/v2/sports/hockey/nhl';
const STANDINGS = 'https://site.api.espn.com/apis/v2/sports/hockey/nhl/standings';

function normTeam(c) {
  const t = c.team || {};
  const records = c.records || [];
  const rec = type => (records.find(r => r.type === type || r.name === type) || {}).summary || null;
  return {
    id: t.id,
    abbr: t.abbreviation,
    name: t.displayName,
    shortName: t.shortDisplayName || t.name,
    location: t.location,
    logo: t.logo || (t.logos && t.logos[0] && t.logos[0].href) || null,
    color: t.color ? `#${t.color}` : null,
    altColor: t.alternateColor ? `#${t.alternateColor}` : null,
    score: c.score !== undefined && c.score !== '' ? Number(c.score) : null,
    winner: c.winner === true,
    record: rec('total') || (records[0] && records[0].summary) || null,
    homeRecord: rec('home'),
    awayRecord: rec('road') || rec('away'),
    linescores: (c.linescores || []).map(l => l.value),
    probables: (c.probables || []).map(p => ({
      name: p.athlete && p.athlete.displayName,
      headshot: p.athlete && p.athlete.headshot && p.athlete.headshot.href,
      record: p.record || null
    })),
    leaders: (c.leaders || []).map(l => ({
      category: l.displayName || l.name,
      name: l.leaders && l.leaders[0] && l.leaders[0].athlete && l.leaders[0].athlete.displayName,
      value: l.leaders && l.leaders[0] && l.leaders[0].displayValue
    }))
  };
}

function normEvent(e) {
  const comp = (e.competitions || [])[0] || {};
  const st = (comp.status || e.status || {});
  const type = st.type || {};
  const cs = comp.competitors || [];
  const home = cs.find(c => c.homeAway === 'home');
  const away = cs.find(c => c.homeAway === 'away');
  return {
    id: String(e.id),
    date: new Date(e.date),
    name: e.name,
    shortName: e.shortName,
    state: type.state || 'pre',              // pre | in | post
    completed: !!type.completed,
    detail: type.shortDetail || type.detail || '',
    period: st.period || 0,
    clock: st.displayClock || '',
    venue: comp.venue ? comp.venue.fullName : null,
    city: comp.venue && comp.venue.address ? [comp.venue.address.city, comp.venue.address.state].filter(Boolean).join(', ') : null,
    broadcasts: (comp.broadcasts || []).flatMap(b => b.names || []),
    headline: (comp.headlines && comp.headlines[0] && (comp.headlines[0].shortLinkText || comp.headlines[0].description)) || null,
    // season: type 1 = preseason, 2 = regular season, 3 = postseason; year = the season's end year (2026 = 2025-26)
    seasonType: e.season && e.season.type != null ? Number(e.season.type) : null,
    seasonYear: e.season && e.season.year != null ? Number(e.season.year) : null,
    note: (comp.notes && comp.notes[0] && comp.notes[0].headline) || null,      // e.g. "East 1st Round - Game 4"
    roundAbbr: (comp.type && comp.type.abbreviation) || null,                  // RD16 | QTR | SEMI | FINAL
    series: comp.series && comp.series.type === 'playoff' ? {
      summary: comp.series.summary || null,
      completed: !!comp.series.completed,
      total: comp.series.totalCompetitions || 7,
      wins: Object.fromEntries((comp.series.competitors || []).map(c => [String(c.id), Number(c.wins) || 0]))
    } : null,
    home: home ? normTeam(home) : null,
    away: away ? normTeam(away) : null
  };
}

async function scoreboard(dateKey) {
  const json = await getJson(`${SITE}/scoreboard?dates=${dateKey.replace(/-/g, '')}`);
  return (json.events || []).map(normEvent);
}

async function teams() {
  const json = await getJson(`${SITE}/teams`);
  const list = (((json.sports || [])[0] || {}).leagues || [])[0];
  return ((list && list.teams) || []).map(x => x.team).map(t => ({
    id: t.id,
    abbr: t.abbreviation,
    name: t.displayName,
    shortName: t.shortDisplayName,
    location: t.location,
    color: t.color ? `#${t.color}` : null,
    altColor: t.alternateColor ? `#${t.alternateColor}` : null,
    logo: pickLogo(t.logos, false),
    logoDark: pickLogo(t.logos, true)
  }));
}

function pickLogo(logos, dark) {
  if (!logos || !logos.length) return null;
  const has = (l, r) => (l.rel || []).includes(r);
  const l = dark ? (logos.find(x => has(x, 'dark') && has(x, 'full')) || logos.find(x => has(x, 'dark')))
    : (logos.find(x => has(x, 'full') && has(x, 'default')) || logos.find(x => !has(x, 'dark')));
  return (l || logos[0]).href;
}

// Walks ESPN's nested standings and returns every group that has entries
// (conference or division, depending on what ESPN returns).
async function standings(season) {
  const json = await getJson(`${STANDINGS}?level=3${season ? `&season=${season}` : ''}`);
  const groups = [];
  (function walk(node, parentName) {
    if (!node) return;
    const name = node.name || node.abbreviation || parentName;
    if (node.standings && node.standings.entries && node.standings.entries.length) {
      groups.push({
        name,
        parent: parentName || null,
        entries: node.standings.entries.map(en => {
          const stats = {};
          for (const s of en.stats || []) stats[s.name || s.type] = s.displayValue ?? s.value;
          const t = en.team || {};
          const num = v => (v === undefined || v === null || v === '' ? null : Number(String(v).replace('+', '')));
          return {
            teamId: t.id,
            abbr: t.abbreviation,
            name: t.displayName,
            shortName: t.shortDisplayName || t.name,
            logo: pickLogo(t.logos, false),
            logoDark: pickLogo(t.logos, true),
            gp: stats.gamesPlayed ?? null,
            w: stats.wins ?? null,
            l: stats.losses ?? null,
            otl: stats.otLosses ?? stats.overtimeLosses ?? null,
            pts: stats.points ?? null,
            diff: stats.pointDifferential ?? stats.pointsDiff ?? null,
            gf: stats.pointsFor ?? null,
            ga: stats.pointsAgainst ?? null,
            streak: stats.streak ?? null,
            l10: stats['Last Ten Games'] ? String(stats['Last Ten Games']).split(',')[0] : null,
            home: stats.Home ?? null,
            road: stats.Road ?? null,
            seed: stats.playoffSeed ?? null,
            // x = playoff berth, y = division, z = conference, p = Presidents' Trophy, e = eliminated
            clincher: /^[a-z*]{1,2}$/i.test(String(stats.clincher || '')) ? String(stats.clincher).toLowerCase() : null,
            rw: stats.regWins ?? null,
            row: stats.rotWins ?? null,
            _sortPts: num(stats.points) ?? 0,
            _sortGp: num(stats.gamesPlayed) ?? 0,
            _sortRw: num(stats.regWins) ?? 0,
            stats
          };
        }).sort((a, b) => (b._sortPts - a._sortPts) || (a._sortGp - b._sortGp) || (b._sortRw - a._sortRw))
      });
    }
    for (const child of node.children || []) walk(child, name);
  })(json, null);
  return groups;
}

// ---------- game summary (matchup + final details) ----------
const pick = (o, names) => { for (const n of names) if (o && o[n] !== undefined && o[n] !== null && o[n] !== '') return o[n]; return null; };

async function summary(eventId) {
  const j = await getJson(`${SITE}/summary?event=${eventId}`, 20000);
  const statMap = arr => { const m = {}; for (const s of arr || []) m[s.name || s.abbreviation] = s.displayValue ?? s.value; return m; };
  const g = j.goalies || (j.boxscore && j.boxscore.goalies) || {};
  const goalieSide = side => {
    const t = g[side] || {};
    return { teamId: t.teamId ? String(t.teamId) : null, list: (t.athletes || []).map(a => {
      const st = {}; for (const s of a.statistics || []) st[s.abbreviation || s.name] = s.displayValue;
      return { name: a.displayName, headshot: a.headshot && a.headshot.href, stats: st };
    }) };
  };
  const plays = j.scoringPlays || (j.plays || []).filter(p => p.scoringPlay);
  const comp = j.header && j.header.competitions && j.header.competitions[0];
  const ss = (j.seasonseries || [])[0];
  return {
    eventId: String(eventId),
    fetchedAt: new Date(),
    completed: !!(comp && comp.status && comp.status.type && comp.status.type.completed),
    lastFive: (j.lastFiveGames || []).map(t => ({
      teamId: t.team && String(t.team.id), abbr: t.team && t.team.abbreviation,
      games: (t.events || []).map(e => ({ result: e.gameResult, score: e.score, atVs: e.atVs, opp: e.opponent && e.opponent.abbreviation, date: e.gameDate }))
    })),
    seasonSeries: ss ? { title: ss.title, summary: ss.summary, score: ss.seriesScore, played: (ss.events || []).length, total: ss.totalCompetitions } : null,
    injuries: (j.injuries || []).map(t => ({
      teamId: t.team && String(t.team.id), abbr: t.team && t.team.abbreviation,
      list: (t.injuries || []).map(i => ({ name: i.athlete && i.athlete.displayName, pos: i.athlete && i.athlete.position && i.athlete.position.abbreviation, status: i.status, detail: i.details && i.details.type }))
    })),
    leaders: (j.leaders || []).map(t => ({
      teamId: t.team && String(t.team.id), abbr: t.team && t.team.abbreviation,
      cats: (t.leaders || []).map(c => {
        const top = (c.leaders || [])[0] || {};
        return { name: c.name, label: c.displayName, athlete: top.athlete && top.athlete.displayName, headshot: top.athlete && top.athlete.headshot && top.athlete.headshot.href, value: top.displayValue };
      })
    })),
    goalies: { home: goalieSide('homeTeam'), away: goalieSide('awayTeam') },
    scoring: plays.map(p => ({
      period: (p.period && (p.period.number ?? p.period)) || null,
      periodText: p.period && p.period.displayValue,
      clock: p.clock && (p.clock.displayValue ?? p.clock),
      text: p.text || p.shortText || '',
      teamId: p.team && p.team.id ? String(p.team.id) : null,
      teamAbbr: p.team && p.team.abbreviation,
      strength: (p.strength && (p.strength.text || p.strength.abbreviation)) || (p.type && p.type.text) || null
    })),
    teamStats: ((j.boxscore && j.boxscore.teams) || []).map(t => ({
      teamId: t.team && String(t.team.id), abbr: t.team && t.team.abbreviation, homeAway: t.homeAway, stats: statMap(t.statistics)
    })),
    topKeys: Object.keys(j)
  };
}

// ---------- league leaders ----------
const LEADER_BOARDS = [
  { key: 'points', label: 'Points', sort: 'offensive:points:desc', cat: 'offensive', stat: 'points' },
  { key: 'goals', label: 'Goals', sort: 'offensive:goals:desc', cat: 'offensive', stat: 'goals' },
  { key: 'assists', label: 'Assists', sort: 'offensive:assists:desc', cat: 'offensive', stat: 'assists' },
  { key: 'savePct', label: 'Save %', sort: 'defensive:savePct:desc', cat: 'defensive', stat: 'savePct' }
];

// playoffs = true: postseason stats (seasontype 3) of that season; no qualification minimum, since teams
// play very different numbers of playoff games.
async function leagueLeaders(limit = 5, playoffs = false, season = null) {
  const out = [];
  const extra = playoffs ? `&isqualified=false&seasontype=3${season ? `&season=${season}` : ''}` : '&isqualified=true';
  for (const b of LEADER_BOARDS) {
    // unqualified playoff save % would crown a backup with one perfect game: fetch more and keep regular starters
    const goalieFilter = playoffs && b.key === 'savePct';
    const j = await getJson(`https://site.web.api.espn.com/apis/common/v3/sports/hockey/nhl/statistics/byathlete?region=us&lang=en${extra}&page=1&limit=${goalieFilter ? 40 : limit}&sort=${b.sort}`, 20000);
    const cat = (j.categories || []).find(c => c.name === b.cat) || {};
    const idx = (cat.names || []).indexOf(b.stat);
    const gpCat = (j.categories || []).find(c => c.name === 'general') || {};
    const gpIdx = (gpCat.names || []).indexOf('games');
    out.push({
      key: b.key, label: b.label,
      list: (j.athletes || []).map(a => {
        const ac = (a.categories || []).find(c => c.name === b.cat) || {};
        const gc = (a.categories || []).find(c => c.name === 'general') || {};
        return {
          name: a.athlete && a.athlete.displayName,
          team: a.athlete && a.athlete.teamShortName,
          teamId: a.athlete && String(a.athlete.teamId),
          headshot: a.athlete && a.athlete.headshot && a.athlete.headshot.href,
          value: idx >= 0 && ac.totals ? ac.totals[idx] : null,
          gp: gpIdx >= 0 && gc.totals ? gc.totals[gpIdx] : null
        };
      })
    });
    if (goalieFilter) {
      const last = out[out.length - 1];
      const maxGp = Math.max(0, ...last.list.map(x => Number(x.gp) || 0));
      const minGp = Math.max(2, Math.ceil(maxGp * 0.4));
      last.list = last.list.filter(x => (Number(x.gp) || 0) >= minGp).slice(0, limit);
    }
  }
  return out;
}

module.exports = { scoreboard, teams, standings, summary, leagueLeaders };
