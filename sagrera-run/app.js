/* ─────────────────────────────────────────────────────────────
   sagrera-run · live spectator tracker
   Pure static: no backend. Positions are simulated from pace
   (see README for the optional live-GPS feed hook).
   ───────────────────────────────────────────────────────────── */
'use strict';

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const LS_KEY = 'sagrera-run/state/v1';

let uidN = 0;
/** stable unique id — markers and beeps are keyed on this, so it MUST exist */
const uid = () => 'r' + (++uidN) + Math.random().toString(36).slice(2, 6);

const DEFAULT_RUNNERS = [
  { id: 'carlos', name: 'Carlos', pace: '3:45', color: '#ff453a' },
  { id: 'rosa',   name: 'Rosa',   pace: '5:00', color: '#30d158' },
  { id: 'alba',   name: 'Alba',   pace: '5:10', color: '#0a84ff' },
  { id: 'pacer',  name: 'Pacer45', pace: '4:30', color: '#ffd60a', pacer: true },
];

const S = {
  route: null,
  runners: [],
  startMs: null,        // epoch ms of the gun
  running: false,
  pausedAt: null,       // epoch ms when paused (so elapsed freezes)
  speed: 1,
  sound: true,
  setSpotMode: false,
  darkTiles: true,
  log: [],
  beeped: {},
  map: null, layer: null, markers: {}, spotLayer: null,
};

/* ── helpers ───────────────────────────────────────────────── */
/** Tolerant pace parser. Phone keypads don't reliably offer ":", so accept
    m:ss, m.ss, m,ss, m;ss, m-ss, "4 30", decimal minutes (4.5), a bare number
    of minutes (4), or a bare 3–4 digit 430 / 500 read as mm:ss.
    Returns seconds, or null if it can't make sense of it. */
function parsePace(v) {
  if (typeof v === 'number') return Math.round(v * 60);
  const s = String(v).trim();
  if (!s) return null;
  let m = /^(\d{1,3})\s*[:.,;\-·'’|]\s*(\d{1,2})$/.exec(s);
  if (m) return (+m[1]) * 60 + (+m[2]);
  m = /^(\d{1,3})(\d{2})$/.exec(s);            // 430 -> 4:30, 500 -> 5:00
  if (m) return (+m[1]) * 60 + (+m[2]);
  m = /^(\d{1,3})$/.exec(s);                  // 4 -> 4:00
  if (m) return (+m[1]) * 60;
  const f = parseFloat(s.replace(',', '.'));
  return isNaN(f) || f <= 0 ? null : Math.round(f * 60);   // 4.5 -> 4:30
}

function paceToSec(pace) {
  const sec = parsePace(pace);
  return sec === null ? 300 : sec;             // fall back to 5:00/km
}
/** Wall-clock time a runner should cross the line (race-clock if we haven't
    started yet). Sim time is compressed by S.speed, so undo that too. */
function finishClock(sec) {
  if (!S.startMs) return fmtClock(sec);
  const d = new Date(S.startMs + sec * 1000 / (S.speed || 1));
  return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
}

function secToPace(sec) {
  const m = Math.floor(sec / 60), s = Math.round(sec % 60);
  return m + ':' + String(s).padStart(2, '0');
}
function fmtClock(sec) {
  sec = Math.max(0, sec);
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60);
  const mm = h ? String(m).padStart(2, '0') : m;
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}
function fmtDist(m) {
  if (m >= 1000) return (m / 1000).toFixed(2) + ' km';
  return Math.round(m) + ' m';
}
function esc(s) {
  return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
}

