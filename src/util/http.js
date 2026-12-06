// Small fetch helpers. URLs starting with "/" or "file://" are read from disk (handy for testing).
const fs = require('fs');

const UA = 'nhl-tonight/0.2 (+home IPTV info channel)';

async function getText(url, timeoutMs = 20000) {
  if (url.startsWith('file://') || url.startsWith('/')) {
    return fs.readFileSync(url.replace(/^file:\/\//, ''), 'utf8');
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.text();
}

async function getJson(url, timeoutMs = 15000) {
  const text = await getText(url, timeoutMs);
  return JSON.parse(text);
}

module.exports = { getText, getJson };
