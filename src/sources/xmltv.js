// Parses the Teamarr XMLTV guide into a list of NHL games.
//
// What we rely on (seen in the real file):
//  - Game blocks: <live/> flag. On event channels that is enough; on team channels also title "NHL Hockey"
//    or category Hockey. Team names come from the sub-title "Away Team at Home Team" (or "Away @ Home") when
//    the Teamarr template has them; otherwise from ESPN, using the event id in the channel id.
//  - Event channels: id "teamarr-event-<ESPN event id>" (optionally "-french", home/away feeds etc.)
//  - Team channels: id "ColoradoAvalanche.nhl" (also carry the game, but no ESPN id)
//  - Postgame blocks may carry "Final: Home 6 - Away 3" in <desc>
const { XMLParser } = require('fast-xml-parser');
const { parseXmltvDate } = require('../util/time');

const ARRAY_TAGS = new Set(['channel', 'programme', 'display-name', 'title', 'sub-title', 'desc', 'category', 'icon']);

function txt(v) {
  if (v === undefined || v === null) return '';
  const first = Array.isArray(v) ? v[0] : v;
  if (first === undefined || first === null) return '';
  if (typeof first === 'object') return String(first['#text'] ?? '').trim();
  return String(first).trim();
}

// "Away at Home" / "Away @ Home" -> { away, home }; null when the text has no such pair
function parseTeams(text) {
  const m = String(text || '').match(/^(.+?)\s+(?:at|@)\s+(.+)$/i);
  return m ? { away: m[1].trim(), home: m[2].trim() } : null;
}

function parseXmltv(xmlText) {
  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '',
    textNodeName: '#text',
    isArray: name => ARRAY_TAGS.has(name)
  });
  const doc = parser.parse(xmlText);
  const tv = doc.tv || {};

  // Channels
  const channels = {};
  for (const c of tv.channel || []) {
    const id = c.id;
    const ev = String(id).match(/^teamarr-event-(\d+)(?:-(.+))?$/);
    channels[id] = {
      id,
      displayName: txt(c['display-name']),
      icon: c.icon && c.icon[0] ? c.icon[0].src : null,
      eventId: ev ? ev[1] : null,
      variant: ev ? (ev[2] || null) : null,   // e.g. "french"
      isEventChannel: !!ev
    };
  }

  const games = new Map();      // key: "Away at Home|startISO", or "event:<id>" when the guide has no team names
  const byEvent = new Map();    // ESPN event id -> game key (joins feeds / language variants of one game)
  const finals = [];            // postgame "Final:" lines

  for (const p of tv.programme || []) {
    const title = txt(p.title);
    const sub = txt(p['sub-title']);
    const desc = txt(p.desc);
    const start = parseXmltvDate(p.start);
    const stop = parseXmltvDate(p.stop);
    const ch = channels[p.channel] || { id: p.channel, displayName: p.channel };
    const cats = (p.category || []).map(c => txt([c]).toLowerCase());
    const isLiveFlag = Object.prototype.hasOwnProperty.call(p, 'live');

    if (/postgame/i.test(title)) {
      const m = desc.match(/^Final:\s*(.+?)\s+(\d+)\s*-\s*(.+?)\s+(\d+)\s*$/i);
      if (m) finals.push({ sub, channel: ch.id, teamA: m[1], scoreA: +m[2], teamB: m[3], scoreB: +m[4], text: desc });
      continue;
    }

    // Teamarr's guide holds every sport. hockey = the programme says it is hockey (category, title, sub-title or
    // channel name). Event channels: any <live/> block is a game whatever the title template says; whether it is
    // an NHL game is decided later against ESPN's NHL scoreboard (state.js), so other sports are left out.
    const hockey = cats.includes('hockey') || /\b(nhl|hockey)\b/i.test(`${title} ${sub} ${ch.displayName || ''}`) || /\.nhl$/i.test(ch.id);
    const isGame = isLiveFlag && !/^coming up/i.test(title) && (ch.isEventChannel || hockey);
    if (!isGame || !start) continue;

    const teams = parseTeams(sub) || parseTeams(title);
    let key = (ch.isEventChannel && byEvent.get(ch.eventId)) || null;
    if (!key && teams) key = `${teams.away} at ${teams.home}|${start.toISOString()}`;
    if (!key && ch.isEventChannel) key = `event:${ch.eventId}`;
    if (!key) continue;                 // team channel without team names: nothing to match it with
    if (ch.isEventChannel) byEvent.set(ch.eventId, key);

    if (!games.has(key)) {
      games.set(key, {
        key, away: teams ? teams.away : null, home: teams ? teams.home : null, start, stop,
        teamsFrom: teams ? 'guide' : null,
        hockey: false,
        nhl: false,            // set by state.js: confirmed NHL game
        eventId: null,
        fromEventChannel: false,
        channels: [],
        venueText: (desc.match(/\bat ([^.]+?)\.?$/) || [])[1] || null,
        epgDesc: desc,
        epgFinal: null
      });
    }
    const g = games.get(key);
    if (!g.away && teams) { g.away = teams.away; g.home = teams.home; g.teamsFrom = 'guide'; }
    if (hockey) g.hockey = true;
    if (stop && (!g.stop || stop > g.stop)) g.stop = stop;
    g.channels.push({ id: ch.id, displayName: ch.displayName, variant: ch.variant || null, isEventChannel: !!ch.isEventChannel });
    if (ch.isEventChannel) {
      g.fromEventChannel = true;
      if (!g.eventId || !ch.variant) g.eventId = ch.eventId;
    }
  }

  // Attach EPG finals (fallback if ESPN is unavailable)
  for (const g of games.values()) {
    const f = finals.find(f => f.sub === `${g.away} at ${g.home}` && g.channels.some(c => c.id === f.channel));
    if (f) g.epgFinal = f;
  }

  return { channels, games: [...games.values()].sort((a, b) => a.start - b.start) };
}

module.exports = { parseXmltv, parseTeams };