/* ── route maths ───────────────────────────────────────────── */
const R = 6371000;
function hav(a, b) {
  const la1 = a[0] * Math.PI / 180, lo1 = a[1] * Math.PI / 180;
  const la2 = b[0] * Math.PI / 180, lo2 = b[1] * Math.PI / 180;
  const h = Math.sin((la2 - la1) / 2) ** 2
    + Math.cos(la1) * Math.cos(la2) * Math.sin((lo2 - lo1) / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
}
function cumdist(pts) {
  const c = [0];
  for (let i = 1; i < pts.length; i++) c.push(c[i - 1] + hav(pts[i - 1], pts[i]));
  return c;
}
function pointAt(dist) {
  const { points: p, cum: c } = S.route;
  if (dist <= 0) return p[0];
  if (dist >= c[c.length - 1]) return p[p.length - 1];
  let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (c[mid] <= dist) lo = mid; else hi = mid; }
  const seg = c[hi] - c[lo] || 1;
  const t = (dist - c[lo]) / seg;
  return [p[lo][0] + (p[hi][0] - p[lo][0]) * t, p[lo][1] + (p[hi][1] - p[lo][1]) * t];
}

/** absolute pass distances for the whole race: [1000, 2800, 4000, 6000, 7800, 9000] */
function allPasses() {
  const out = [];
  for (let lap = 0; lap < S.route.laps; lap++)
    for (const p of S.route.passMeters) out.push({ abs: lap * S.route.lapMeters + p, lap: lap + 1 });
  return out.sort((a, b) => a.abs - b.abs);
}

/* ── clock ─────────────────────────────────────────────────── */
function elapsedSec() {
  if (!S.startMs) return 0;
  const now = S.pausedAt || Date.now();
  return Math.max(0, (now - S.startMs) / 1000 * S.speed);
}
function setStart(ms) {
  S.startMs = ms;
  // freeze-proof: nobody can be mid-race if they haven't started
  S.pausedAt = null;
}

/* ── map ───────────────────────────────────────────────────── */
function initMap() {
  S.map = L.map('map', { zoomControl: false, tap: true });
  L.control.zoom({ position: 'bottomright' }).addTo(S.map);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, subdomains: 'abc', crossOrigin: true,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(S.map);
  document.body.classList.toggle('tiles-dark', S.darkTiles !== false);
  $('#btnTiles').textContent = S.darkTiles !== false ? '🌙' : '☀️';

  S.layer = L.layerGroup().addTo(S.map);
  drawRoute();
  drawSpot();
  S.map.fitBounds(L.latLngBounds(S.route.points), { paddingTopLeft: [24, 80], paddingBottomRight: [24, 150] });
  S.map.on('click', e => {
    if (!S.setSpotMode) return;
    setSpectator(e.latlng.lat, e.latlng.lng);
    S.setSpotMode = false;
    $('#btnSetSpot').classList.remove('active');
  });
  setTimeout(() => S.map.invalidateSize(), 200);
}

function drawRoute() {
  const latlngs = S.route.points;
  L.polyline(latlngs, { color: '#1f6feb', weight: 10, opacity: 0.18, lineCap: 'round' }).addTo(S.layer);
  L.polyline(latlngs, { color: '#58a6ff', weight: 4, opacity: 0.95, lineCap: 'round' }).addTo(S.layer);
}

/** Purely visual: a 30 m ring around where you're standing.
    It does NOT drive the countdowns — those come from passMeters. */
function drawSpot() {
  if (!S.spotLayer) S.spotLayer = L.layerGroup().addTo(S.layer);
  S.spotLayer.clearLayers();
  const sp = S.route.spectator;
  L.circle([sp.lat, sp.lng], {
    radius: 30, color: '#ff453a', weight: 2, opacity: 0.95,
    fillColor: '#ff453a', fillOpacity: 0.2, dashArray: '5 4'
  }).addTo(S.spotLayer).bindTooltip('your spot · 30 m', { direction: 'top' });
}

/** Place each runner's label to the RIGHT of its dot, connected by a small arrow.
    Labels are only nudged up/down (from the dot's line) when they'd actually
    collide — e.g. all four on the gun line at 0:00. items: [{el,p,w,h,step}] */
const LBL_DX = 21;   // label sits this far right of the dot

