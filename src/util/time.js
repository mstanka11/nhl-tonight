// Time helpers. All display times are converted to the configured timezone (America/Denver by default).

// XMLTV format: "20261205160000 +0000"
function parseXmltvDate(s) {
  if (!s) return null;
  const m = String(s).trim().match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})?\s*([+-]\d{4})?/);
  if (!m) return null;
  const [, Y, M, D, h, mi, sec = '00', off = '+0000'] = m;
  const utc = Date.UTC(+Y, +M - 1, +D, +h, +mi, +sec);
  const sign = off[0] === '-' ? -1 : 1;
  const offMin = sign * (parseInt(off.slice(1, 3), 10) * 60 + parseInt(off.slice(3, 5), 10));
  return new Date(utc - offMin * 60000);
}

// "YYYY-MM-DD" for a moment, in the given timezone
function dateKey(date, tz) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

function addDays(key, n) {
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + n));
  return dt.toISOString().slice(0, 10);
}

// local hour (0-23) in tz
function localHour(date, tz) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(date));
}

// "7:05 PM"
function fmtTime(date, tz) {
  if (!date) return '';
  return new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: '2-digit', hour12: true }).format(date);
}

// "Saturday, December 5"
function fmtDateLong(key) {
  const [y, m, d] = key.split('-').map(Number);
  return new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric' })
    .format(new Date(Date.UTC(y, m - 1, d, 12)));
}

// short tz label like "MST"/"MDT"
function tzAbbr(date, tz) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, timeZoneName: 'short' }).formatToParts(date);
  return (parts.find(p => p.type === 'timeZoneName') || {}).value || '';
}

module.exports = { parseXmltvDate, dateKey, addDays, localHour, fmtTime, fmtDateLong, tzAbbr };
