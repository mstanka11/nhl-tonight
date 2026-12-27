// Where to watch: which of the user's own Dispatcharr channels carry a game.
//
//  - Teamarr feeds: every Teamarr event channel of the game (main, home/away feeds, French …), labelled from the
//    channel id or name.
//  - TV networks: the NHL lists each game's broadcasters (Canada and US: TSN 3, SN, TVAS, NESN, ESPN …); those are
//    matched against the names of the user's channels (e.g. "CN | TSN 3", "US | NESN HD").
//  - Custom rules (setting watchRules), one per line: "NETWORK = 97" or "NETWORK = 97, 98" (channel numbers),
//    "NETWORK = TSN 3" (channel name text), or "NETWORK = -" to never show that network.

// network code (NHL / ESPN) -> channel-name keys it may appear as (normalised: lower case, letters and digits only)
const ALIASES = {
  // "=name": the channel's whole name (without its group prefix) must be exactly this
  SN: ['sportsneteast', 'sportsnetwest', 'sportsnetontario', 'sportsnetpacific', 'sneast', 'snwest', 'snontario', 'snpacific', '=sportsnet'],
  SNE: ['sportsneteast', 'sneast'], SNW: ['sportsnetwest', 'snwest'], SNO: ['sportsnetontario', 'snontario'], SNP: ['sportsnetpacific', 'snpacific'],
  SN1: ['sportsnetone', 'snone', 'sn1'], SN360: ['sportsnet360', 'sn360'], SNNOW: ['sportsnetnow', 'snnow'],
  TSN: ['tsn1', 'tsn2', 'tsn3', 'tsn4', 'tsn5'], TSN1: ['tsn1'], TSN2: ['tsn2'], TSN3: ['tsn3'], TSN4: ['tsn4'], TSN5: ['tsn5'],
  TVAS: ['tvasports', 'tvas'], TVAS2: ['tvasports2', 'tvas2'], RDS: ['rds'], RDS2: ['rds2'], RDSI: ['rdsinfo'],
  CBC: ['cbc', 'cbctv', 'hockeynightincanada', 'hnic'], CITY: ['citytv', 'city'], PRIME: ['primevideo'], 'PRIME VIDEO': ['primevideo'],
  ESPN: ['espn'], ESPN2: ['espn2'], 'ESPN+': ['espnplus'], ESPNU: ['espnu'], ABC: ['abc'], TNT: ['tnt', 'tntsports'], TBS: ['tbs'],
  TRUTV: ['trutv'], MAX: ['max', 'hbomax'], NHLN: ['nhlnetwork', 'nhln'], 'NHL NETWORK': ['nhlnetwork'],
  NESN: ['nesn'], MSG: ['msg', 'msgnetwork'], 'MSG-B': ['msgb', 'msg2', 'msgbuffalo'], MSGB: ['msgb', 'msg2'], MSGSN: ['msgsn', 'msgsportsnet'],
  ALT: ['altitude', 'altitudesports'], ALTITUDE: ['altitude', 'altitudesports'], NBCSCA: ['nbcsportscalifornia', 'nbcsca'],
  NBCSP: ['nbcsportsphiladelphia', 'nbcsp'], NBCSCH: ['nbcsportschicago'], CHSN: ['chicagosportsnetwork', 'chsn'],
  SCRIPPS: ['scripps', 'scrippssports'], KHN: ['kraken'], MNMT: ['monumental', 'monumentalsports', 'mnmt']
};
// tokens ignored when reading a channel name
const NOISE = new Set(['hd', 'fhd', 'uhd', 'sd', '4k', 'hevc', 'h265', 'backup', 'alt', 'raw', '1080p', '720p', 'live']);

// "CN | TSN 3", "US: ESPN" -> "TSN 3", "ESPN"
const stripPrefix = name => String(name || '').replace(/^(?:[^|]{1,12}\||[A-Za-z]{2,4}\s*:)\s*/, '');
const norm = s => String(s || '').toLowerCase().replace(/\+/g, ' plus ').replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '');
function tokens(name) {
  // drop a leading "XX |" group prefix (country / provider), keep the rest
  const s = stripPrefix(name);
  return s.toLowerCase().replace(/\+/g, ' plus ').replace(/&/g, ' and ').split(/[^a-z0-9]+/).filter(t => t && !NOISE.has(t));
}
// every run of up to 4 neighbouring tokens, joined: "TSN 3" -> tsn, 3, tsn3
function keysOf(name) {
  const t = tokens(name), out = new Set();
  for (let i = 0; i < t.length; i++) for (let n = 1; n <= 4 && i + n <= t.length; n++) out.add(t.slice(i, i + n).join(''));
  return out;
}
// display name of a channel without its group prefix: "CN | TSN 3" -> "TSN 3"
const shortName = name => stripPrefix(name).replace(/\s+(HD|FHD|UHD|SD|4K)$/i, '').trim();