function spread(items) {
  const placed = [];
  items.forEach(it => {
    const cands = [0];
    for (let k = 1; k <= 8; k++) { cands.push(k * it.step); cands.push(-k * it.step); }
    let dy = cands[cands.length - 1];
    for (const c of cands) {
      const clash = placed.some(q =>
        Math.abs(q.p.x - it.p.x) < it.w &&
        Math.abs((q.p.y + q.dy) - (it.p.y + c)) < it.h);
      if (!clash) { dy = c; break; }
    }
    placed.push({ p: it.p, dy });
    it.el.style.setProperty('--dy', dy + 'px');
    drawLeader(it.el, LBL_DX, dy);
  });
}

/* Draw the connector as a real line from the dot (0,0) to wherever the label
   actually ended up — so it stays attached even when the label is nudged. */
function drawLeader(bub, dx, dy) {
  const svg = bub.querySelector('.lead');
  if (!svg) return;
  const len = Math.hypot(dx, dy) || 1;
  const ux = dx / len, uy = dy / len;
  const r0 = 8;                       // start just outside the dot + its halo
  const sx = ux * r0, sy = uy * r0;
  const ex = dx - ux * 2, ey = dy - uy * 2;
  const bx = sx + ux * 10, by = sy + uy * 10;  // arrowhead base
  const hw = 4;
  const px = -uy, py = ux;            // perpendicular of the direction
  svg.innerHTML =
    `<line x1="${sx.toFixed(1)}" y1="${sy.toFixed(1)}" x2="${ex.toFixed(1)}" y2="${ey.toFixed(1)}"/>` +
    `<polygon points="${sx.toFixed(1)},${sy.toFixed(1)} ` +
    `${(bx + px * hw).toFixed(1)},${(by + py * hw).toFixed(1)} ` +
    `${(bx - px * hw).toFixed(1)},${(by - py * hw).toFixed(1)}"/>`;
}

/* ── runner bubbles ────────────────────────────────────────── */
function runnerIcon(r) {
  // the pacer's name already carries its pace (Pacer45), so no second line
  return L.divIcon({
    className: '', iconSize: [0, 0], iconAnchor: [0, 0],
    html: `<div class="bubble ${r.pacer ? 'pacer' : ''}" style="--c:${r.color}">
             <svg class="lead" width="1" height="1"></svg>
             <span class="dot"></span>
             <span class="lbl"><b class="bl">${esc(r.name)}</b>${r.pacer ? '' : `<i class="bp">${esc(r.pace)}</i>`}</span>
           </div>`
  });
}

function ensureMarkers() {
  // keyed on r.id — with no unique id every runner collapses onto ONE marker
  S.runners.forEach(r => {
    if (!r.id) r.id = uid();
    if (S.markers[r.id]) return;
    const m = L.marker(pointAt(0), { icon: runnerIcon(r), zIndexOffset: 500 }).addTo(S.map);
    m.on('click', () => openPanel());
    S.markers[r.id] = m;
  });
}

/* ── state per runner ──────────────────────────────────────── */
function runnerState(r, el) {
  const total = S.route.totalMeters;
  const spk = paceToSec(r.pace);
  const dist = Math.min(el / spk * 1000, total);   // metres covered
  const finished = el / spk * 1000 >= total;
  const passes = allPasses();
  const next = passes.find(p => p.abs > dist) || null;
  const before = passes.filter(p => p.abs <= dist);
  const prev = before.length ? before[before.length - 1].abs : 0;   // 0 = the gun
  const eta = next ? (next.abs - dist) / 1000 * spk : Infinity;     // s to next pass
  const toFinish = (total - dist) / 1000 * spk;                     // s to the line
  const sinceLast = (dist - prev) / 1000 * spk;                     // s since last pass
  // Past the final sighting (9.0 km here) they're still running to the line —
  // we just can't see them any more. NOT the same as finished.
  const racing = !finished && !next;
  // bar: 0 the moment they pass us, 1 at the next sighting — or at the finish
  const goal = next ? next.abs : total;
  const gapFrac = Math.min(1, Math.max(0, (dist - prev) / (goal - prev)));
  // sort: soonest sighting first, then whoever is closest to the line, finishers last
  const key = finished ? 1e12 : next ? (next.abs - dist) : 1e9 + (total - dist);
  return { dist, finished, racing, next, eta, toFinish, prev, gapFrac, sinceLast,
           passedCount: before.length, spk, total, key };
}

