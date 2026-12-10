// Small fetch helpers. URLs starting with "/" or "file://" are read from disk (handy for testing).
const fs = require('fs');

const UA = `nhl-tonight/${require('../../package.json').version} (+https://github.com/mstanka11/nhl-tonight)`;

// Polite backoff: when a server answers 429 (too many requests) or 5xx, stop calling that host for a while
// (its Retry-After if given, else 30 s / 60 s doubling per repeat, at most 15 min). Requests to it fail fast
// until then, and the normal schedule resumes after the first successful answer.
const backoff = new Map(); // host -> { until, strikes, status }
const MAX_WAIT = 15 * 60 * 1000;

function hostOf(url) { try { return new URL(url).host; } catch { return ''; } }

function retryAfterMs(h) {
  if (!h) return 0;
  const n = Number(h);
  if (Number.isFinite(n)) return Math.max(0, n * 1000);
  const t = Date.parse(h);
  return Number.isFinite(t) ? Math.max(0, t - Date.now()) : 0;
}

async function getText(url, timeoutMs = 20000) {
  if (url.startsWith('file://') || url.startsWith('/')) {
    return fs.readFileSync(url.replace(/^file:\/\//, ''), 'utf8');
  }
  const host = hostOf(url);
  const bo = backoff.get(host);
  if (bo && Date.now() < bo.until) {
    throw new Error(`paused: ${host} asked us to slow down (HTTP ${bo.status}); retrying in ${Math.ceil((bo.until - Date.now()) / 1000)} s`);
  }
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': UA } });
  if (res.status === 429 || res.status >= 500) {
    const strikes = Math.min((bo ? bo.strikes : 0) + 1, 6);
    const base = res.status === 429 ? 60000 : 30000;
    const wait = Math.min(retryAfterMs(res.headers.get('retry-after')) || base * 2 ** (strikes - 1), MAX_WAIT);
    backoff.set(host, { until: Date.now() + wait, strikes, status: res.status });
    console.warn(`[http] ${host} answered HTTP ${res.status}; pausing requests to it for ${Math.round(wait / 1000)} s`);
    throw new Error(`HTTP ${res.status} from ${url}`);
  }
  if (bo) { backoff.delete(host); console.log(`[http] ${host} is answering again; normal schedule resumed`); }
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${url}`);
  return res.text();
}

async function getJson(url, timeoutMs = 15000) {
  const text = await getText(url, timeoutMs);
  return JSON.parse(text);
}

module.exports = { getText, getJson, _backoff: backoff };
