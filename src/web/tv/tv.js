/* NHL Tonight — screen rotation + renderers.
   /tv                      live rotation (this is what gets encoded to video)
   /tv?screen=X&i=N&theme=T  single static screen (used by /preview)
   /tv?mode=M               preview the rotation as if the channel were in mode M */
(() => {
  const qs = new URLSearchParams(location.search);
  const STATIC = qs.get('screen');
  const stage = document.getElementById('stage');
  const screensEl = document.getElementById('screens');
  const offairEl = document.getElementById('offair');

  let data = null, clockOffset = 0;
  let playlist = [], idx = -1, timer = null, lastMode = null, current = null, histPtr = 0, lastSig = '';

  // ---------------------------------------------------------------- helpers
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const isLight = () => stage.classList.contains('theme-broadcast');
  const lg = t => (t ? (isLight() ? (t.logo || t.logoDark) : (t.logoDark || t.logo)) : null);
  const img = (src, cls = 'logo', style = '') => src ? `<img class="${cls}" src="${esc(src)}" style="${style}" onerror="this.style.visibility='hidden'">` : `<span class="${cls}" style="${style}"></span>`;
  const tcol = t => (t && t.color) || 'var(--accent-2)';
  const tzAbbr = () => (data && data.nowText ? data.nowText.split(' ').pop() : '');
  const nick = t => {
    if (!t) return '';
    if (t.shortName) return t.shortName;
    const parts = String(t.name || '').split(' ');
    return parts.length > 1 ? parts.slice(-1)[0] : t.name;
  };
  const gameByKey = k => data.games.find(g => g.key === k);
  const loser = (g, side) => g.phase === 'done' && g.away.score != null && g.home.score != null &&
    (side === 'away' ? g.away.score < g.home.score : g.home.score < g.away.score);
  // channel chips: Teamarr feeds (filled), favourite extras (outlined), TV networks (tinted); max 0 = all;
  // withLabel adds the feed / network name ("CH 1102 · Away", "CH 97 · TSN 3"); "+N" when some are left out
  const chip = (c, withLabel) => {
    if (c.extra || c.kind === 'extra') return `<span class="ch extra">${esc(c.name)} ${esc(c.chno)}</span>`;
    const lbl = withLabel && c.label ? `<span class="fl">${esc(c.label)}${c.kind === 'tv' && c.team ? ` <i>${esc(c.team)}</i>` : ''}</span>` : '';
    return `<span class="ch ${c.kind === 'tv' ? 'tv' : ''}">CH ${esc(c.chno)}${lbl}</span>`;
  };
  const chips = (chs, max = 3, withLabel = false) => {
    const list = chs || [], n = max > 0 ? max : list.length;
    return list.slice(0, n).map(c => chip(c, withLabel)).join('') + (list.length > n ? `<span class="ch more">+${list.length - n}</span>` : '');
  };
  const standingText = st => st ? `${ordinal(st.divRank)} ${esc(String(st.division || '').replace(' Division', ''))}` : '';
  function ordinal(n) { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return n + (s[(v - 20) % 10] || s[v] || s[0]); }
  const MODE_LABEL = { pregame: 'Pregame', live: 'Live', mixed: 'Tonight', results: 'Finals', nogames: 'No Games', offair: 'Off Air' };

  // ---------------------------------------------------------------- data
  async function load() {
    const res = await fetch('/api/tv', { cache: 'no-store' });
    const d = await res.json();
    if (qs.get('mode')) d.mode = qs.get('mode');
    data = d;
    clockOffset = new Date(d.generatedAt).getTime() - Date.now();
    applyTheme();
    updateHeader();
    updateFavBug();
    queueTicker();
    queueGoals();
  }

  function applyTheme() {
    const theme = qs.get('theme') || data.settings.theme || 'dark-ice';
    stage.className = 'theme-' + theme;
    const f = data.favorite || {};
    if (f.color) stage.style.setProperty('--fav1', f.color);
    if (f.altColor) stage.style.setProperty('--fav2', f.altColor);
  }

  function updateFavBug() {
    const bug = document.getElementById('favbug');
    const g = data.settings.favScoreBug !== false && data.games.find(x => x.favorite && x.phase === 'live' && !x.scoresHidden);
    const brand = document.querySelector('.brand-text');
    if (!g) { bug.classList.add('hidden'); brand.classList.remove('hidden'); return; }
    const html = `${img(lg(g.away), '')}<span>${esc(g.away.abbr)}</span><span class="sc">${g.away.score ?? 0}</span><span class="dash">–</span>
      <span class="sc">${g.home.score ?? 0}</span><span>${esc(g.home.abbr)}</span>${img(lg(g.home), '')}
      <span class="per">${esc(g.statusText === 'Puck drop soon' ? 'Soon' : (g.statusText || '').split(' - ')[0])}<span>${esc((g.statusText || '').split(' - ')[1] || 'LIVE')}</span></span>`;
    if (bug.dataset.sig !== html) { bug.innerHTML = html; bug.dataset.sig = html; }
    bug.classList.remove('hidden'); brand.classList.add('hidden');
  }

  // ---------------------------------------------------------------- goal alerts
  const seenGoals = new Set(); let goalQueue = [], goalBusy = false, firstLoad = true;
  function queueGoals() {
    for (const gl of data.goals || []) {
      if (seenGoals.has(gl.id)) continue;
      seenGoals.add(gl.id);
      const age = (Date.now() + clockOffset) - new Date(gl.at).getTime();
      if (!firstLoad && age < 120000 && !STATIC) goalQueue.push(gl);
    }
    firstLoad = false;
    if (!goalBusy) showNextGoal();
  }
  function showNextGoal() {
    const gl = goalQueue.shift();
    const el = document.getElementById('goal');
    if (!gl) { goalBusy = false; return; }
    goalBusy = true;
    const t = gl.team;
    const teamFull = [...data.games.flatMap(g => [g.away, g.home])].find(x => x.abbr === t.abbr) || t;
    const c1 = t.color || teamFull.color || '#c8102e', c2 = t.altColor || teamFull.altColor || '#111';
    el.style.setProperty('--gc1', c1); el.style.setProperty('--gc2', c2);
    el.className = gl.favGoal ? 'big' : '';
    el.innerHTML = `<div class="band"></div><div class="inner">${img(lg(teamFull), 'logo')}
      <div><div class="word">GOAL!</div>
        <div class="line">${esc(gl.away.abbr)} ${gl.away.score} – ${gl.home.score} ${esc(gl.home.abbr)}<small>${esc(gl.detail || '')}</small></div>
        ${gl.scorer ? `<div class="who">${esc(gl.scorer)}</div>` : ''}</div></div>`;
    const ms = gl.favGoal ? 8000 : 5500;
    setTimeout(() => { el.classList.add('leave'); }, ms - 450);
    setTimeout(() => { el.className = 'hidden'; el.innerHTML = ''; showNextGoal(); }, ms);
    const bug = document.getElementById('favbug');
    if (gl.favGame) { bug.classList.remove('flash'); void bug.offsetWidth; bug.classList.add('flash'); }
  }

  function updateHeader() {
    document.getElementById('brandName').textContent = (data.settings.channelName || 'NHL Tonight').toUpperCase();
    const b = document.getElementById('modeBadge');
    b.textContent = MODE_LABEL[data.mode] || data.mode;
    b.className = 'mode-badge' + (data.mode === 'live' ? ' live' : '');
  }

  // "Puck drop in 2:14:37" — data-cd = ISO time; data-coarse = update per minute only (off-air)
  function cdText(iso, coarse) {
    const ms = new Date(iso).getTime() - (Date.now() + clockOffset);
    if (ms <= 0) return 'Puck drop soon';
    const t = Math.floor(ms / 1000), d = Math.floor(t / 86400), h = Math.floor(t % 86400 / 3600), m = Math.floor(t % 3600 / 60), sec = t % 60;
    const z = n => String(n).padStart(2, '0');
    if (coarse) return d ? `${d}d ${h}h ${z(m)}m` : `${h}h ${z(m)}m`;
    return d ? `${d}d ${z(h)}:${z(m)}:${z(sec)}` : `${h}:${z(m)}:${z(sec)}`;
  }
  const countdown = (iso, label, coarse) => iso ? `<div class="cd" data-cd="${esc(new Date(iso).toISOString())}" ${coarse ? 'data-coarse="1"' : ''}>${esc(cdText(iso, coarse))}</div><div class="cd-label">${esc(label)}</div>` : '';
  function tickCountdowns() {
    for (const el of document.querySelectorAll('[data-cd]')) {
      const t = cdText(el.dataset.cd, !!el.dataset.coarse);
      if (el.textContent !== t) el.textContent = t;
    }
  }

  function tickClock() {
    if (!data) return;
    tickCountdowns();
    const now = new Date(Date.now() + clockOffset);
    const tz = data.timezone;
    const h24 = data.settings && data.settings.timeFormat === '24h';
    document.getElementById('clock').textContent = new Intl.DateTimeFormat('en-US', h24 ? { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } : { timeZone: tz, hour: 'numeric', minute: '2-digit' }).format(now);
    document.getElementById('dateText').textContent = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', month: 'short', day: 'numeric' }).format(now) + ' · ' + tzAbbr();
  }

  // ---------------------------------------------------------------- tiles (slate / finals)
  function midFor(g) {
    if (g.isFinal) return `<div class="t">${esc((g.statusText || 'Final').toUpperCase())}</div><div class="s">${esc(g.startText)}</div>`;
    if (g.phase === 'upcoming') return `<div class="t">${esc(g.startText)}</div><div class="s">${esc(tzAbbr())}</div>`;
    if (g.phase === 'live') {
      const st = g.statusText === 'Puck drop soon' ? 'Puck drop soon' : g.statusText;
      return `<div class="t">${g.scoresHidden ? 'LIVE' : esc(st)}</div><div class="s live"><span class="livedot"></span>${g.scoresHidden ? 'Scores hidden' : 'Live'}</div>`;
    }
    return `<div class="t">${esc((g.statusText || 'Final').toUpperCase())}</div><div class="s">${esc(g.startText)}</div>`;
  }
  function tileTeam(g, side) {
    const t = g[side];
    const showScore = g.phase !== 'upcoming' && t.score != null;
    return `<div class="tt ${side} ${loser(g, side) ? 'lose' : ''}">
      ${img(lg(t))}
      <div><div class="ab">${esc(t.abbr || nick(t))}</div><div class="rc">${esc(t.record || '')}</div></div>
      ${showScore ? `<div class="sc">${t.score}</div>` : ''}
    </div>`;
  }
  function tile(g, i) {
    return `<div class="tile a ${g.favorite ? 'fav' : ''} ${g.phase}" style="--i:${i};--tc-away:${tcol(g.away)};--tc-home:${tcol(g.home)}">
      ${tileTeam(g, 'away')}
      <div class="mid">${midFor(g)}${g.playoff && g.playoff.line ? `<div class="po-line">${esc(g.playoff.line)}</div>` : ''}<div class="chs ${(g.channels || []).length > 1 ? 'multi' : ''}">${chips(g.channels, data.settings.slateChannels ?? 2)}</div></div>
      ${tileTeam(g, 'home')}
    </div>`;
  }
  function gridOf(games) {
    const n = games.length;
    const cols = n <= 4 ? 2 : n <= 8 ? 2 : n <= 12 ? 3 : 4;
    const rows = Math.max(1, Math.ceil(n / cols));
    return `<div class="grid ${cols === 4 ? 'compact' : ''}" style="grid-template-columns:repeat(${cols},1fr);grid-template-rows:repeat(${rows},minmax(0,${Math.min(150, Math.floor(540 / rows))}px))">
      ${games.map((g, i) => tile(g, i)).join('')}</div>`;
  }

  // ---------------------------------------------------------------- screens
  const S = {};

  S.slate = () => {
    if (!data.games.length) return null;
    const c = data.counts;
    const sub = c.live ? `${c.live} live` : c.done ? `${c.done} final` : `${c.total} games`;
    return { title: `${data.slateKey === data.today ? "Tonight's Games" : 'Games'} · ${sub}`, html: gridOf(data.games) };
  };

  S.finals = () => {
    const done = data.games.filter(g => g.phase === 'done');
    if (!done.length) return null;
    return { title: `Final Scores · ${done.length} of ${data.games.length}`, html: gridOf(done) };
  };

  function sideCard(t, role, g) {
    const st = t.standing;
    const pts = t.leaders.find(c => c.name === 'points') || t.leaders[0];
    const goalie = t.goalies[0];
    const gstat = goalie ? ['GAA', 'SV%', 'W'].filter(k => goalie.stats[k]).map(k => `${k} ${goalie.stats[k]}`).join(' · ') : '';
    const form = t.lastFive.length
      ? `<div class="l5x">${t.lastFive.slice(0, 5).map(x => `<div><span class="pill ${esc(x.result)}">${esc(x.result)}</span><div class="o">${esc(x.atVs === '@' ? '@' : 'vs')} ${esc(x.opp || '')}</div><div class="sc">${esc(x.score || '')}</div></div>`).join('')}</div>`
      : (st && st.l10 ? `<div class="muted" style="margin-top:4px">Last 10: ${esc(st.l10)}</div>` : '<div class="muted">—</div>');
    return `<div class="side a" style="--i:1;--tc:${tcol(t)}">
      ${img(lg(t), 'logo wm')}
      <div class="side-head">
        ${img(lg(t))}
        <div><div class="loc">${esc(role === 'home' ? 'Home' : 'Away')}</div>
          <div class="nm">${esc(nick(t))}</div>
          <div class="rec">${esc(t.record || '')}<span>${standingText(st)}</span></div></div>
      </div>
      <div class="sec"><div class="label">Last ${t.lastFive.length || 10}</div>${form}</div>
      ${pts && pts.athlete ? `<div class="sec"><div class="label">${esc(pts.label || 'Leader')}</div>
        <div class="lead-row">${img(pts.headshot, '')}<div><div class="ln">${esc(pts.athlete)}</div><div class="lv">${esc(pts.value)} ${esc((pts.label || '').toLowerCase())}</div></div></div></div>` : ''}
      ${goalie ? `<div class="sec"><div class="label">Goaltender</div>
        <div class="lead-row">${img(goalie.headshot, '')}<div><div class="ln">${esc(goalie.name)}</div><div class="lv">${esc(gstat)}</div></div></div></div>` : ''}
      ${t.injuries.length ? `<div class="sec"><div class="label">Injuries</div><div class="inj">${t.injuries.slice(0, 3).map(i => `${esc(i.name)}${i.pos ? ' (' + esc(i.pos) + ')' : ''} — ${esc(i.status)}`).join('<br>')}</div></div>` : ''}
      ${t.history ? `<div class="foot">${t.history.cups ? `<span class="trophy"></span><b>${t.history.cups}</b> Stanley Cup${t.history.cups > 1 ? 's' : ''} · last ${esc(t.history.lastCup)}` : 'Chasing a first Stanley Cup'} · since ${esc(t.history.founded)}</div>` : ''}
    </div>`;
  }

  function cmpRows(g) {
    const a = g.away.standing || {}, h = g.home.standing || {};
    const n = v => (v == null || v === '' ? null : Number(String(v).replace('+', '')));
    const row = (k, av, hv, better) => {
      let ac = '', hc = '';
      if (better && n(av) != null && n(hv) != null && n(av) !== n(hv)) {
        const aWins = better === 'high' ? n(av) > n(hv) : n(av) < n(hv);
        if (aWins) ac = 'better'; else hc = 'better';
      }
      return `<div class="cmp-row"><span class="${ac}">${esc(av ?? '—')}</span><span class="k">${k}</span><span class="r ${hc}">${esc(hv ?? '—')}</span></div>`;
    };
    return [
      row('Points', a.pts, h.pts, 'high'),
      row('Last 10', a.l10, h.l10),
      row('Streak', a.streak, h.streak),
      row('Goals for', a.gf, h.gf, 'high'),
      row('Goals agst', a.ga, h.ga, 'low'),
      row('Road / Home', a.road, h.home)
    ].join('');
  }

  function centerBlock(g) {
    let top;
    if (g.phase === 'upcoming') top = g.favorite
      ? `<div class="t">${esc(g.startText)}</div><div class="s">${esc(tzAbbr())}</div><div style="margin-top:8px">${countdown(g.start, 'until puck drop')}</div>`
      : `<div class="t">${esc(g.startText)}</div><div class="s">${esc(tzAbbr())} · Puck drop</div>`;
    else if (g.phase === 'live' && !g.isFinal) top = g.scoresHidden
      ? `<div class="t">LIVE</div><div class="s"><span class="livedot"></span>Scores hidden</div>`
      : `<div class="big-score">${g.away.score ?? 0}–${g.home.score ?? 0}</div><div class="s" style="color:var(--live)"><span class="livedot"></span>${esc(g.statusText)}</div>`;
    else top = `<div class="big-score">${g.away.score ?? ''}–${g.home.score ?? ''}</div><div class="s">${esc(g.statusText)}</div>`;
    return `<div class="center">
      <div class="panel vs a" style="--i:2">${top}</div>
      <div class="panel cmp a" style="--i:3">${cmpRows(g)}</div>
      ${g.playoff ? `<div class="panel series po a" style="--i:4"><div class="label">${esc(g.playoff.roundText)}${g.playoff.game ? ' · Game ' + esc(g.playoff.game) : ''}</div><b>${esc(g.playoff.seriesText || '—')}</b></div>`
        : `<div class="panel series a" style="--i:4"><div class="label">${esc((g.seasonSeries && g.seasonSeries.title) || 'Season series')}</div><b>${esc((g.seasonSeries && g.seasonSeries.summary) || '—')}</b></div>`}
      <div class="panel series a" style="--i:5"><div class="label">${esc(g.venue || 'Watch')}</div><div style="margin-top:6px;display:flex;gap:4px;justify-content:center;flex-wrap:wrap">${chips(g.channels, 6, true) || '<span class="muted">—</span>'}</div></div>
    </div>`;
  }

  function matchupHtml(g) {
    return `<div class="mu">${sideCard(g.away, 'away', g)}${centerBlock(g)}${sideCard(g.home, 'home', g)}</div>`;
  }

  S.matchup = item => {
    const g = item.key ? gameByKey(item.key) : data.games[item.i || 0];
    if (!g) return null;
    const lbl = g.phase === 'live' ? 'Live' : 'Matchup';
    return { title: `${lbl} · ${g.away.abbr || nick(g.away)} @ ${g.home.abbr || nick(g.home)}`, html: matchupHtml(g) };
  };

  function linescore(g) {
    const n = Math.max(g.away.linescores.length, g.home.linescores.length);
    if (!n) return '';
    const hd = i => (i < 3 ? i + 1 : i === 3 ? 'OT' : 'SO');
    const cells = t => Array.from({ length: n }, (_, i) => `<td>${t.linescores[i] ?? '-'}</td>`).join('');
    return `<table class="lines"><tr><th></th>${Array.from({ length: n }, (_, i) => `<th>${hd(i)}</th>`).join('')}<th>T</th></tr>
      <tr><td class="tm">${esc(g.away.abbr)}</td>${cells(g.away)}<td>${g.away.score ?? ''}</td></tr>
      <tr><td class="tm">${esc(g.home.abbr)}</td>${cells(g.home)}<td>${g.home.score ?? ''}</td></tr></table>`;
  }

  function finalHtml(g) {
    const fsTeam = side => {
      const t = g[side];
      return `<div class="fs-team ${side} ${loser(g, side) ? 'lose' : ''}">${img(lg(t))}
        <div><div class="nm">${esc(nick(t))}</div><div class="rc">${esc(t.record || '')}</div></div>
        <div class="big-score">${t.score ?? ''}</div></div>`;
    };
    const goals = g.scoring.slice(0, 9).map(p => `<div class="goal">
        <span class="gt">${esc(p.period ? (p.period <= 3 ? 'P' + p.period : p.period === 4 ? 'OT' : 'SO') : '')} ${esc(p.clock || '')}</span>
        ${img(p.teamLogo, '')}<span>${esc(p.text)}${p.strength && !/even/i.test(p.strength) ? ` <span class="muted">(${esc(p.strength)})</span>` : ''}</span></div>`).join('');
    const gk = side => g[side].goalies.slice(0, 2).map(x => {
      const s = x.stats; const keys = ['SV', 'SA', 'GA', 'SV%', 'GAA'].filter(k => s[k] != null);
      return `<div class="gk"><span>${img(lg(g[side]), '', 'width:18px;height:18px;vertical-align:-4px;margin-right:6px')}${esc(x.name)}</span><span class="muted">${keys.slice(0, 3).map(k => `${k} ${esc(s[k])}`).join(' · ')}</span></div>`;
    }).join('');
    const shots = g.away.shots != null && g.home.shots != null
      ? `<div class="gk"><span>Shots on goal</span><span><b>${esc(g.away.abbr)} ${esc(g.away.shots)}</b> · <b>${esc(g.home.abbr)} ${esc(g.home.shots)}</b></span></div>` : '';
    return `<div class="fin">
      <div class="panel fin-score a" style="--i:1">${fsTeam('away')}<div class="fs-mid"><div class="final">${esc((g.statusText || 'Final').toUpperCase())}</div>${linescore(g)}</div>${fsTeam('home')}</div>
      <div class="panel scoring a" style="--i:2"><div class="label">Scoring summary</div>${goals || '<div class="muted" style="margin-top:10px">Scoring summary not available yet.</div>'}</div>
      <div class="panel scoring a" style="--i:3"><div class="label">Game notes</div>${shots}${gk('away')}${gk('home')}
        ${g.playoff ? `<div class="gk"><span>${esc(g.playoff.roundText)}${g.playoff.game ? ' · Game ' + esc(g.playoff.game) : ''}</span><span><b>${esc(g.playoff.seriesText || '')}</b></span></div>`
          : g.seasonSeries ? `<div class="gk"><span>${esc(g.seasonSeries.title || 'Season series')}</span><span class="muted">${esc(g.seasonSeries.summary || '')}</span></div>` : ''}
        <div class="gk"><span>${esc(g.venue || '')}</span><span class="muted">${esc(g.startText)} ${esc(tzAbbr())}</span></div></div>
    </div>`;
  }

  S.final = item => {
    const g = item.key ? gameByKey(item.key) : (data.games.filter(x => x.phase === 'done')[item.i || 0] || data.games[item.i || 0]);
    if (!g) return null;
    return { title: `Final · ${g.away.abbr || nick(g.away)} @ ${g.home.abbr || nick(g.home)}`, html: finalHtml(g) };
  };

  S.spotlight = () => {
    const f = data.favorite;
    const g = data.games.find(x => x.favorite);
    const who = f.shortName || nick(f) || f.abbr;
    if (g) {
      if (g.phase === 'done') return { title: `${who} Spotlight · Final`, html: finalHtml(g) };
      return { title: `${who} Spotlight`, html: matchupHtml(g) };
    }
    // no favourite game today
    const st = f.standing || {}, h = f.history || {};
    const nx = f.next;
    return {
      title: `${who} Spotlight`,
      html: `<div class="hist" style="--tc:${f.color || 'var(--accent-2)'}">
        <div class="panel hist-id a" style="--i:1">${img(lg(f))}<div class="nm">${esc(f.name || f.abbr)}</div>
          <div class="since">${esc(standingText(st))}</div></div>
        <div class="hist-body">
          <div class="facts">
            <div class="panel fact a" style="--i:2"><div class="label">Record</div><div class="v">${esc(st.w ?? '—')}-${esc(st.l ?? '—')}-${esc(st.otl ?? '—')}</div></div>
            <div class="panel fact a" style="--i:3"><div class="label">Points</div><div class="v">${esc(st.pts ?? '—')}</div></div>
            <div class="panel fact a" style="--i:4"><div class="label">Streak · Last 10</div><div class="v sm">${esc(st.streak ?? '—')} · ${esc(st.l10 ?? '—')}</div></div>
          </div>
          <div class="panel story a" style="--i:5"><div class="label">Next game</div>
            ${nx ? `<div style="display:flex;align-items:center;gap:16px;margin-top:10px">${img(lg(nx.opp), 'logo', 'width:70px;height:70px')}
              <div><div style="font:700 28px var(--head)">${nx.home ? 'vs' : '@'} ${esc(nx.opp.name)}</div>
              <div class="muted">${esc(nx.dayText)} · ${esc(nx.timeText)} ${esc(tzAbbr())}${nx.venue ? ' · ' + esc(nx.venue) : ''}</div></div>
              <div style="margin-left:auto;text-align:right">${countdown(nx.start, 'until puck drop')}</div></div>`
              : '<div class="muted" style="margin-top:8px">Not scheduled in the next 7 days.</div>'}</div>
          <div class="panel story a" style="--i:6"><div class="label">Goals for / against</div>
            <div style="font:700 30px var(--head);margin-top:6px">${esc(st.gf ?? '—')} <span class="muted" style="font-size:18px">GF</span> · ${esc(st.ga ?? '—')} <span class="muted" style="font-size:18px">GA</span> · <span style="color:var(--accent)">${esc(st.diff ?? '')}</span></div>
            ${h.story ? `<div class="muted" style="margin-top:10px;font-size:15px">${esc(h.story)}</div>` : ''}</div>
        </div></div>`
    };
  };

  const CONF = { West: ['Central', 'Pacific'], East: ['Atlantic', 'Metropolitan'] };
  S.standings = item => {
    const conf = item.conf || 'West';
    const groups = CONF[conf].map(n => data.standings.find(g => g.name.startsWith(n))).filter(Boolean);
    if (!groups.length) return null;
    const favAbbr = data.favorite.abbr;
    const table = (gr, gi) => `<div class="panel st-table a" style="--i:${gi + 1}"><h3>${esc(gr.name.replace(' Division', ''))}</h3>
      <table class="st"><tr><th></th><th>Team</th><th>GP</th><th>W</th><th>L</th><th>OTL</th><th>PTS</th><th>DIFF</th><th>L10</th><th>STRK</th></tr>
      ${gr.entries.map((e, i) => `<tr class="${e.abbr === favAbbr ? 'fav' : ''} ${i === 3 ? 'cut' : ''}">
        <td class="rk">${i + 1}</td>
        <td class="tm"><div>${img(isLight() ? e.logo : (e.logoDark || e.logo))}${esc(e.shortName || e.abbr)}${clinchBadge(e.clincher)} ${e.playingToday ? '<span class="today-dot" title="plays today"></span>' : ''}</div></td>
        <td>${esc(e.gp ?? '')}</td><td>${esc(e.w ?? '')}</td><td>${esc(e.l ?? '')}</td><td>${esc(e.otl ?? '')}</td>
        <td class="pts">${esc(e.pts ?? '')}</td><td>${esc(e.diff ?? '')}</td><td>${esc(e.l10 ?? '')}</td><td>${esc(e.streak ?? '')}</td></tr>`).join('')}
      </table></div>`;
    return { title: `${conf === 'West' ? 'Western' : 'Eastern'} Conference Standings`, html: `<div class="stand">${groups.map(table).join('')}</div>` };
  };

  function goalieOf(t) {
    const g = (t.goalies || [])[0];
    if (g) return { name: g.name, headshot: g.headshot, stats: g.stats || {} };
    const p = (t.probables || [])[0];
    if (p) return { name: p.name, headshot: p.headshot, stats: {}, record: p.record };
    return null;
  }
  const num = v => (v == null ? '—' : String(v).replace(/\.0$/, ''));
  function gkCard(t, side) {
    const g = goalieOf(t);
    const tmOnly = `<span class="tm">${img(lg(t), '')}${esc(t.abbr || nick(t))}</span>`;
    if (!g) return `<div class="gk-card ${side}" style="--tc:${tcol(t)}">${img(lg(t), 'hs fallback')}<div><div class="nm tbd">Starter TBD</div>${tmOnly}</div></div>`;
    const st = g.stats;
    const sl = [['GAA', st.GAA], ['SV%', st['SV%']], ['W', st.W]].filter(x => x[1] != null);
    if (side === 'home') sl.reverse();   // the home card is mirrored (row-reverse), keep reading order GAA · SV% · W
    const stats = sl.map(([k, v]) => `<span><b>${k}</b> ${esc(num(v))}</span>`).join('');
    return `<div class="gk-card ${side}" style="--tc:${tcol(t)}">${g.headshot ? img(g.headshot, 'hs') : img(lg(t), 'hs fallback')}
      <div style="min-width:0"><div class="nm">${esc(g.name)}</div>
        <div class="st">${img(lg(t), '', 'width:20px;height:20px')}<span class="ab">${esc(t.abbr || nick(t))}</span>${stats || (g.record ? `<span>${esc(g.record)}</span>` : '')}</div></div></div>`;
  }
  const GOALIE_PAGE = 6;
  function goalieGames() { return data.games.filter(g => g.phase !== 'done' && !g.isFinal).sort((a, b) => new Date(a.start) - new Date(b.start)); }
  S.goalies = item => {
    const all = goalieGames();
    if (!all.length) return null;
    const pages = Math.ceil(all.length / GOALIE_PAGE);
    const page = Math.min(item.page || 0, pages - 1);
    const list = all.slice(page * GOALIE_PAGE, page * GOALIE_PAGE + GOALIE_PAGE);
    return {
      title: `Tonight's Goalies${pages > 1 ? ` · ${page + 1} of ${pages}` : ''}`,
      html: `<div class="gl" style="grid-template-rows:repeat(${Math.max(list.length, 3)},minmax(0,1fr))">${list.map((g, i) => `<div class="panel gl-row a" style="--i:${i + 1}">
        ${gkCard(g.away, 'away')}
        <div class="gl-mid"><div class="t">${g.phase === 'live' ? (g.scoresHidden ? 'LIVE' : `${g.away.score ?? 0}–${g.home.score ?? 0}`) : esc(g.startText)}</div>
          <div class="s">${g.phase === 'live' ? '<span class="livedot"></span>' + esc(g.scoresHidden ? 'in progress' : g.statusText) : esc(tzAbbr())}</div>
          <div style="margin-top:5px;display:flex;gap:4px;justify-content:center">${chips(g.channels, 1)}</div></div>
        ${gkCard(g.home, 'home')}</div>`).join('')}</div>`
    };
  };

  S.leaders = () => {
    if (!data.leaders || !data.leaders.length) return null;
    const board = (b, bi) => {
      const [top, ...rest] = b.list;
      if (!top) return '';
      return `<div class="panel lb a" style="--i:${bi + 1}"><h3>${esc(b.label)}</h3>
        <div class="lb-top">${top.headshot ? img(top.headshot, 'hs') : img(top.teamLogo, 'hs fallback')}<div class="n">${esc(top.name)}</div>
          <div class="team-chip">${img(top.teamLogo, '')}${esc(top.team)}</div><div class="v">${esc(top.value)}</div></div>
        <div class="lb-list">${rest.map((x, i) => `<div class="lb-row"><span class="muted">${i + 2}</span>${img(x.teamLogo, '')}<span>${esc(x.name)}</span><span class="v">${esc(x.value)}</span></div>`).join('')}</div>
      </div>`;
    };
    return { title: data.leadersPlayoffs ? 'Playoff Leaders' : 'League Leaders', html: `<div class="leaders">${data.leaders.map(board).join('')}</div>` };
  };

  function historyTeams() {
    const seen = new Set(), list = [];
    for (const g of data.games) for (const t of [g.away, g.home]) if (t.history && !seen.has(t.abbr)) { seen.add(t.abbr); list.push(t); }
    if (!list.length && data.favorite.history) list.push({ ...data.favorite, record: null });
    return list;
  }
  S.history = item => {
    const list = historyTeams();
    if (!list.length) return null;
    const t = item.abbr ? (list.find(x => x.abbr === item.abbr) || list[0]) : list[(item.i ?? histPtr++) % list.length];
    const h = t.history, st = t.standing || {};
    const years = h.cupYears || [];
    return {
      title: `Franchise History · ${t.name || h.name}`,
      html: `<div class="hist" style="--tc:${tcol(t)}">
        <div class="panel hist-id a" style="--i:1">${img(lg(t))}<div class="nm">${esc(h.name)}</div><div class="since">Since ${esc(h.founded)}</div></div>
        <div class="hist-body">
          <div class="facts">
            <div class="panel fact a" style="--i:2"><div class="label">Founded</div><div class="v">${esc(h.founded)}</div></div>
            <div class="panel fact a" style="--i:3"><div class="label">Stanley Cups</div><div class="v">${years.length ? '<span class="trophy"></span>' : ''}${esc(h.cups)}</div></div>
            <div class="panel fact a" style="--i:4"><div class="label">Home arena</div><div class="v sm">${esc(h.arena || '—')}</div></div>
          </div>
          <div class="panel story a" style="--i:5">${esc(h.story || '')}</div>
          ${st.pts != null ? `<div class="panel season a" style="--i:6">
            <div><div class="label">This season</div><div class="v">${esc(st.w)}-${esc(st.l)}-${esc(st.otl)}</div></div>
            <div><div class="label">Points</div><div class="v">${esc(st.pts)}</div></div>
            <div><div class="label">Division</div><div class="v">${standingText(st)}</div></div>
            <div><div class="label">Streak</div><div class="v">${esc(st.streak || '—')}</div></div></div>` : '<div></div>'}
          <div class="panel cups ${years.length > 12 ? 'many' : ''} a" style="--i:7"><div class="label">${years.length ? `Championship years · last won ${esc(h.lastCup)}` : 'Championship years'}</div>
            <div class="cup-years">${years.length ? years.map((y, i) => `<span class="${i === years.length - 1 ? 'recent' : ''}"><i class="trophy"></i>${esc(y)}</span>`).join('') : '<span>Still chasing the first Cup</span>'}</div></div>
        </div></div>`
    };
  };

  S.nogames = () => {
    const nx = data.next, f = data.favorite;
    const champ = !nx && PO() && PO().bracket && PO().bracket.champion;
    const rows = nx ? nx.games.slice(0, 8).map((g, i) => `<div class="next-row a" style="--i:${i + 2}"><span class="tm">${esc(g.startText)}</span>
      <span class="mt">${img(lg(g.away), '')}${esc(g.away && g.away.abbr)} <span class="muted" style="font-size:14px">@</span> ${img(lg(g.home), '')}${esc(g.home && g.home.abbr)}${g.playoff && g.playoff.line ? `<span class="po-sm">${esc(g.playoff.line)}</span>` : ''}</span></div>`).join('') : '';
    return {
      title: 'No Games Today',
      html: `<div class="hero">
        <div class="panel hero-main a" style="--i:1"><div class="label">${esc(data.slateText)}</div>
          <div class="hero-title">No NHL<br>games today</div>
          <div class="hero-sub">${nx ? `Action returns <b>${esc(nx.dateText)}</b> with ${nx.games.length} game${nx.games.length === 1 ? '' : 's'}.` : champ ? `The season is complete. The <b>${esc(champ.name || champ.abbr)}</b> are the ${esc(String(data.playoffs.season))} Stanley Cup champions.` : 'The next game day has not been posted yet.'}
          ${f.next ? `<br>${esc(f.shortName || f.abbr)} next: ${esc(f.next.dayText)}, ${esc(f.next.timeText)} ${f.next.home ? 'vs' : '@'} ${esc(f.next.opp.abbr)}` : ''}</div>
          ${f.next ? `<div style="margin-top:22px">${countdown(f.next.start, (f.shortName || f.abbr) + ' puck drop')}</div>` : ''}</div>
        <div class="panel next-list a" style="--i:2"><div class="label">${nx ? esc(nx.dateText) + ' · times ' + esc(tzAbbr()) : champ ? 'Stanley Cup Champions' : 'Upcoming'}</div>${rows || (champ
          ? `<div class="bk-champ" style="--tc:${tcol(champ)};margin-top:16px">${img(lg(champ), 'lg')}<div><div class="label">${esc(String(data.playoffs.season))} Champions</div><div class="nm">${esc(champ.name || champ.abbr)}</div></div></div>
             <div class="muted" style="margin-top:10px">${esc(PO().bracket.final.text)}</div>`
          : '<div class="muted">Schedule unavailable</div>')}</div>
      </div>`
    };
  };

  function offairHtml() {
    const nx = data.next, f = data.favorite;
    const games = nx ? [...nx.games].sort((a, b) => new Date(a.start) - new Date(b.start)) : [];
    const later = nx && nx.dateKey === data.today;
    const list = games.slice(0, 16);
    const cols = list.length > 8 ? 2 : 1;
    const row = g => `<div class="oa-game">
        <span class="t">${esc(g.startText)}</span>
        <span class="m">${img(lg(g.away))}<b>${esc(g.away && g.away.abbr)}</b><span class="at">@</span><b>${esc(g.home && g.home.abbr)}</b>${img(lg(g.home))}${g.playoff && g.playoff.line ? `<span class="po-sm">${esc(g.playoff.line)}</span>` : ''}</span>
      </div>`;
    return `<div class="oa-top">
        <div class="oa-puck"></div>
        <div><div class="oa-brand">${esc((data.settings.channelName || 'NHL Tonight').toUpperCase())}</div>
          <div class="oa-title">That's a wrap</div>
          <div class="oa-sub">${later ? 'Back later today with the full slate' : 'Tune back tomorrow for the full slate'}</div></div>
      </div>
      <div class="oa-body">
        <div class="panel oa-slate">
          <div class="label">${nx ? `Next game day · ${esc(nx.dateText)} · ${games.length} game${games.length === 1 ? '' : 's'} · times ${esc(tzAbbr())}` : 'Next game day'}</div>
          ${list.length ? `<div class="oa-games ${list.length <= 8 ? 'roomy' : ''}" style="grid-template-columns:repeat(${cols},1fr);grid-template-rows:repeat(${Math.ceil(list.length / cols)},auto);grid-auto-flow:column">${list.map(row).join('')}</div>`
            : '<div class="muted" style="margin-top:14px;font-size:18px">The next game day has not been posted yet.</div>'}
          ${games.length > 16 ? `<div class="muted" style="margin-top:8px">+ ${games.length - 16} more</div>` : ''}
        </div>
        ${f.next ? `<div class="panel oa-fav" style="--tc:${f.color || 'var(--accent-2)'}">
          <div class="label">${esc(f.shortName || f.abbr)} next game</div>
          <div class="oa-fav-m">${img(lg(f))}<span>${f.next.home ? 'vs' : '@'}</span>${img(lg(f.next.opp))}</div>
          <div class="oa-fav-t">${esc(f.next.opp.name || f.next.opp.abbr)}</div>
          <div class="muted">${esc(f.next.dayText)} · ${esc(f.next.timeText)} ${esc(tzAbbr())}</div>
          <div style="margin-top:14px">${countdown(f.next.start, 'until puck drop', true)}</div>
        </div>` : ''}
      </div>`;
  }

  // ---------------------------------------------------------------- playoffs
  const PO = () => (data.playoffs && data.playoffs.active) ? data.playoffs : null;
  const clinchBadge = c => c ? `<span class="clinch c-${esc(c)}" title="${esc({ x: 'Clinched playoff berth', y: 'Clinched division', z: 'Clinched conference', p: "Presidents' Trophy", e: 'Eliminated' }[c] || '')}">${esc(c)}</span>` : '';

  function bkTeam(t) {
    if (!t) return `<div class="bk-t tbd"><span class="sd"></span><span class="lg"></span><span class="ab">TBD</span><span class="w"></span></div>`;
    const fav = t.abbr === data.favorite.abbr;
    return `<div class="bk-t ${t.winner ? 'win' : ''} ${t.out ? 'out' : ''} ${fav ? 'fav' : ''}"><span class="sd">${esc(t.seed || '')}</span>${img(lg(t), 'lg')}<span class="ab">${esc(t.abbr)}</span><span class="w">${t.wins}</span></div>`;
  }
  function bkCell(c, col, row, span, extra = '') {
    const style = `grid-column:${col};grid-row:${row} / span ${span}`;
    if (!c) return `<div class="bk-cell empty ${extra}" style="${style}"><div class="bk-box">${bkTeam(null)}${bkTeam(null)}</div></div>`;
    const status = c.live ? `<span class="livedot"></span>${esc(c.text)}` : esc(c.text);
    return `<div class="bk-cell ${c.live ? 'live' : ''} ${c.completed ? 'done' : ''} ${extra}" style="${style}"><div class="bk-box">${bkTeam(c.teams[0])}${bkTeam(c.teams[1])}<div class="bk-s">${status}</div></div></div>`;
  }
  S.bracket = () => {
    const po = PO(); const b = po && po.bracket;
    if (!b || !b.count) return null;
    // columns: West R1 | R2 | CF | Final | CF | R2 | East R1 ; 8 rows: R1 = 2 rows each, R2 = centred over its pair
    const side = (conf, cR1, cR2, cCF) => [
      ...b[conf].r1.map((c, i) => bkCell(c, cR1, i * 2 + 1, 2, 'r1')),
      ...b[conf].r2.map((c, i) => bkCell(c, cR2, i * 4 + 2, 2, 'r2')),
      bkCell(b[conf].r3, cCF, 4, 2, 'r3')
    ].join('');
    const ch = b.champion;
    const final = `<div class="bk-final" style="grid-column:4;grid-row:1 / span 8">
        <div class="bk-cup"><span class="trophy"></span></div>
        <div class="label">Stanley Cup Final</div>
        ${b.final ? bkCell(b.final, 1, 1, 1, 'fin') : bkCell(null, 1, 1, 1, 'fin')}
        ${ch ? `<div class="bk-champ" style="--tc:${tcol(ch)}">${img(lg(ch), 'lg')}<div><div class="label">${esc(String(data.playoffs.season || ''))} Champions</div><div class="nm">${esc(ch.name || ch.abbr)}</div></div></div>` : ''}
      </div>`;
    const heads = ['First Round', 'Second Round', 'West Final', '', 'East Final', 'Second Round', 'First Round']
      .map((h, i) => `<div class="bk-h" style="grid-column:${i + 1}">${esc(h)}</div>`).join('');
    return {
      title: ch ? `Stanley Cup Playoffs · ${ch.abbr} win the Cup` : `Stanley Cup Playoffs · ${b.currentRoundText}`,
      html: `<div class="bk-wrap a" style="--i:1"><div class="bk-conf"><span>West</span><span>East</span></div>
        <div class="bk-heads">${heads}</div>
        <div class="bk">${side('West', 1, 2, 3)}${final}${side('East', 7, 6, 5)}</div></div>`
    };
  };

  S.playoffSeries = () => {
    const po = PO(); const s = po && po.favSeries;
    if (!s) return null;
    const head = (t, role) => `<div class="ps-team ${role}" style="--tc:${tcol(t)}">${img(lg(t), 'lg')}<div><div class="nm">${esc(nick(t))}</div><div class="w">${t.wins}</div></div></div>`;
    const rows = s.games.map((g, i) => {
      const res = g.completed ? `<span class="pill ${g.result}">${g.result}</span>` : (g.state === 'in' ? '<span class="livedot"></span>' : '');
      const score = g.completed || g.state === 'in' ? `${g.favScore ?? 0}–${g.oppScore ?? 0}${g.ot ? ` <span class="muted">${esc(g.ot)}</span>` : ''}` : esc(g.timeText + ' ' + tzAbbr());
      return `<div class="ps-row a ${g.state === 'in' ? 'live' : ''} ${!g.completed && g.state === 'pre' ? 'next' : ''}" style="--i:${i + 3}">
        <span class="gn">Game ${esc(g.game ?? i + 1)}</span><span class="dt">${esc(g.dayText)}</span>
        <span class="loc">${g.home ? 'vs' : '@'} ${esc(s.opp.abbr)}</span><span class="sc">${score}</span><span class="rs">${res}</span></div>`;
    }).join('');
    const nextG = s.games.find(g => g.state === 'pre');
    return {
      title: `${data.favorite.shortName || data.favorite.abbr} · ${s.roundText}`,
      html: `<div class="ps">
        <div class="panel ps-top a" style="--i:1">${head(s.fav, 'fav')}
          <div class="ps-mid"><div class="label">${esc(s.roundText)}</div><div class="st ${s.completed ? (s.favWon ? 'won' : 'lost') : ''}">${esc(s.status)}</div>
            ${nextG && !s.completed ? `<div style="margin-top:10px">${countdown(nextG.date, `Game ${nextG.game || ''} · ${nextG.dayText}`)}</div>` : ''}</div>
          ${head(s.opp, 'opp')}</div>
        <div class="panel ps-games a" style="--i:2"><div class="label">Game by game</div>${rows || '<div class="muted">No games yet.</div>'}</div>
      </div>`
    };
  };

  S.clinched = () => {
    const po = PO(); const list = po && po.clinched;
    if (!list || !list.length) return null;
    const card = (c, i) => `<div class="panel cl-card a ${c.round === 4 ? 'cup' : ''}" style="--i:${i + 1};--tc:${tcol(c.winner)}">
        ${img(lg(c.winner), 'lg win')}
        <div class="cl-txt"><div class="label">${esc(c.roundText)}</div>
          <div class="nm">${esc(c.winner.name || c.winner.abbr)}</div>
          <div class="hd">${c.round === 4 ? '<span class="trophy"></span>' : ''}${esc(c.headline)}</div>
          <div class="muted">Defeated ${esc(c.loser.name || c.loser.abbr)} ${c.winner.wins}–${c.loser.wins} in ${c.games} games</div></div>
        ${img(lg(c.loser), 'lg lose')}</div>`;
    return { title: list.some(c => c.round === 4) ? 'Stanley Cup Champions' : 'Series Decided', html: `<div class="cl cl-${Math.min(list.length, 4)}">${list.slice(0, 4).map(card).join('')}</div>` };
  };

  S.race = item => {
    const r = data.race && data.race[item.conf || 'West'];
    if (!r) return null;
    const favAbbr = data.favorite.abbr;
    const row = (e, label, cls = '') => `<tr class="${e.abbr === favAbbr ? 'fav' : ''} ${cls}">
        <td class="rk">${esc(label)}</td>
        <td class="tm"><div>${img(isLight() ? e.logo : (e.logoDark || e.logo))}${esc(e.shortName || e.abbr)}${clinchBadge(e.clincher)}</div></td>
        <td>${esc(e.gp ?? '')}</td><td class="pts">${esc(e.pts ?? '')}</td><td>${esc(e.rw ?? '—')}</td><td>${esc(e.l10 ?? '')}</td>
        <td class="back">${e.ptsBack != null ? (e.ptsBack > 0 ? `−${e.ptsBack}` : 'tied') : ''}${e.ptsBack != null && e.gpDiff ? ` <span class="muted">· ${e.gpDiff < 0 ? `${-e.gpDiff} in hand` : `+${e.gpDiff} GP`}</span>` : ''}</td></tr>`;
    const head = '<tr><th></th><th>Team</th><th>GP</th><th>PTS</th><th>RW</th><th>L10</th><th>Back</th></tr>';
    const divs = r.divisions.map(d => `<tr class="sub"><td colspan="7">${esc(d.name)}</td></tr>${d.top.map((e, i) => row(e, `${d.name[0]}${i + 1}`)).join('')}`).join('');
    const wc = r.wildcard.slice(0, 10).map((e, i) => row(e, i < 2 ? `WC${i + 1}` : String(i + 1), i === 2 ? 'cut' : '')).join('');
    return {
      title: `Playoff Race · ${r.conf === 'West' ? 'Western' : 'Eastern'} Conference`,
      html: `<div class="race">
        <div class="panel st-table a" style="--i:1"><h3>Division leaders</h3><table class="st race-t">${head}${divs}</table></div>
        <div class="panel st-table a" style="--i:2"><h3>Wild card</h3><table class="st race-t">${head}${wc}</table>
          <div class="muted race-note">Top 2 wild cards make the playoffs · Back = points behind WC2 · in hand = games in hand on WC2</div></div>
      </div>`
    };
  };

  // ---------------------------------------------------------------- where to watch
  const multiChannel = () => (data.games || []).some(g => (g.channels || []).length > 1);
  S.watch = () => {
    const games = (data.games || []).filter(g => !g.isFinal).slice().sort((a, b) => new Date(a.start) - new Date(b.start));
    if (!games.length || !multiChannel()) return null;
    const dense = games.length > 8;
    const rows = games.map((g, i) => `<div class="wt-row a ${g.favorite ? 'fav' : ''}" style="--i:${Math.min(i + 1, 12)}">
        <span class="wt-time">${g.phase === 'live' ? `<span class="livedot"></span>${esc(g.statusText || 'Live')}` : esc(g.startText)}</span>
        <span class="wt-m">${img(lg(g.away), '')}<b>${esc(g.away.abbr)}</b><span class="at">@</span><b>${esc(g.home.abbr)}</b>${img(lg(g.home), '')}</span>
        <span class="wt-chs">${chips(g.channels, dense ? 5 : 8, true) || '<span class="muted">No channel found</span>'}</span></div>`).join('');
    return { title: `Where to Watch · ${data.dateText || 'Tonight'}`, html: `<div class="wt ${dense ? 'dense' : ''}">${rows}</div>` };
  };

  // ---------------------------------------------------------------- playlist
  function buildPlaylist() {
    const on = k => (data.settings.screens || {})[k] !== false;
    const mode = data.mode;
    if (mode === 'offair') return [{ type: 'offair' }];

    const po = PO();
    const fillers = [];
    // playoffs: the bracket replaces the standings; the favourite's series and decided series come first
    const poScreens = [];
    if (po) {
      if (on('clinched') && po.clinched && po.clinched.length) poScreens.push({ type: 'clinched' });
      if (on('bracket') && po.bracket && po.bracket.count) poScreens.push({ type: 'bracket' });
      if (on('playoffSeries') && po.favSeries) poScreens.push({ type: 'playoffSeries' });
    }
    if (on('standings') && !(po && po.bracket && po.bracket.count)) fillers.push({ type: 'standings', conf: 'West' }, { type: 'standings', conf: 'East' });
    if (!po && on('race') && data.race) for (const c of ['West', 'East']) if (data.race[c]) fillers.push({ type: 'race', conf: c });
    if (on('leaders')) fillers.push({ type: 'leaders' });
    if (on('history')) fillers.push({ type: 'history' });

    if (mode === 'nogames') {
      const L = [{ type: 'nogames' }, ...poScreens];
      if (on('spotlight') && !(po && po.favSeries)) L.push({ type: 'spotlight' });
      fillers.forEach((f, i) => { L.push(f); if (i % 2 === 1) L.push({ type: 'nogames' }); });
      return L;
    }

    const rank = g => (g.phase === 'live' ? 0 : g.phase === 'upcoming' ? 1 : 2);
    const games = [...data.games].sort((a, b) => (mode === 'results' ? 0 : rank(a) - rank(b)) || (new Date(a.start) - new Date(b.start)));
    const gameScreens = [];
    for (const g of games) {
      if (g.favorite && on('spotlight')) continue;           // covered by the spotlight
      if (g.phase === 'done') { if (on('finals')) gameScreens.push({ type: 'final', key: g.key }); }
      else if (on('matchups')) gameScreens.push({ type: 'matchup', key: g.key });
    }
    if (mode !== 'results' && on('finals') && data.games.some(g => g.phase === 'done')) fillers.unshift({ type: 'finals' });
    if (on('goalies') && mode !== 'results') {
      const n = goalieGames().length;
      for (let pg = Math.ceil(n / GOALIE_PAGE) - 1; pg >= 0; pg--) fillers.unshift({ type: 'goalies', page: pg });
    }

    const head = mode === 'results' ? (on('finals') ? { type: 'finals' } : null) : (on('slate') ? { type: 'slate' } : null);
    const L = [];
    if (head) L.push(head);
    // where to watch: right after the slate, when some game has more than one channel
    if (mode !== 'results' && on('watch') && multiChannel() && data.games.some(g => !g.isFinal)) L.push({ type: 'watch' });
    if (on('spotlight')) L.push({ type: 'spotlight' });
    L.push(...poScreens);
    let fi = 0;
    gameScreens.forEach((s, i) => {
      L.push(s);
      if ((i + 1) % 3 === 0 && i + 1 < gameScreens.length) {
        if (fillers.length) L.push(fillers[fi++ % fillers.length]);
        if (head) L.push(head);
      }
    });
    while (fi < fillers.length) L.push(fillers[fi++]);
    return L.length ? L : [{ type: 'nogames' }];
  }

  const LONG = new Set(['slate', 'finals', 'standings', 'leaders', 'nogames', 'bracket', 'race', 'playoffSeries', 'watch']);
  function durationFor(item) {
    const base = Number(data.settings.screenSeconds) || 12;
    return (LONG.has(item.type) ? base + 3 : base) * 1000;
  }

  // ---------------------------------------------------------------- show
  function setTitle(t) {
    const el = document.getElementById('screenTitle');
    el.textContent = t; el.classList.remove('swap'); void el.offsetWidth; el.classList.add('swap');
  }

  function renderItem(item) {
    const fn = S[item.type];
    return fn ? fn(item) : null;
  }

  function showOffair(on) {
    offairEl.classList.toggle('hidden', !on);
    ['top', 'screens', 'ticker'].forEach(id => document.getElementById(id).classList.toggle('hidden', on));
    document.querySelector('.bg').classList.toggle('hidden', on);
    if (on) offairEl.innerHTML = offairHtml();
  }

  function show(item, animate = true) {
    if (item.type === 'offair') { showOffair(true); current = item; return true; }
    showOffair(false);
    const r = renderItem(item);
    if (!r) return false;
    const el = document.createElement('div');
    el.className = 'screen ' + (animate ? 'enter' : 'no-anim');
    el.innerHTML = r.html;
    const old = screensEl.querySelectorAll('.screen');
    old.forEach(o => { o.classList.remove('enter'); o.classList.add('leave'); setTimeout(() => o.remove(), 520); });
    screensEl.appendChild(el);
    setTitle(r.title);
    current = item;
    document.getElementById('ticker').classList.toggle('hidden', (data.settings.screens || {}).ticker === false);
    return true;
  }

  function startProgress(ms) {
    const bar = document.getElementById('progressBar');
    bar.style.transition = 'none'; bar.style.transform = 'scaleX(0)';
    void bar.offsetWidth;
    bar.style.transition = `transform ${ms}ms linear`; bar.style.transform = 'scaleX(1)';
  }

  // rotation indicator: dots | segments | counter | none
  function drawIndicator(ms) {
    const style = qs.get('indicator') || data.settings.indicator || 'dots';
    const ind = document.getElementById('indicator');
    const seg = document.getElementById('segments');
    const prog = document.querySelector('.progress');
    const wrap = document.querySelector('.title-wrap');
    const n = playlist.length;
    ind.className = ''; ind.innerHTML = ''; seg.className = 'segments'; seg.innerHTML = '';
    const pb = qs.get('progress') || data.settings.progressBar || 'full';
    prog.classList.toggle('off', style === 'segments' || pb === 'off');
    prog.classList.toggle('subtle', pb === 'subtle');
    wrap.classList.toggle('has-dots', style === 'dots' || style === 'counter');
    if (n < 2 || style === 'none') return;
    let fill = null;
    if (style === 'dots') {
      const max = 36;
      // very long rotations: show a window of dots around the current one
      const start = n > max ? Math.min(Math.max(0, idx - Math.floor(max / 2)), n - max) : 0;
      const end = Math.min(n, start + max);
      let h = '';
      for (let k = start; k < end; k++) h += `<span class="d ${k < idx ? 'past' : ''} ${k === idx ? 'on' : ''}">${k === idx ? '<i></i>' : ''}</span>`;
      ind.innerHTML = h;
      fill = ind.querySelector('.d.on i');
    } else if (style === 'segments') {
      seg.classList.add('on');
      seg.innerHTML = playlist.map((_, k) => `<span class="sg ${k < idx ? 'past' : ''}"><i></i></span>`).join('');
      fill = seg.children[idx] && seg.children[idx].querySelector('i');
    } else if (style === 'counter') {
      ind.className = 'count';
      ind.innerHTML = `<b>${idx + 1}</b> / ${n}`;
    }
    if (fill && ms) {
      fill.animate([{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }], { duration: ms, easing: 'linear', fill: 'forwards' });
    }
  }

  function next() {
    clearTimeout(timer);
    if (!data) { timer = setTimeout(next, 2000); return; }
    if (data.mode !== lastMode || !playlist.length || idx >= playlist.length - 1) {
      playlist = buildPlaylist(); idx = -1; lastMode = data.mode;
    }
    for (let tries = 0; tries < playlist.length; tries++) {
      idx = (idx + 1) % playlist.length;
      const item = playlist[idx];
      if (show(item)) {
        if (item.type === 'offair') { timer = setTimeout(next, 30000); return; }
        const ms = durationFor(item);
        startProgress(ms);
        drawIndicator(ms);
        timer = setTimeout(next, ms);
        return;
      }
    }
    timer = setTimeout(next, 5000);
  }

  // refresh the visible screen in place when live data changes
  function refreshCurrent() {
    if (!current || current.type === 'offair' || STATIC) return;
    if (!['slate', 'finals', 'matchup', 'final', 'spotlight'].includes(current.type)) return;
    const r = renderItem(current);
    const el = screensEl.querySelector('.screen:last-child');
    if (r && el) { el.classList.remove('enter'); el.classList.add('no-anim'); el.innerHTML = r.html; }
  }

  // ---------------------------------------------------------------- ticker
  let tickerPending = null, tickerAnim = null;
  function tickerHtml() {
    const items = [];
    for (const g of data.games) {
      const a = g.away, h = g.home;
      const scored = g.phase !== 'upcoming' && !g.scoresHidden && a.score != null;
      const st = g.isFinal ? (g.statusText || 'Final')
        : g.phase === 'upcoming' ? g.startText
        : g.phase === 'live' ? (g.scoresHidden ? 'LIVE' : g.statusText) : (g.statusText || 'Final');
      items.push(`<span class="tk">${img(lg(a), '')}<span class="${loser(g, 'away') ? 'lz' : 'w'}">${esc(a.abbr)}${scored ? ' ' + a.score : ''}</span>
        <span class="muted">${scored ? '–' : '@'}</span>
        <span class="${loser(g, 'home') ? 'lz' : 'w'}">${scored ? h.score + ' ' : ''}${esc(h.abbr)}</span>${img(lg(h), '')}
        <span class="st ${g.phase === 'live' && !g.isFinal ? 'live' : ''}">${esc(st)}</span>${g.phase === 'upcoming' && !g.isFinal ? chips(g.channels, 1) : ''}</span>`);
    }
    const po = PO();
    const bk = po && po.bracket;
    if (bk) {
      // every series still being played, plus the champion
      const cells = ['West', 'East'].flatMap(c => [...bk[c].r1, ...bk[c].r2, bk[c].r3]).concat([bk.final]).filter(c => c && !c.completed);
      for (const c of cells) items.push(`<span class="tk"><span class="st">${esc(c.roundText)}</span>${img(lg(c.teams[0]), '')}${esc(c.teams[0].abbr)} <b>${c.teams[0].wins}</b><span class="muted">–</span><b>${c.teams[1].wins}</b> ${esc(c.teams[1].abbr)}${img(lg(c.teams[1]), '')}</span>`);
      if (bk.champion) items.push(`<span class="tk"><span class="st">Stanley Cup Champions</span>${img(lg(bk.champion), '')}${esc(bk.champion.name || bk.champion.abbr)}</span>`);
    }
    for (const gr of bk ? [] : (data.standings || [])) {
      const top = gr.entries[0];
      if (top) items.push(`<span class="tk"><span class="st">${esc(gr.name.replace(' Division', ''))} leader</span>${img(isLight() ? top.logo : top.logoDark, '')}${esc(top.abbr)} <span class="muted">${esc(top.pts)} pts</span></span>`);
    }
    for (const b of data.leaders || []) {
      const top = b.list[0];
      if (top) items.push(`<span class="tk"><span class="st">${esc(b.label)} leader</span>${esc(top.name)} <span class="muted">${esc(top.team)}</span> ${esc(top.value)}</span>`);
    }
    if (!items.length && data.next) items.push(`<span class="tk"><span class="st">Next</span>${esc(data.next.dateText)} · ${data.next.games.length} games</span>`);
    return items.join('');
  }
  function queueTicker() {
    document.getElementById('tickerLabel').textContent = data.mode === 'live' ? 'LIVE' : data.mode === 'results' ? 'FINALS' : PO() ? 'PLAYOFFS' : 'NHL';
    tickerPending = tickerHtml();
    if (!tickerAnim) runTicker();
  }
  function runTicker() {
    const mv = document.getElementById('tickerMove');
    if (tickerPending !== null) { mv.innerHTML = tickerPending; tickerPending = null; }
    const trackW = mv.parentElement.offsetWidth || 1100;
    const w = mv.scrollWidth || 1;
    const dist = w + trackW;
    tickerAnim = mv.animate([{ transform: `translateX(${trackW}px)` }, { transform: `translateX(${-w}px)` }], { duration: dist / 85 * 1000, easing: 'linear' });
    tickerAnim.onfinish = runTicker;
  }

  // ---------------------------------------------------------------- sleep / wake (pipeline browser only)
  let asleep = false;
  async function checkActive() {
    try {
      const r = await (await fetch('/api/tv/active', { cache: 'no-store' })).json();
      if (!r.active && !asleep) { asleep = true; document.body.classList.add('asleep'); clearTimeout(timer); }
      else if (r.active && asleep) {
        asleep = false; document.body.classList.remove('asleep');
        try { await load(); } catch {}
        playlist = []; idx = -1; next();
      }
    } catch {}
  }

  // ---------------------------------------------------------------- boot
  async function boot() {
    try { await load(); } catch (e) { console.error(e); setTimeout(boot, 5000); return; }
    setInterval(tickClock, 1000); tickClock();
    if (STATIC) {
      const item = { type: STATIC, i: Number(qs.get('i') || 0), conf: qs.get('conf') || undefined, abbr: qs.get('abbr') || undefined };
      const draw = anim => { if (!show(item, anim)) { screensEl.innerHTML = `<div class="screen"><div class="empty">Nothing to show for "${esc(STATIC)}" right now</div></div>`; } };
      draw(true);
      setInterval(async () => { await load(); draw(false); }, 30000);
      return;
    }
    if (qs.get('pipeline')) { await checkActive(); setInterval(checkActive, 700); }
    if (!asleep) next();
    let busy = false, again = false;
    const refresh = async () => {
      if (asleep) return;
      if (busy) { again = true; return; }
      busy = true;
      try {
        const prevMode = data.mode;
        await load();
        const sig = JSON.stringify(data.games.map(g => [g.phase, g.away.score, g.home.score, g.statusText]));
        if (data.mode !== prevMode) { next(); }
        else if (sig !== lastSig) { refreshCurrent(); }
        lastSig = sig;
      } catch (e) { console.error(e); }
      busy = false;
      if (again) { again = false; refresh(); }
    };
    setInterval(refresh, 10000);
    // pushed by the server the moment a score changes or a goal is detected
    try {
      const es = new EventSource('/api/events');
      let t = null;
      const soon = () => { clearTimeout(t); t = setTimeout(refresh, 150); };
      es.addEventListener('scores', soon);
      es.addEventListener('goal', soon);
    } catch (e) { console.error(e); }
  }
  boot();
})();