/* ── render ────────────────────────────────────────────────── */
function render() {
  const el = elapsedSec();
  $('#raceClock').textContent = fmtClock(el);
  $('#raceState').textContent = !S.startMs ? 'ready'
    : (S.running ? `${S.speed}×` : 'paused');

  const rows = S.runners.map(r => ({ r, st: runnerState(r, el) }));
  rows.sort((a, b) => a.st.key - b.st.key);

  // ── map labels: fan runner chips apart so nothing hides ──
  ensureMarkers();
  const rItems = [];
  rows.forEach(({ r }) => {
    const st = runnerState(r, el);
    const lap = Math.min(Math.floor(st.dist / S.route.lapMeters), S.route.laps - 1);
    const within = st.finished ? S.route.lapMeters : st.dist - lap * S.route.lapMeters;
    const ll = pointAt(within);
    const m = S.markers[r.id];
    m.setLatLng(ll);
    const bub = m.getElement() && m.getElement().firstElementChild;
    if (bub) rItems.push({ el: bub, p: S.map.latLngToLayerPoint(ll),
                           w: 84, h: 36, step: 36 });
  });
  spread(rItems);

  // cards
  const host = $('#cards');
  host.innerHTML = rows.map(({ r, st }) => {
    if (st.finished) {
      return `<div class="card done" style="--c:${r.color}">
        <div class="nm">${esc(r.name)}</div>
        <div class="runkm">${(st.total / 1000).toFixed(1)} km run</div>
        <div class="big">✓</div>
        <div class="sub">finished</div>
      </div>`;
    }
    if (st.racing) {
      // out of sight but still on the course — no countdown, just how far is left
      return `<div class="card racing" style="--c:${r.color}">
        <div class="nm">${esc(r.name)}${r.pacer ? ' <em>pacer</em>' : ''}</div>
        <div class="runkm">${(st.dist / 1000).toFixed(1)} km run</div>
        <div class="big">${((st.total - st.dist) / 1000).toFixed(1)} km</div>
        <div class="sub">to the finish</div>
        <div class="meter"><i style="width:${(st.gapFrac * 100).toFixed(1)}%"></i></div>
        <div class="since"><span>${fmtClock(st.sinceLast)} ago</span><b>finish ${finishClock(st.total / 1000 * st.spk)}</b></div>
      </div>`;
    }
    const close = st.eta <= 45;
    const km = st.next.abs - st.dist;
    return `<div class="card ${close ? 'now' : ''}" style="--c:${r.color}">
      <div class="nm">${esc(r.name)}${r.pacer ? ' <em>pacer</em>' : ''}</div>
      <div class="runkm">${(st.dist / 1000).toFixed(1)} km run</div>
      <div class="big">${fmtClock(st.eta)}</div>
      <div class="sub">in ${fmtDist(km)} · ${st.next.lap === 1 ? 'lap 1' : 'lap 2'}</div>
      <div class="meter"><i style="width:${(st.gapFrac * 100).toFixed(1)}%"></i></div>
      <div class="since"><span>${fmtClock(st.sinceLast)} ago</span><b>${fmtClock(st.sinceLast + st.eta)} gap</b></div>
    </div>`;
  }).join('') || '<div class="card muted">no runners</div>';

  // panel numbers

  checkBeeps(el, rows);
}

