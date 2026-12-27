// XMLTV guide for the NHL Tonight channel itself (/epg.xml).
// Programme blocks mirror the channel's real modes:
//   Pregame (day start -> first puck drop) · Live Scoreboard (first puck drop -> last guide slot ends)
//   Final Scores (+ off-air delay) · Off Air (-> next day start) · No Games Today
const cfg = require('./config');
const T = require('./util/time');

const H = 3600000;
const xesc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[c]));
const xdate = d => { const z = n => String(n).padStart(2, '0'); return `${d.getUTCFullYear()}${z(d.getUTCMonth() + 1)}${z(d.getUTCDate())}${z(d.getUTCHours())}${z(d.getUTCMinutes())}00 +0000`; };

// Date for local wall-clock time (dateKey, hour) in tz
function zoned(dateKey, hour, tz) {
  const [y, m, d] = dateKey.split('-').map(Number);
  let guess = Date.UTC(y, m - 1, d, hour);
  for (let i = 0; i < 2; i++) {
    const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
      .formatToParts(new Date(guess)).map(x => [x.type, x.value]));
    const asLocal = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
    guess += Date.UTC(y, m - 1, d, hour) - asLocal;
  }
  return new Date(guess);
}

function buildEpg(state, baseUrl) {
  const c = cfg.get();
  const tz = c.timezone;
  const st = state.getState();
  const store = state.store;
  const chId = c.epgChannelId || 'nhl-tonight';
  const abbr = name => (store.teams.list.find(t => t.name === name) || {}).abbr || name;
  const chnoFor = g => {     // lowest channel number of the game
    let best = null;
    for (const ch of g.channels) {
      const m = (store.m3u.byTvgId && store.m3u.byTvgId.get(String(ch.id))) || store.m3u.byName.get(String(ch.displayName || '').toLowerCase().replace(/\s+/g, ' ').trim());
      if (m && m.chno && (best === null || (parseFloat(m.chno) || 0) < (parseFloat(best) || 0))) best = m.chno;
    }
    return best;
  };

  // games for a local date: Teamarr event channels first, ESPN schedule as fallback
  function gamesFor(key) {
    const ev = store.xmltv.games.filter(g => g.nhl && g.fromEventChannel && g.home && g.away && T.dateKey(g.start, tz) === key);
    if (ev.length) return ev.map(g => {
      let chans = [];
      try { chans = state.channelsFor(g, state.findEspnEvent(g)); } catch { /* fall back to the lowest number */ }
      const chText = chans.length ? chans.slice(0, 6).map(c => `${c.chno}${c.label && !c.extra ? ` ${c.label}` : ''}`).join(', ') : chnoFor(g);
      return { start: g.start, stop: g.stop, label: `${abbr(g.away)} @ ${abbr(g.home)}`, chno: chText, key: g.key };
    });
    const b = store.boards[key];
    if (!b) return null; // unknown day
    return b.events.map(e => ({ start: e.date, stop: new Date(e.date.getTime() + 3 * H), label: `${e.away && e.away.abbr} @ ${e.home && e.home.abbr}`, chno: null }));
  }
  const listText = games => games.slice().sort((a, b) => a.start - b.start)
    .map(g => `${g.label} ${T.fmtTime(g.start, tz)}${g.chno ? ` (CH ${g.chno})` : ''}`).join(' · ');

  const today = T.dateKey(new Date(), tz);
  const days = [-1, 0, 1, 2].map(i => T.addDays(today, i));
  const progs = [];
  const add = (start, stop, title, sub, desc, live) => { if (stop > start) progs.push({ start, stop, title, sub, desc, live }); };

  for (let i = 0; i < days.length; i++) {
    const key = days[i];
    const dayStart = zoned(key, c.dayStartHour, tz);
    const nextStart = zoned(T.addDays(key, 1), c.dayStartHour, tz);
    const dateText = T.fmtDateLong(key);
    const games = gamesFor(key);

    if (games === null) {
      add(dayStart, nextStart, `${c.channelName}`, dateText, 'Today\'s NHL slate, scores, standings and league leaders. Schedule details appear once the day\'s games are posted.');
      continue;
    }
    if (!games.length) {
      const offAt = zoned(key, c.noGamesOffAirHour, tz);
      add(dayStart, offAt, `${c.channelName}: No Games Today`, dateText, 'No NHL games today. Standings, league leaders, franchise history and the next game day.');
      add(offAt, nextStart, `${c.channelName}: Off Air`, dateText, `Back at ${T.fmtTime(nextStart, tz)}.`);
      continue;
    }
    const first = new Date(Math.min(...games.map(g => g.start)));
    let last = new Date(Math.max(...games.map(g => g.stop)));
    // today's slate: use the real finish time once everything is final
    if (key === st.slateKey && st.games.length && st.games.every(g => g.phase === 'done')) {
      last = new Date(Math.max(...st.games.map(g => new Date(g.doneAt).getTime())));
    }
    const resultsEnd = new Date(last.getTime() + c.offAirDelayMin * 60000);
    const n = games.length;
    const list = listText(games);
    add(dayStart, first, `${c.channelName}: Pregame`, dateText, `${n} game${n === 1 ? '' : 's'} today. ${list}`);
    add(first, last, `${c.channelName}: Live Scoreboard`, dateText, `Live scores, matchups, standings and league leaders. ${list}`, true);
    add(last, resultsEnd, `${c.channelName}: Final Scores`, dateText, `Final scores and recaps from today's ${n} game${n === 1 ? '' : 's'}.`);
    const tomorrow = gamesFor(T.addDays(key, 1));
    const nextTxt = tomorrow && tomorrow.length
      ? ` Next: ${T.fmtDateLong(T.addDays(key, 1))}, ${tomorrow.length} game${tomorrow.length === 1 ? '' : 's'}, first puck drop ${T.fmtTime(new Date(Math.min(...tomorrow.map(g => g.start))), tz)}.` : '';
    add(resultsEnd, nextStart, `${c.channelName}: Off Air`, dateText, `That's a wrap. Back at ${T.fmtTime(nextStart, tz)}.${nextTxt}`);
  }

  // make blocks contiguous (fix any overlap, e.g. games running past the next day start)
  progs.sort((a, b) => a.start - b.start);
  for (let i = 1; i < progs.length; i++) if (progs[i].start < progs[i - 1].stop) progs[i - 1].stop = progs[i].start;

  const icon = `${baseUrl}/logo.png`;
  let x = `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE tv SYSTEM "xmltv.dtd">\n<tv generator-info-name="nhl-tonight">\n`;
  x += `  <channel id="${xesc(chId)}">\n    <display-name>${xesc(c.channelName)}</display-name>\n    <display-name>${xesc(c.channelNumber)}</display-name>\n    <icon src="${xesc(icon)}" />\n  </channel>\n`;
  for (const p of progs.filter(p => p.stop > p.start)) {
    x += `  <programme start="${xdate(p.start)}" stop="${xdate(p.stop)}" channel="${xesc(chId)}">\n`;
    x += `    <title lang="en">${xesc(p.title)}</title>\n    <sub-title lang="en">${xesc(p.sub)}</sub-title>\n    <desc lang="en">${xesc(p.desc)}</desc>\n`;
    x += `    <category lang="en">Sports</category>\n    <category lang="en">Hockey</category>\n    <icon src="${xesc(icon)}" />\n`;
    if (p.live) x += `    <live />\n`;
    x += `  </programme>\n`;
  }
  x += `</tv>\n`;
  return x;
}

function buildM3u(baseUrl) {
  const c = cfg.get();
  const chId = c.epgChannelId || 'nhl-tonight';
  return `#EXTM3U x-tvg-url="${baseUrl}/epg.xml"\n` +
    `#EXTINF:-1 tvg-id="${chId}" tvg-chno="${c.channelNumber}" tvg-name="${c.channelName}" tvg-logo="${baseUrl}/logo.png" group-title="Hockey",${c.channelName}\n` +
    `${baseUrl}/stream.ts\n`;
}

module.exports = { buildEpg, buildM3u, zoned };
