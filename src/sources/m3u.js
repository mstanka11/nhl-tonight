// Parses Dispatcharr's M3U to get channel numbers.
// Dispatcharr puts the channel number in tvg-id / tvg-chno, so we match on channel NAME
// (e.g. "NHL | COL/NYR") against the XMLTV display-name.

function normName(s) {
  return String(s || '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function parseM3u(text) {
  const lines = String(text).split(/\r?\n/);
  const channels = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line.startsWith('#EXTINF')) continue;
    const attrs = {};
    const re = /([\w-]+)="([^"]*)"/g;
    let m;
    while ((m = re.exec(line))) attrs[m[1]] = m[2];
    const name = line.slice(line.lastIndexOf(',') + 1).trim() || attrs['tvg-name'] || '';
    channels.push({
      name,
      tvgName: attrs['tvg-name'] || name,
      chno: attrs['tvg-chno'] || attrs['tvg-id'] || null,
      tvgId: attrs['tvg-id'] || null,
      logo: attrs['tvg-logo'] || null,
      group: attrs['group-title'] || null
    });
  }
  const byName = new Map();
  for (const c of channels) {
    byName.set(normName(c.name), c);
    byName.set(normName(c.tvgName), c);
  }
  return { channels, byName };
}

module.exports = { parseM3u, normName };