function checkBeeps(el, rows) {
  if (!S.sound) return;
  rows.forEach(({ r, st }) => {
    if (st.next === null) return;
    const stage = st.eta <= 4 ? 'now' : (st.eta <= 45 ? 'soon' : null);
    if (!stage) return;
    const key = r.id + ':' + st.next.abs + ':' + stage;
    if (S.beeped[key]) return;
    S.beeped[key] = 1;
    beep(stage === 'now' ? 1320 : 880);
    S.log.unshift({
      t: fmtClock(el),
      txt: stage === 'now'
        ? `${r.name} is alongside us · ${(st.next.abs / 1000).toFixed(1)} km`
        : `${r.name} approaching · ${(st.next.abs / 1000).toFixed(1)} km`
    });
    renderLog();
  });
}

let audioCtx = null;
function beep(freq) {
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    const t0 = audioCtx.currentTime;
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.connect(g); g.connect(audioCtx.destination);
    o.frequency.value = freq || 880; o.type = 'sine';
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(0.3, t0 + 0.02);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.35);
    o.start(t0); o.stop(t0 + 0.36);
  } catch (e) { /* ignore */ }
}

function renderLog() {
  const ul = $('#log');
  ul.innerHTML = S.log.length
    ? S.log.slice(0, 20).map(l => `<li><b>${l.t}</b> ${esc(l.txt)}</li>`).join('')
    : '<li class="muted">no passes yet</li>';
}

/* ── panel / runners editor ────────────────────────────────── */
function renderRunners() {
  $('#runnerList').innerHTML = S.runners.map((r, i) => `
    <div class="rrow" style="--c:${r.color}">
      <input class="rn" value="${esc(r.name)}" data-i="${i}" data-k="name">
      <input class="rp" value="${esc(r.pace)}" data-i="${i}" data-k="pace"
             inputmode="decimal" enterkeyhint="done" autocomplete="off" spellcheck="false"
             title="m:ss — or just 430 for 4:30">
      <input type="color" class="rc" value="${r.color}" data-i="${i}" data-k="color">
      <button class="rdel" data-del="${i}" title="remove">✕</button>
    </div>`).join('');

  $$('#runnerList input').forEach(inp => inp.addEventListener('input', e => {
    const i = +e.target.dataset.i, k = e.target.dataset.k, v = e.target.value;
    S.runners[i][k] = v;
    // ⚠️ never call renderRunners() here — rebuilding #runnerList destroys the
    // very input you're typing in, so focus jumps out after a single keystroke.
    if (k === 'pace') e.target.classList.toggle('bad', parsePace(v) === null);
    S.beeped = {};
    rebuildMarkers();
    render();
    saveState();
  }));
  // once you leave the field, tidy it into canonical m:ss (430 -> 4:30)
  $$('#runnerList .rp').forEach(inp => inp.addEventListener('change', e => {
    const sec = parsePace(e.target.value);
    if (sec === null) return;                  // leave bad input for you to fix
    e.target.value = S.runners[+e.target.dataset.i].pace = secToPace(sec);
    e.target.classList.remove('bad');
    S.beeped = {};
    rebuildMarkers();
    render();
    saveState();
  }));
  $$('#runnerList .rdel').forEach(b => b.addEventListener('click', e => {
    S.runners.splice(+e.target.dataset.del, 1);
    rebuild();
  }));
}

function rebuildMarkers() {
  Object.values(S.markers).forEach(m => S.map.removeLayer(m));
  S.markers = {};
  ensureMarkers();
}

function rebuild() {
  S.beeped = {};
  rebuildMarkers();
  renderRunners();
  render();
}

/* ── persistence ───────────────────────────────────────────── */
function saveState() {
  try {
    localStorage.setItem(LS_KEY, JSON.stringify({
      startMs: S.startMs, running: S.running, pausedAt: S.pausedAt,
      speed: S.speed, sound: S.sound, darkTiles: S.darkTiles, runners: S.runners, log: S.log.slice(0, 30)
    }));
  } catch (e) {}
}
function loadState() {
  try { return JSON.parse(localStorage.getItem(LS_KEY) || 'null'); } catch (e) { return null; }
}

