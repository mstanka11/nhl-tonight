// NHL's own public score feed (api-web.nhle.com), used for live scores and goals while games are in progress.
// It usually reports goals sooner than ESPN's scoreboard. ESPN stays the source for everything else, and the
// app falls back to ESPN alone whenever this feed is slow or unavailable.
const { getJson } = require('../util/http');

const BASE = 'https://api-web.nhle.com/v1/score';

// NHL abbreviations that differ from ESPN's (applied to both sides before comparing)
const CANON = { TBL: 'TB', LAK: 'LA', NJD: 'NJ', SJS: 'SJ', UTAH: 'UTA', 'L.A': 'LA', 'N.J': 'NJ', 'S.J': 'SJ', 'T.B': 'TB' };
const espnAbbr = a => { const s = String(a || '').toUpperCase(); return CANON[s] || s; };
const text = v => (v && typeof v === 'object' ? (v.default ?? '') : (v ?? '')).toString();

// Live states: LIVE (in play), CRIT (late in a close game); PRE = warm-ups; FINAL/OFF = over; FUT = later
function normGame(g) {
  const pd = g.periodDescriptor || {};
  const period = Number(g.period || pd.number) || 0;
  const clock = g.clock || {};
  const ord = pd.periodType === 'SO' ? 'SO' : pd.periodType === 'OT' ? (period > 4 ? `${period - 3}OT` : 'OT') : ['', '1st', '2nd', '3rd'][period] || `${period}th`;
  return {
    id: String(g.id),
    state: g.gameState,
    live: g.gameState === 'LIVE' || g.gameState === 'CRIT',
    start: g.startTimeUTC ? new Date(g.startTimeUTC) : null,
    away: { name: text(g.awayTeam && g.awayTeam.name), abbr: espnAbbr(g.awayTeam && g.awayTeam.abbrev), score: g.awayTeam && g.awayTeam.score != null ? Number(g.awayTeam.score) : null },
    home: { name: text(g.homeTeam && g.homeTeam.name), abbr: espnAbbr(g.homeTeam && g.homeTeam.abbrev), score: g.homeTeam && g.homeTeam.score != null ? Number(g.homeTeam.score) : null },
    // TV networks in Canada and the US: market H = home team's, A = away team's, N = national
    broadcasts: (g.tvBroadcasts || []).map(b => ({ network: String(b.network || '').trim(), market: b.market || null, country: b.countryCode || null }))
      .filter(b => b.network),
    detail: period ? (clock.inIntermission ? `End of ${ord}` : `${ord} - ${clock.timeRemaining || ''}`.replace(/ - $/, '')) : null,
    goals: (g.goals || []).map(x => ({
      team: espnAbbr(text(x.teamAbbrev)), period: x.period || (x.periodDescriptor && x.periodDescriptor.number) || null,
      time: x.timeInPeriod || null, name: text(x.name) || [text(x.firstName), text(x.lastName)].filter(Boolean).join(' '),
      toDate: x.goalsToDate ?? null, strength: x.strength || null, away: x.awayScore ?? null, home: x.homeScore ?? null
    }))
  };
}

// date = YYYY-MM-DD in US Eastern time (the NHL's game date)
async function scores(date) {
  const j = await getJson(`${BASE}/${date}`, 8000);
  return (j.games || []).map(normGame);
}

module.exports = { scores, espnAbbr, _test: { normGame } };
