// Adds a timestamp to every console line, e.g. "2026-12-09 17:57:03 [server] ...".
// Times use the configured time zone (settings → Schedule → Time zone), falling back to the TZ variable.
const methods = ['log', 'info', 'warn', 'error'];
let fmt = null, fmtTz = null;

function zone() {
  try { return require('../config').get().timezone || process.env.TZ || 'UTC'; } catch { return process.env.TZ || 'UTC'; }
}

function stamp() {
  const tz = zone();
  if (!fmt || fmtTz !== tz) {
    try {
      fmt = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' });
    } catch { fmt = new Intl.DateTimeFormat('en-CA', { timeZone: 'UTC', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }); }
    fmtTz = tz;
  }
  const p = Object.fromEntries(fmt.formatToParts(new Date()).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

if (!console.__stamped) {
  for (const m of methods) {
    const orig = console[m].bind(console);
    console[m] = (...args) => orig(stamp(), ...args);
  }
  console.__stamped = true;
}

module.exports = { stamp };