/* ── boot ──────────────────────────────────────────────────── */
async function boot() {
  let data;
  try {
    const res = await fetch('data/route.json', { cache: 'no-store' });
    data = await res.json();
  } catch (err) {
    document.body.innerHTML = '<div class="fatal">Could not load <code>data/route.json</code>.<br>' +
      'Run <code>python3 tools/gpx2json.py --synthetic -o data/route.json</code> ' +
      'or drop the real race GPX in (see README).</div>';
    return;
  }
  data.cum = data.cum || cumdist(data.points);
  S.route = data;

  const saved = loadState();
  S.runners = (saved && saved.runners && saved.runners.length) ? saved.runners : JSON.parse(JSON.stringify(DEFAULT_RUNNERS));
  S.runners.forEach(r => { if (!r.id) r.id = uid(); });
  // migrate state saved before the pacer was renamed
  S.runners.forEach(r => { if (r.pacer && !/45/.test(r.name)) r.name = 'Pacer45'; });
  if (saved) {
    S.startMs = saved.startMs; S.running = saved.running; S.pausedAt = saved.pausedAt;
    S.speed = saved.speed || 1; S.sound = saved.sound !== false; S.darkTiles = saved.darkTiles !== false;
    S.log = saved.log || [];
  }

  $('#routeName').textContent = data.name || 'Sagrera Run';
  if (data.placeholder) {
    const bar = document.createElement('div');
    bar.className = 'warn';
    bar.textContent = '⚠︎ placeholder route — swap in the real GPX';
    document.body.appendChild(bar);
  }

  initMap();
  renderRunners();
  renderLog();
  updatePanelInfo();
  $('#btnSound').classList.toggle('off', !S.sound);
  wire();
  tick();
}

function wire() {
  $('#btnStart').addEventListener('click', () => {
    const t = $('#gunTime').value;
    if (t) {
      const [h, m, s] = t.split(':').map(Number);
      const d = new Date(); d.setHours(h, m, s || 0, 0);
      setStart(d.getTime());
    } else if (!S.startMs) {
      setStart(Date.now());
    }
    S.running = true; S.pausedAt = null;
    $('#startHint').textContent = 'Started ' + new Date(S.startMs).toLocaleTimeString();
    render();
  });
  $('#btnPause').addEventListener('click', () => {
    if (!S.startMs) return;
    if (S.running) { S.pausedAt = Date.now(); S.running = false; }
    else { S.startMs += Date.now() - S.pausedAt; S.pausedAt = null; S.running = true; }
    render();
  });
  $('#btnReset').addEventListener('click', () => {
    S.startMs = null; S.running = false; S.pausedAt = null; S.beeped = {}; S.log = [];
    renderLog(); render();
    $('#startHint').textContent = 'Reset. Ready for the gun.';
  });
  $('#speed').addEventListener('change', e => { S.speed = +e.target.value; saveState(); });
  $('#btnTiles').addEventListener('click', () => {
    S.darkTiles = S.darkTiles === false;
    document.body.classList.toggle('tiles-dark', S.darkTiles);
    $('#btnTiles').textContent = S.darkTiles ? '🌙' : '☀️';
    saveState();
  });
  $('#btnSound').addEventListener('click', () => {
    S.sound = !S.sound;
    $('#btnSound').classList.toggle('off', !S.sound);
    saveState();
  });
  $('#btnPanel').addEventListener('click', openPanel);
  $('#btnClose').addEventListener('click', closePanel);
  $('#btnAddRunner').addEventListener('click', () => {
    S.runners.push({ id: uid(), name: 'Runner ' + (S.runners.length + 1), pace: '5:00', color: '#bf5af2' });
    rebuild();
  });
  $('#btnSetSpot').addEventListener('click', () => {
    S.setSpotMode = !S.setSpotMode;
    $('#btnSetSpot').classList.toggle('active', S.setSpotMode);
    $('#btnSetSpot').textContent = S.setSpotMode ? '… tap the map' : '📍 Tap map to set my spot';
    if (S.setSpotMode) closePanel();
  });
  $('#btnDetect').addEventListener('click', detectFromPin);
  $('#passInput').addEventListener('change', e => {
    const list = parsePassList(e.target.value);
    if (!list.length) { updatePanelInfo(); return; }
    setPassMeters(list);
  });
  $('#btnCopyCfg').addEventListener('click', () => {
    const cfg = {
      name: S.route.name, lapMeters: S.route.lapMeters, laps: S.route.laps,
      spectator: S.route.spectator, passMeters: S.route.passMeters,
      runners: S.runners.map(r => ({ name: r.name, pace: r.pace }))
    };
    navigator.clipboard?.writeText(JSON.stringify(cfg, null, 2));
    $('#btnCopyCfg').textContent = 'copied ✓';
    setTimeout(() => $('#btnCopyCfg').textContent = 'copy config JSON', 1500);
  });
}