function networkKeys(code) {
  const c = String(code || '').trim().toUpperCase();
  const keys = ALIASES[c] ? [...ALIASES[c]] : [];
  const n = norm(code);
  if (n.length >= 3 && !keys.includes(n)) keys.push(n);
  return keys;
}

// "TSN3 = 97, 98" lines -> { TSN3: { chnos: ['97','98'] } | { text: 'tsn3' } | { hide: true } }
function parseRules(text) {
  const out = {};
  for (const line of String(text || '').split(/\r?\n/)) {
    const m = line.match(/^\s*([^=#]+?)\s*=\s*(.+?)\s*$/);
    if (!m) continue;
    const key = m[1].trim().toUpperCase(), v = m[2].trim();
    if (v === '-') out[key] = { hide: true };
    else if (/^[\d.,\s]+$/.test(v)) out[key] = { chnos: v.split(/[,\s]+/).filter(Boolean) };
    else out[key] = { text: norm(v) };
  }
  return out;
}

// Teamarr feed label from the channel's variant ("-french") or its name
function feedLabel(variant, name) {
  const s = `${variant || ''} ${name || ''}`.toLowerCase();
  if (/\bhome\b/.test(s)) return 'Home';
  if (/\baway\b|\bvisitor/.test(s)) return 'Away';
  if (/\bfrench\b|\bfran[cç]ais\b|\bfr\b|\brds\b|\btva\b/.test(s)) return 'French';
  if (/\bspanish\b|\bespa[nñ]ol\b/.test(s)) return 'Spanish';
  if (/\b4k\b|\buhd\b/.test(s)) return '4K';
  if (/\bnational\b/.test(s)) return 'National';
  if (/\balt(ernate)?\b/.test(s)) return 'Alt';
  return null;
}

// Channel index: every channel of the user's channel list with its name keys, built once per list.
let indexCache = { list: null, index: [] };
function indexFor(list) {
  if (indexCache.list === list) return indexCache.index;
  const index = (list || []).filter(c => c && c.chno).map(c => ({ ...c, keys: keysOf(c.name || c.tvgName), n: norm(c.name), whole: norm(shortName(c.name)) }));
  indexCache = { list, index };
  return index;
}

// broadcasts: [{ network, market: 'H'|'A'|'N', country }]; exclude: Set of channel numbers never offered
function tvChannels(broadcasts, list, { rules = {}, countries = 'all', exclude = new Set(), homeAbbr = '', awayAbbr = '', max = 12 } = {}) {
  const index = indexFor(list);
  const out = [], seen = new Set(exclude);
  const byChno = new Map(index.map(c => [String(c.chno), c]));
  for (const b of broadcasts || []) {
    if (countries !== 'all' && b.country && b.country !== countries) continue;
    const code = String(b.network || '').trim();
    const rule = rules[code.toUpperCase()];
    if (rule && rule.hide) continue;
    let hits = [];
    if (rule && rule.chnos) hits = rule.chnos.map(n => byChno.get(n) || { chno: n, name: code });
    else if (rule && rule.text) hits = index.filter(c => c.n.includes(rule.text));
    else {
      // channels whose whole name is the network ("US | ESPN HD") win; only without any, a name containing it
      // ("CN | TSN 3 Toronto") counts, so "ESPN" does not also pick up "ESPN News" or "ESPN Deportes"
      const keys = networkKeys(code), plain = keys.map(k => k.replace(/^=/, ''));
      hits = index.filter(c => plain.includes(c.whole));
      if (!hits.length) hits = index.filter(c => keys.some(k => k[0] === '=' ? c.whole === k.slice(1) : c.keys.has(k)));
    }
    for (const c of hits.slice(0, 6)) {
      const chno = String(c.chno);
      if (seen.has(chno)) continue;
      seen.add(chno);
      const team = b.market === 'H' ? homeAbbr : b.market === 'A' ? awayAbbr : '';
      out.push({ chno, name: c.name, label: shortName(c.name) || code, network: code, market: b.market || null, team: team || null, kind: 'tv' });
      if (out.length >= max) return out;
    }
  }
  return out;
}

module.exports = { tvChannels, feedLabel, parseRules, shortName, _test: { keysOf, networkKeys, norm, tokens } };
