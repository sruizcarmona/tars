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
  map: null, layer: null, markers: {}, passMarks: [], passLayer: null, specMarker: null,
};

/* ── helpers ───────────────────────────────────────────────── */
function paceToSec(pace) {
  if (typeof pace === 'number') return pace * 60;
  const m = /^\s*(\d{1,2}):(\d{2})\s*$/.exec(String(pace));
  if (!m) return 300;
  return (+m[1]) * 60 + (+m[2]);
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
  S.map = L.map('map', { zoomControl: false, tap: true }).setView(
    [S.route.spectator.lat, S.route.spectator.lng], 15);
  L.control.zoom({ position: 'bottomright' }).addTo(S.map);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    maxZoom: 19, subdomains: 'abc', crossOrigin: true,
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(S.map);
  document.body.classList.toggle('tiles-dark', S.darkTiles !== false);
  $('#btnTiles').textContent = S.darkTiles !== false ? '🌙' : '☀️';

  S.layer = L.layerGroup().addTo(S.map);
  drawRoute();
  drawSpectator();
  redrawPassMarkers();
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

/** the "you'll see them here" landmarks, one per pass of the whole race */
function redrawPassMarkers() {
  if (S.passLayer) S.passLayer.remove();
  S.passLayer = L.layerGroup().addTo(S.layer);
  S.passMarks = [];
  allPasses().forEach(p => {
    const within = ((p.abs % S.route.lapMeters) + S.route.lapMeters) % S.route.lapMeters;
    const ll = pointAt(within);
    const m = L.marker(ll, {
      icon: L.divIcon({
        className: '', iconSize: [0, 0], iconAnchor: [0, 0],
        html: `<div class="bubble pass">
                 <span class="dot"></span>
                 <span class="lbl"><b class="bl">${(p.abs / 1000).toFixed(1)}k</b></span>
               </div>`
      })
    }).addTo(S.passLayer)
     .bindTooltip(`${(p.abs / 1000).toFixed(1)} km &middot; lap ${p.lap}`, { direction: 'top' });
    S.passMarks.push({ m, ll });
  });
}

/** Fan labels apart vertically so nothing ever hides behind anything else.
    items: [{ el, p:{x,y}, base, step, hx, hy }] — el gets `--dy` set. */
function spread(items) {
  const placed = [];
  items.forEach(it => {
    let dy = it.base, guard = 0;
    while (guard++ < 14 && placed.some(q =>
      Math.abs(q.x - it.p.x) < it.hx &&
      Math.abs((q.y - q.dy) - (it.p.y - dy)) < it.hy)) {
      dy += it.step;
    }
    placed.push({ x: it.p.x, y: it.p.y, dy });
    it.el.style.setProperty('--dy', dy + 'px');
  });
}

function drawSpectator() {
  const sp = S.route.spectator;
  if (S.specMarker) S.layer.removeLayer(S.specMarker);
  S.specMarker = L.marker([sp.lat, sp.lng], {
    icon: L.divIcon({
      className: '', iconSize: [30, 30], iconAnchor: [15, 15],
      html: '<div class="mepin">📍</div>'
    })
  }).addTo(S.layer).bindTooltip('you are here', { direction: 'top', offset: [0, -14] });
}

/* ── runner bubbles ────────────────────────────────────────── */
function runnerIcon(r) {
  // the pacer's name already carries its pace (Pacer45), so no second line
  return L.divIcon({
    className: '', iconSize: [0, 0], iconAnchor: [0, 0],
    html: `<div class="bubble ${r.pacer ? 'pacer' : ''}" style="--c:${r.color}">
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
  const dist = el / spk * 1000;               // metres covered
  const finished = dist >= total;
  const passes = allPasses();
  const next = passes.find(p => p.abs > dist) || null;
  const passedCount = passes.filter(p => p.abs <= dist).length;
  const eta = next ? (next.abs - dist) / 1000 * spk : Infinity;   // seconds
  return { dist: Math.min(dist, total), finished, next, eta, passedCount, spk, total };
}

/* ── render ────────────────────────────────────────────────── */
function render() {
  const el = elapsedSec();
  $('#raceClock').textContent = fmtClock(el);
  $('#raceState').textContent = !S.startMs ? 'ready'
    : (S.running ? `${S.speed}×` : 'paused');

  const rows = S.runners.map(r => ({ r, st: runnerState(r, el) }));
  rows.sort((a, b) => (a.st.next ? a.st.next.abs - a.st.dist : 1e9)
                    - (b.st.next ? b.st.next.abs - b.st.dist : 1e9));

  // ── map labels: landmarks first, then runners; one pass so nothing hides ──
  ensureMarkers();
  const pItems = [], rItems = [];
  S.passMarks.forEach(({ m, ll }) => {
    const bub = m.getElement() && m.getElement().firstElementChild;
    if (bub) pItems.push({ el: bub, p: S.map.latLngToLayerPoint(ll),
                           base: 10, step: 19, hx: 44, hy: 17 });
  });
  rows.forEach(({ r }) => {
    const st = runnerState(r, el);
    const lap = Math.min(Math.floor(st.dist / S.route.lapMeters), S.route.laps - 1);
    const within = st.finished ? S.route.lapMeters : st.dist - lap * S.route.lapMeters;
    const ll = pointAt(within);
    const m = S.markers[r.id];
    m.setLatLng(ll);
    const bub = m.getElement() && m.getElement().firstElementChild;
    if (bub) rItems.push({ el: bub, p: S.map.latLngToLayerPoint(ll),
                           base: 9, step: 36, hx: 62, hy: 32 });
  });
  spread(pItems.concat(rItems));

  // cards
  const host = $('#cards');
  host.innerHTML = rows.map(({ r, st }) => {
    if (st.next === null) {
      return `<div class="card done" style="--c:${r.color}">
        <div class="nm">${esc(r.name)}</div>
        <div class="big">✓</div>
        <div class="sub">finished ${(st.total / 1000).toFixed(1)} km</div>
      </div>`;
    }
    const close = st.eta <= 45;
    const km = st.next.abs - st.dist;
    return `<div class="card ${close ? 'now' : ''}" style="--c:${r.color}">
      <div class="nm">${esc(r.name)}${r.pacer ? ' <em>pacer</em>' : ''}</div>
      <div class="big">${fmtClock(st.eta)}</div>
      <div class="sub">in ${fmtDist(km)} · ${st.next.lap === 1 ? 'lap 1' : 'lap 2'}</div>
      <div class="meter"><i style="width:${Math.max(2, 100 - Math.min(100, st.eta / 8))}%"></i></div>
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
      <input class="rp" value="${esc(r.pace)}" data-i="${i}" data-k="pace" inputmode="numeric">
      <input type="color" class="rc" value="${r.color}" data-i="${i}" data-k="color">
      <button class="rdel" data-del="${i}" title="remove">✕</button>
    </div>`).join('');

  $$('#runnerList input').forEach(inp => inp.addEventListener('input', e => {
    const i = +e.target.dataset.i, k = e.target.dataset.k;
    S.runners[i][k] = e.target.value;
    if (k !== 'name') rebuild();
    else { rebuildMarkers(); render(); }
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
    const list = e.target.value.split(',').map(x => parseFloat(x.trim()) * 1000)
      .filter(x => !isNaN(x));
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
  drawSpectator();
  updatePanelInfo();
  render();
}

function setPassMeters(list) {
  const lm = S.route.lapMeters;
  S.route.passMeters = list.filter(x => x > 0 && x < lm).sort((a, b) => a - b);
  redrawPassMarkers();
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