function openPanel() { $('#panel').classList.remove('hidden'); $('#btnClose').classList.remove('hidden'); }
function closePanel() { $('#panel').classList.add('hidden'); $('#btnClose').classList.add('hidden'); }

function setSpectator(lat, lng) {
  // The pin is cosmetic: the countdowns come from passMeters, which you control
  // (= what you can actually see from where you stand, not a geometry guess).
  S.route.spectator = { lat, lng };
  drawSpot();
  updatePanelInfo();
  render();
}

/** "1.0, 2.8, 4.0" — but accept ; | / or spaces as separators too, because
    phone keypads differ in which of those they actually give you. Returns metres. */
function parsePassList(v) {
  return String(v).replace(/[;|/]/g, ',')
    .split(/,|\s+/)
    .map(t => t.trim()).filter(Boolean)
    .map(t => parseFloat(t.replace(',', '.')))
    .filter(x => !isNaN(x) && x > 0)
    .map(km => km * 1000);
}

function setPassMeters(list) {
  const lm = S.route.lapMeters;
  S.route.passMeters = list.filter(x => x > 0 && x < lm).sort((a, b) => a - b);
  S.beeped = {};
  updatePanelInfo();
  render();
}

/** suggest pass distances from wherever the pin is sitting (geometry heuristic) */
function detectFromPin() {
  const { lat, lng } = S.route.spectator, pts = S.route.points, cum = S.route.cum;
  const d = pts.map(p => hav(p, [lat, lng]));
  const thresh = 130, hits = [];
  for (let i = 0; i < d.length; i++) {
    const l = i > 0 ? d[i - 1] : 1e18, r = i < d.length - 1 ? d[i + 1] : 1e18;
    if (d[i] <= thresh && d[i] <= l && d[i] <= r) hits.push(cum[i]);
  }
  const merged = [];
  for (const c of hits) if (!merged.length || c - merged[merged.length - 1] > 150) merged.push(c);
  if (!merged.length) { alert('No pass found near the pin — move it onto the route.'); return; }
  setPassMeters(merged.map(c => Math.round(c)));
}

function updatePanelInfo() {
  const sp = S.route.spectator;
  $('#specCoords').textContent = sp.lat.toFixed(5) + ', ' + sp.lng.toFixed(5);
  $('#passInput').value = S.route.passMeters.map(m => (m / 1000).toFixed(1)).join(', ');
  $('#passInfo').textContent = S.route.passMeters
    .map(m => Math.round(hav(pointAt(m), [sp.lat, sp.lng])) + 'm').join(' / ') + ' from you';
}

/* ── loop ──────────────────────────────────────────────────── */
let last = 0;
function tick() {
  const now = Date.now();
  if (now - last > 100) { last = now; render(); }
  requestAnimationFrame(tick);
}

setInterval(saveState, 2000);

boot();
