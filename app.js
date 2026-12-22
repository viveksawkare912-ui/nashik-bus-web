/* Nashik Bus — screens and map. Planning rules live in logic.js (window.NB), tested separately. */
(function () {
'use strict';
const NB = window.NB;
const API = 'https://nmpmlportalapi.amnex.com';
const OSRM = 'https://routing.openstreetmap.de';
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const hhmm = d => String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
const nowMin = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
const store = {
  get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch (e) { } },
  json(k, d) { try { const v = JSON.parse(localStorage.getItem(k) || 'null'); return v == null ? d : v; } catch (e) { return d; } }
};
const native = !!window.Android;

/* ---------- smart layer state (smart.js = window.NBS) ---------- */
const NBS = window.NBS;
const SHARED_URL = 'https://raw.githubusercontent.com/viveksawkare912-ui/nashik-bus-web/data/';
const dayNo = () => Math.floor((Date.now() + 5.5 * 3600e3) / 864e5);
const learnSt = NBS.age(store.json('nb_learn', null) || NBS.newStore(), dayNo());
const sharedC = store.json('nb_shared', null);
const ctx = { local: learnSt, shared: sharedC ? sharedC.v : null };
let net = window.NB_NET || null;
(() => { const n = store.json('nb_net', null); if (n && n.v && net && n.v.updated > net.updated) net = n.v; })();
let tripLog = store.json('nb_trips', []), walkS = store.json('nb_walk', []), walkStreak = 0, prevFix = null;
let saveT = null; const saveLearn = () => { clearTimeout(saveT); saveT = setTimeout(() => store.set('nb_learn', JSON.stringify(learnSt)), 1500); };
function applyWalk() { const v = NBS.walkSpeed(walkS); if (v) NB.WALK_M_PER_MIN = v; }
applyWalk();
/* shared delay stats from the GitHub robot (every 30 min there); fetched at most every 6 h, network weekly */
async function fetchShared() {
  if (!sharedC || Date.now() - sharedC.at > 6 * 3600e3) {
    try { const v = JSON.parse(await http('GET', SHARED_URL + 'stats.json', '', '', 20000)); if (v && v.h) { ctx.shared = v; store.set('nb_shared', JSON.stringify({ at: Date.now(), v })); } } catch (e) { }
  }
  const nc = store.json('nb_net_at', 0);
  if (Date.now() - nc > 7 * 864e5) {
    try { const v = JSON.parse(await http('GET', SHARED_URL + 'network.json', '', '', 20000)); store.set('nb_net_at', String(Date.now())); if (v && v.routes && (!net || v.updated > net.updated)) { net = v; store.set('nb_net', JSON.stringify({ v })); } } catch (e) { }
  }
}

/* icons (inline SVG, no image files) */
const I = {
  walk: '<svg viewBox="0 0 24 24"><circle cx="13" cy="4" r="2"/><path d="m9 22 2-7 3 3v6M7 12l3-4 4 1 3 4M10 8l-2 6"/></svg>',
  bus: '<svg viewBox="0 0 24 24"><rect x="5" y="3" width="14" height="15" rx="3"/><path d="M5 11h14M8 18v3M16 18v3"/></svg>',
  chev: '<svg viewBox="0 0 24 24" class="sep"><path d="m9 6 6 6-6 6"/></svg>',
  stop: '<svg viewBox="0 0 24 24"><path d="M8 21V4h9l-2 4 2 4H8"/></svg>',
  pin: '<svg viewBox="0 0 24 24"><path d="M12 21s-7-6-7-11a7 7 0 0 1 14 0c0 5-7 11-7 11z"/><circle cx="12" cy="10" r="2.5"/></svg>',
  recent: '<svg viewBox="0 0 24 24"><path d="M3 12a9 9 0 1 0 3-6.7L3 8M3 3v5h5M12 7v5l3 2"/></svg>',
  me: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="3"/><circle cx="12" cy="12" r="8"/></svg>',
  nav: '<svg viewBox="0 0 24 24"><path d="M12 2 4 20l8-4 8 4z"/></svg>',
  map: '<svg viewBox="0 0 24 24"><path d="M9 4 3 6v14l6-2 6 2 6-2V4l-6 2zM9 4v14M15 6v14"/></svg>',
  check: '<svg viewBox="0 0 24 24"><path d="m5 12 5 5L20 7"/></svg>'
};

/* ---------- small UI helpers ---------- */
function toast(t) { const el = $('toast'); el.textContent = t; el.style.display = 'block'; clearTimeout(toast.h); toast.h = setTimeout(() => el.style.display = 'none', 3200); }
window.nbToast = toast;
function bigAlert(t) {
  const el = $('alert'); el.textContent = t; el.style.display = 'block';
  try { navigator.vibrate && navigator.vibrate([400, 200, 400, 200, 600]); } catch (e) { }
  clearTimeout(bigAlert.h); bigAlert.h = setTimeout(() => el.style.display = 'none', 9000);
}
$('alert').onclick = () => $('alert').style.display = 'none';
const setHTML = (el, html) => { if (el._h !== html) { el._h = html; el.innerHTML = html; } }; // skip identical redraws

/* ---------- network: native bridge in the app, fetch in a browser ---------- */
const waiting = new Map(); let seq = 0;
window.nbHttp = (id, status, text) => { const w = waiting.get(id); if (!w) return; waiting.delete(id); w(status, text); };
function http(method, url, body, type, ms) {
  ms = ms || 15000;
  if (native) {
    return new Promise((resolve, reject) => {
      const id = 'r' + (++seq);
      const t = setTimeout(() => { waiting.delete(id); reject(new Error('timed out')); }, ms + 2000);
      waiting.set(id, (status, text) => { clearTimeout(t); if (status >= 200 && status < 300) resolve(text); else reject(new Error(status ? 'Server said ' + status : (text || 'No internet'))); });
      window.Android.http(id, method, url, body || '', type || '', ms);
    });
  }
  const opt = { method, body: method === 'POST' ? (body || '') : undefined, headers: type ? { 'Content-Type': type } : undefined };
  const c = new AbortController(); opt.signal = c.signal; const tm = setTimeout(() => c.abort(), ms);
  return fetch(url, opt).then(r => { clearTimeout(tm); if (!r.ok) throw new Error('Server said ' + r.status); return r.text(); });
}
const api = async (path, body, ms) => NB.unwrap(await http('POST', API + path, body === undefined ? '' : JSON.stringify(body), body === undefined ? '' : 'application/json', ms));
const apiGet = async (path, ms) => NB.unwrap(await http('GET', API + path, '', '', ms));

/* ---------- street routing (OpenStreetMap, free, no key) ---------- */
const routeCache = new Map();
const ll2 = p => `${(+p.lng).toFixed(5)},${(+p.lat).toFixed(5)}`;
function hash(s) { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); }
async function walkTable(p, list) {
  if (!list.length) return;
  const coords = [ll2(p), ...list.map(x => ll2({ lat: x.s.latitude, lng: x.s.longitude }))].join(';');
  try {
    const j = JSON.parse(await http('GET', `${OSRM}/routed-foot/table/v1/foot/${coords}?sources=0&annotations=distance,duration`, '', '', 6000));
    if (j.code !== 'Ok') return;
    list.forEach((x, i) => { const d = j.distances[0][i + 1], t = j.durations[0][i + 1]; if (d != null && t != null) { x.d = d; x.wmin = Math.max(1, Math.ceil(NBS.walkSpeed(walkS) ? d / NB.WALK_M_PER_MIN : t / 60)); } });
  } catch (e) { /* keep straight-line estimate */ }
}
/* road/walk path; bus paths are also kept on the phone for a week (they don't change) */
async function streetPath(points, mode) {
  const key = mode + ':' + points.map(ll2).join(';');
  if (routeCache.has(key)) return routeCache.get(key);
  const pkey = mode === 'car' ? 'nb_path_' + hash(key) : null;
  if (pkey) { const c = store.json(pkey, null); if (c && Date.now() - c.at < 7 * 864e5) { routeCache.set(key, c.r); return c.r; } }
  const prof = mode === 'foot' ? 'routed-foot/route/v1/foot' : 'routed-car/route/v1/driving';
  const out = { pts: [], d: 0, min: 0 };
  for (let i = 0; i < points.length - 1; i += 24) {
    const chunk = points.slice(i, i + 25);
    if (chunk.length < 2) break;
    const j = JSON.parse(await http('GET', `${OSRM}/${prof}/${chunk.map(ll2).join(';')}?overview=full&geometries=geojson`, '', '', 8000));
    if (j.code !== 'Ok' || !j.routes || !j.routes[0]) throw new Error('no route');
    const r = j.routes[0];
    out.pts.push(...r.geometry.coordinates.map(c => [+c[1].toFixed(5), +c[0].toFixed(5)]));
    out.d += r.distance; out.min += r.duration / 60;
  }
  out.min = Math.max(1, Math.ceil(out.min));
  routeCache.set(key, out);
  if (pkey) store.set(pkey, JSON.stringify({ at: Date.now(), r: out }));
  return out;
}

/* ---------- map (canvas renderer: hundreds of dots stay smooth) ---------- */
const map = L.map('map', { zoomControl: false, attributionControl: true, preferCanvas: true }).setView([19.997, 73.79], 13);
L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors', keepBuffer: 3 }).addTo(map);
map.attributionControl.setPrefix(false);
const layers = {};
function setLayer(k, layer) { if (layers[k]) map.removeLayer(layers[k]); layers[k] = layer || null; if (layer) layer.addTo(map); }
const sheetH = () => $('sheet').getBoundingClientRect().height;
const topH = () => { const el = curTrip ? $('tbar') : $('top'); return el.getBoundingClientRect().bottom || 120; };
function fitPts(pts, maxZoom) {
  pts = pts.filter(Boolean); if (!pts.length) return;
  if (pts.length === 1) { map.setView(pts[0], maxZoom || 16); return; }
  map.fitBounds(pts, { paddingTopLeft: [70, topH() + 16], paddingBottomRight: [70, sheetH() + 24], maxZoom: maxZoom || 16 });
}

/* ---------- bottom sheet: drag the handle or the title ---------- */
function sheet(size) {
  const s = $('sheet'); s.classList.remove('big', 'small'); if (size) s.classList.add(size);
  setTimeout(() => { $('fab').style.bottom = (sheetH() + 14) + 'px'; map.invalidateSize(); }, 240);
}
(function dragSheet() {
  const el = $('sheet');
  let y0 = null, h0 = 0, moved = false;
  const cycle = () => sheet(el.classList.contains('big') ? 'small' : el.classList.contains('small') ? '' : 'big');
  for (const g of [$('grab'), $('shead')]) {
    g.addEventListener('pointerdown', e => { y0 = e.clientY; h0 = el.getBoundingClientRect().height; moved = false; el.style.transition = 'none'; try { g.setPointerCapture(e.pointerId); } catch (x) { } });
    g.addEventListener('pointermove', e => {
      if (y0 == null) return;
      const dy = y0 - e.clientY; if (Math.abs(dy) > 6) moved = true;
      el.style.height = Math.min(innerHeight * 0.86, Math.max(110, h0 + dy)) + 'px';
      $('fab').style.bottom = (el.getBoundingClientRect().height + 14) + 'px';
    });
    const end = () => {
      if (y0 == null) return;
      y0 = null; el.style.transition = '';
      if (!moved) { el.style.height = ''; cycle(); return; }
      const h = el.getBoundingClientRect().height, snaps = [[132, 'small'], [innerHeight * 0.36, ''], [innerHeight * 0.74, 'big']];
      const best = snaps.reduce((a, b) => Math.abs(b[0] - h) < Math.abs(a[0] - h) ? b : a);
      el.style.height = ''; sheet(best[1]);
    };
    g.addEventListener('pointerup', end); g.addEventListener('pointercancel', end);
  }
})();
function head(title, sub) { setHTML($('stitle'), esc(title)); setHTML($('ssub'), sub || ''); }
function view(name) { for (const v of ['home', 'results', 'tripv']) $(v).style.display = v === name ? '' : 'none'; $('sbody').scrollTop = 0; }

/* ---------- my position ---------- */
let me = null, locAsked = false, centeredOnMe = false; const meListeners = new Set();
window.nbLoc = (lat, lng, acc) => {
  me = { lat, lng, acc, at: Date.now() };
  // learn your walking pace: 3 walking-speed readings in a row (not on a bus)
  if (!(curTrip && curTrip.riding)) {
    const v = NBS.walkSample(prevFix, me);
    if (v) { walkStreak++; if (walkStreak >= 3) { walkS.push(Math.round(v)); if (walkS.length > 300) walkS.shift(); if (walkS.length % 10 === 0) { store.set('nb_walk', JSON.stringify(walkS)); applyWalk(); } } }
    else if (prevFix && me.at - prevFix.at < 40000) walkStreak = 0;
  }
  prevFix = me;
  drawMe();
  if (!centeredOnMe && !curTrip) { centeredOnMe = true; if (!rows.length) map.setView([lat, lng], 16); if (!pt.from) setPoint('from', myPoint()); renderHome(); }
  meListeners.forEach(f => { try { f(me); } catch (e) { } });
};
window.nbLocOff = () => toast('Location is off. Turn it on in quick settings.');
window.nbLocPermission = ok => { if (!ok) toast('Location permission not given. You can allow it in the app settings.'); };
function startLocation() {
  locAsked = true;
  if (native) { window.Android.startLocation(); return; }
  if (!navigator.geolocation || startLocation.w != null) return;
  startLocation.w = navigator.geolocation.watchPosition(p => window.nbLoc(p.coords.latitude, p.coords.longitude, p.coords.accuracy), e => toast('Could not get your location: ' + e.message), { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
}
function onMe(f) { meListeners.add(f); if (me) f(me); return () => meListeners.delete(f); }
function drawMe() {
  if (!me) return;
  if (!layers.me) {
    layers.acc = L.circle([me.lat, me.lng], { radius: me.acc || 30, color: '#1a73e8', weight: 1, fillOpacity: .1, interactive: false }).addTo(map);
    layers.me = L.marker([me.lat, me.lng], { icon: L.divIcon({ className: '', html: '<div class="meic"></div>', iconSize: [18, 18], iconAnchor: [9, 9] }), zIndexOffset: 1100, interactive: false }).addTo(map);
  } else { layers.me.setLatLng([me.lat, me.lng]); layers.acc.setLatLng([me.lat, me.lng]).setRadius(me.acc || 30); }
}
$('fitMe').onclick = () => { startLocation(); if (me) map.setView([me.lat, me.lng], 17); else toast('Waiting for your position…'); };

/* pause live polling while the app is in the background (battery + data) */
let hidden = false;
document.addEventListener('visibilitychange', () => { hidden = document.hidden; if (!hidden) wake(); });
window.nbResume = () => { hidden = false; wake(); };
function wake() { if (locAsked) startLocation(); if (curTrip) loadTrip(true); else if (rows.length && !searching) render(lastT, true); }

/* ---------- stops: bundled snapshot instantly, live list refreshed daily ---------- */
let stops = [], byName = new Map();
function useStops(list) {
  stops = list.map(s => Array.isArray(s) ? { stationid: s[0], stationname: s[1], latitude: s[2], longitude: s[3] } : { stationid: s.stationid, stationname: s.stationname, latitude: s.latitude, longitude: s.longitude })
    .filter(s => s.stationname && s.latitude);
  byName = new Map();
  stops.forEach(s => { s.n = NB.norm(s.stationname); if (!byName.has(s.n)) byName.set(s.n, s); });
}
async function loadStops() {
  const cached = store.json('nb_stops', null);
  useStops(cached && cached.list && cached.list.length ? cached.list : (window.NB_STOPS || []));
  ready();
  if (cached && Date.now() - cached.at < 864e5) return;
  try {
    const list = await api('/ListofLocations/GetLocations_V1', { lan: 'en' }, 20000);
    if (!Array.isArray(list) || !list.length) return;
    useStops(list);
    store.set('nb_stops', JSON.stringify({ at: Date.now(), list: stops.map(s => [s.stationid, s.stationname.trim(), s.latitude, s.longitude]) }));
  } catch (e) { /* the saved list keeps working offline */ }
}
function ready() { restore(); renderHome(); showNearStops(); fetchShared().then(() => { if (!curTrip && !rows.length && !searching) { $('home')._h = ''; renderHome(); } }); }

/* stops in view as yellow dots (zoom 15+) */
function showNearStops() {
  if (curTrip || !stops.length || map.getZoom() < 15) { setLayer('near', null); return; }
  const b = map.getBounds().pad(0.15), seen = new Set(), g = L.layerGroup();
  for (const s of stops) {
    if (!b.contains([+s.latitude, +s.longitude])) continue;
    const k = s.n + Math.round(+s.latitude * 3000); if (seen.has(k)) continue; seen.add(k);
    L.circleMarker([+s.latitude, +s.longitude], { radius: 6, color: '#101418', weight: 2, fillColor: '#ffd84a', fillOpacity: 1 })
      .bindPopup(() => stopPopup(s)).addTo(g);
    if (seen.size > 200) break;
  }
  setLayer('near', g);
}
function stopPopup(s) {
  const el = document.createElement('div');
  el.innerHTML = `<b>${esc(s.stationname.trim())}</b><br><button class="pri" data-a="to">Go here</button><button data-a="from">Start here</button>`;
  el.onclick = e => { const a = e.target.dataset.a; if (!a) return; setPoint(a, stopPoint(s)); map.closePopup(); maybeSearch(); };
  return el;
}
let moveT; map.on('moveend', () => { clearTimeout(moveT); moveT = setTimeout(() => { if (!curTrip) showNearStops(); }, 120); });
map.on('contextmenu', e => {
  if (curTrip) return;
  const el = document.createElement('div');
  el.innerHTML = `<b>Dropped pin</b><br><button class="pri" data-a="to">Go here</button><button data-a="from">Start here</button>`;
  el.onclick = ev => { const a = ev.target.dataset.a; if (!a) return; setPoint(a, { lat: e.latlng.lat, lng: e.latlng.lng, name: 'Dropped pin', sub: `${e.latlng.lat.toFixed(4)}, ${e.latlng.lng.toFixed(4)}` }); map.closePopup(); maybeSearch(); };
  L.popup().setLatLng(e.latlng).setContent(el).openOn(map);
});

/* ---------- from / to ---------- */
const pt = { from: null, to: null };
const stopPoint = s => ({ lat: +s.latitude, lng: +s.longitude, name: s.stationname.trim(), stop: s.stationid });
const myPoint = () => me ? { lat: me.lat, lng: me.lng, name: 'Your location', live: true } : null;
function setPoint(which, p) {
  pt[which] = p;
  $(which).value = p ? (p.live ? '' : p.name) : '';
  if (p && !p.live) store.set('nb_' + which, JSON.stringify(p));
  if (which === 'to') setLayer('dest', p ? L.marker([p.lat, p.lng], { icon: L.divIcon({ className: '', html: '<div class="destic"></div>', iconSize: [24, 24], iconAnchor: [12, 24] }) }) : null);
}
const recents = () => store.json('nb_recent', []);
function remember(p) {
  if (!p || p.live) return;
  store.set('nb_recent', JSON.stringify([p, ...recents().filter(x => x.name !== p.name)].slice(0, 8)));
}
function restore() {
  const to = store.json('nb_to', null); if (to && !pt.to) setPoint('to', to);
  useMyLocation(true);
}
function useMyLocation(quiet) {
  startLocation();
  if (me) { setPoint('from', myPoint()); return; }
  const off = onMe(p => { off(); if (!pt.from || pt.from.live) setPoint('from', myPoint()); });
  if (!quiet) toast('Finding your location…');
}
$('gps').onclick = () => { useMyLocation(); closeSug(); };
$('swap').onclick = () => {
  const a = pt.from && pt.from.live ? null : pt.from, b = pt.to;
  if (!b) return;
  setPoint('from', b);
  if (a) setPoint('to', a); else { setPoint('to', null); toast('Now choose where to'); $('to').focus(); return; }
  maybeSearch();
};
function maybeSearch() { if ((pt.from || me) && pt.to) search(); }

/* time / walk / link chips */
let timeTouched = false;
$('time').addEventListener('change', () => {
  timeTouched = !!$('time').value;
  $('timeTxt').textContent = timeTouched ? 'Leave ' + $('time').value : 'Leave now';
  maybeSearch();
});
$('walkPill').onclick = () => $('walkWrap').classList.toggle('on');
$('walk').oninput = () => { const t = (+$('walk').value / 1000).toFixed(1) + ' km'; $('walkv').textContent = t; $('walkTxt').textContent = 'Walk ≤ ' + t; };
$('walk').onchange = () => maybeSearch();
$('linkPill').onclick = () => openSug('link');

/* ---------- suggestions (replaces the slow 1,169-item dropdown) ---------- */
let sugFor = null, geoT = null; const geoCache = new Map();
function closeSug() { $('sug').classList.remove('on'); $('sug').innerHTML = ''; sugFor = null; }
function sugItem(kind, title, sub, data) {
  const ic = kind === 'stop' ? I.stop : kind === 'me' ? I.me : kind === 'recent' ? I.recent : kind === 'link' ? I.map : I.pin;
  return `<button class="si" data-p="${esc(JSON.stringify(data))}"><span class="ic ${kind}">${ic}</span><span><b>${esc(title)}</b>${sub ? `<small>${esc(sub)}</small>` : ''}</span></button>`;
}
function openSug(which) {
  sugFor = which;
  const box = $('sug');
  if (which === 'link') {
    box.innerHTML = `<div class="sh">Paste a Google Maps place or route link</div><div style="display:flex;gap:8px;padding:6px 12px 10px"><input id="gmurl" style="flex:1;height:42px;border:0;border-radius:10px;background:var(--soft);padding:0 12px;font-size:16px" placeholder="https://www.google.com/maps/…"><button class="pill" id="gmgo">Use</button></div><div class="sh" style="font-weight:500">Tip: in Google Maps tap Share → Nashik Bus.</div>`;
    box.classList.add('on'); $('gmurl').focus();
    $('gmgo').onclick = () => { const u = $('gmurl').value.trim(); if (u) { closeSug(); useMapsLink(u); } };
    return;
  }
  updateSug();
}
function updateSug() {
  const which = sugFor; if (!which || which === 'link') return;
  const q = $(which).value.trim(), box = $('sug');
  let html = '';
  if (!q) {
    if (me) html += sugItem('me', 'Your location', 'Current GPS position', { me: 1 });
    const r = recents();
    if (r.length) html += '<div class="sh">Recent</div>' + r.slice(0, 6).map(p => sugItem('recent', p.name, p.sub || (p.stop ? 'Bus stop' : ''), p)).join('');
    if (me) {
      const seen = new Set(), top = [];
      for (const x of stops.map(s => ({ s, d: NB.dist(me.lat, me.lng, +s.latitude, +s.longitude) })).sort((a, b) => a.d - b.d)) { if (seen.has(x.s.n)) continue; seen.add(x.s.n); top.push(x); if (top.length === 3) break; }
      html += '<div class="sh">Stops near you</div>' + top.map(x => sugItem('stop', x.s.stationname.trim(), NB.km(x.d) + ' away', stopPoint(x.s))).join('');
    }
  } else {
    const n = NB.norm(q), hits = [], seen = new Set();
    for (const s of stops) { if (seen.has(s.n)) continue; const i = s.n.indexOf(n); if (i < 0) continue; seen.add(s.n); hits.push({ s, r: i === 0 ? 0 : 1 }); }
    hits.sort((a, b) => a.r - b.r || a.s.n.length - b.s.n.length);
    const c = NB.parseCoords(q);
    if (c) html += sugItem('pin', 'Pin ' + c.lat.toFixed(4) + ', ' + c.lng.toFixed(4), 'Coordinates', { lat: c.lat, lng: c.lng, name: 'Pin ' + c.lat.toFixed(4) + ', ' + c.lng.toFixed(4) });
    if (/google\.|goo\.gl/.test(q)) html += sugItem('link', 'Use this Google Maps link', '', { link: q });
    if (hits.length) html += '<div class="sh">Bus stops</div>' + hits.slice(0, 5).map(h => sugItem('stop', h.s.stationname.trim(), me ? NB.km(NB.dist(me.lat, me.lng, +h.s.latitude, +h.s.longitude)) + ' away' : 'Bus stop', stopPoint(h.s))).join('');
    const g = geoCache.get(n);
    if (g && g.length) html += '<div class="sh">Places</div>' + g.map(p => sugItem('pin', p.name, p.sub, p)).join('');
    else if (!g && q.length >= 3 && !c && !/google\.|goo\.gl/.test(q)) {
      html += '<div class="sh">Places</div><div class="note" style="padding:4px 16px">Searching…</div>';
      clearTimeout(geoT);
      geoT = setTimeout(() => geocode(q).then(r => { geoCache.set(n, r); if (sugFor && sugFor !== 'link' && NB.norm($(sugFor).value) === n) updateSug(); }).catch(() => { geoCache.set(n, []); }), 350);
    }
    if (!html) html = '<div class="note" style="padding:8px 16px">No match. Try a landmark or area name.</div>';
  }
  box.innerHTML = html; box.classList.add('on');
}
$('sug').addEventListener('click', e => {
  const b = e.target.closest('.si'); if (!b) return;
  const p = JSON.parse(b.dataset.p), which = sugFor;
  closeSug(); document.activeElement && document.activeElement.blur && document.activeElement.blur();
  if (p.link) { useMapsLink(p.link); return; }
  if (p.me) { if (which === 'to') { toast('Pick a destination other than your location'); return; } useMyLocation(); maybeSearch(); return; }
  setPoint(which, { lat: p.lat, lng: p.lng, name: p.name, sub: p.sub, stop: p.stop });
  if (which === 'from' && !pt.to) { $('to').focus(); return; }
  maybeSearch();
});
for (const w of ['from', 'to']) {
  $(w).addEventListener('focus', () => { sugFor = w; updateSug(); });
  $(w).addEventListener('input', () => { pt[w] = w === 'from' && !$(w).value ? myPoint() : null; updateSug(); });
  $(w).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); const f = $('sug').querySelector('.si'); if (f) f.click(); } });
}
map.on('click', () => { if (sugFor) { closeSug(); document.activeElement && document.activeElement.blur && document.activeElement.blur(); } });

/* OpenStreetMap's place search allows at most 1 request a second: space them out */
let geoNext = 0;
async function geocode(q) {
  const wait = geoNext - Date.now(); geoNext = Math.max(Date.now(), geoNext) + 1100;
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  const u = `https://nominatim.openstreetmap.org/search?format=json&limit=5&countrycodes=in&viewbox=73.60,20.15,74.05,19.80&bounded=1&accept-language=en&q=${encodeURIComponent(q)}`;
  const j = JSON.parse(await http('GET', u, '', '', 10000));
  return j.map(x => ({ lat: +x.lat, lng: +x.lon, name: x.name || x.display_name.split(',')[0], sub: x.display_name.split(',').slice(1, 3).join(',').trim() }));
}

/* ---------- Google Maps links (pasted or shared) ---------- */
async function useMapsLink(u) {
  const { coords, names, short } = NB.parseGmaps(u);
  if (short) { toast('Short link: open it in Chrome, copy the long address, and paste that.'); return; }
  const ends = [];
  if (coords.length >= 2) ends.push(coords[0], coords[coords.length - 1]);
  else if (coords.length === 1 && names.length < 2) ends.push(null, coords[0]);
  if (!ends.length && names.length) {
    const pick = names.length >= 2 ? [names[0], names[names.length - 1]] : [null, names[0]];
    for (const n of pick) {
      if (!n || /^my location$/i.test(n)) { ends.push(null); continue; }
      const c = NB.parseCoords(n); if (c) { ends.push(c); continue; }
      const g = await geocode(n).catch(() => []);
      ends.push(g[0] ? { lat: g[0].lat, lng: g[0].lng, name: n.split(',')[0] } : null);
    }
  }
  const nm = (x, i) => x.name || (names[i === 0 ? 0 : names.length - 1] || '').split(',')[0] || 'Pinned place';
  if (!ends[0] && !ends[1]) { toast('Could not find places in that link'); return; }
  if (ends[0]) setPoint('from', { lat: ends[0].lat, lng: ends[0].lng, name: nm(ends[0], 0) }); else useMyLocation(true);
  if (ends[1]) setPoint('to', { lat: ends[1].lat, lng: ends[1].lng, name: nm(ends[1], 1) });
  if (ends[0] || me) search(); else { const off = onMe(() => { off(); search(); }); toast('Finding your location…'); }
}
window.nbShared = text => { closeTrip(); closeSug(); useMapsLink(text); };

/* ---------- home sheet ---------- */
function renderHome() {
  if (curTrip || rows.length || searching) return;
  view('home');
  head('Where to?', me ? 'Pick a recent place or a nearby stop, or long-press the map' : 'Finding your location…');
  let h = '';
  const u = NBS.usual(tripLog, me, Date.now())[0];
  if (u) h += `<button class="usual" data-usual><span class="ic">${I.recent}</span><span><small>Your usual trip around now</small><b>To ${esc(u.to.name)}</b></span><span class="gob">Go ${I.chev}</span></button>`;
  const r = recents();
  if (r.length) h += '<div class="sect">Recent</div>' + r.slice(0, 4).map((p, i) => `<button class="row" data-rec="${i}"><span class="ic">${I.recent}</span><span><b>${esc(p.name)}</b><small>${esc(p.sub || (p.stop ? 'Bus stop' : 'Place'))}</small></span><span class="d">${me ? NB.km(NB.dist(me.lat, me.lng, p.lat, p.lng)) : ''}</span></button>`).join('');
  if (me && stops.length) {
    const seen = new Set(), top = [];
    for (const x of stops.map(s => ({ s, d: NB.dist(me.lat, me.lng, +s.latitude, +s.longitude) })).sort((a, b) => a.d - b.d)) { if (seen.has(x.s.n)) continue; seen.add(x.s.n); top.push(x); if (top.length === 4) break; }
    h += '<div class="sect">Bus stops near you</div>' + top.map(x => `<button class="row" data-near="${x.s.stationid}"><span class="ic stop">${I.stop}</span><span><b>${esc(x.s.stationname.trim())}</b><small>about ${NB.walkMin(x.d)} min walk</small></span><span class="d">${NB.km(x.d)}</span></button>`).join('');
  }
  if (!h) h = '<div class="note">Type where you want to go above, or long-press anywhere on the map.</div>';
  const nL = Object.keys(learnSt.h).length, sh = ctx.shared;
  h += `<p class="note learn">${I.spark || ''}Smart timing: learned from ${nL ? nL + ' stop/time patterns on this phone' : 'your trips as you use it'}${sh && sh.updated ? ` + ${sh.trips ? sh.trips.toLocaleString() + ' ' : ''}trips measured by the shared robot (updated ${esc(String(sh.updated).slice(5, 16).replace('T', ' '))})` : ''}.</p>`;
  h += '<p class="note legal">Unofficial app, not made by or linked to Citilinc / NMPML. Times are estimates and can be wrong: check at the stop. <button class="lnk" data-about>About &amp; privacy</button></p>';
  setHTML($('home'), h);
}
$('home').addEventListener('click', e => {
  if (e.target.closest('[data-usual]')) { const u = NBS.usual(tripLog, me, Date.now())[0]; if (u) { setPoint('to', u.to); maybeSearch(); } return; }
  const r = e.target.closest('[data-rec]'); if (r) { const p = recents()[+r.dataset.rec]; if (p) { setPoint('to', p); maybeSearch(); } return; }
  if (e.target.closest('[data-about]')) { showAbout(); return; }
  const n = e.target.closest('[data-near]'); if (n) { const s = stops.find(x => String(x.stationid) === n.dataset.near); if (s) { map.setView([+s.latitude, +s.longitude], 17); L.popup().setLatLng([+s.latitude, +s.longitude]).setContent(stopPopup(s)).openOn(map); } }
});

/* ---------- search ---------- */
const cache = new Map(); let searchId = 0, searching = false, found = [], rows = [], raw = [], rawT0 = 0, lastT = '';
function rebuild() {
  found = [];
  for (const it of raw) {
    const o = NB.toOption(it.r, it.x, it.y, rawT0); if (!o) continue;
    if (o.live) { const c = tripCache.get(o.legs[0].TripID); if (c) { NB.applyTrip(o, c.v, nowMin()); o.checked = true; if (o.gone || o.leave < rawT0 - 1) continue; } }
    NBS.enrich(o, timeTouched ? rawT0 : Math.max(rawT0, nowMin()), ctx);
    found.push(o);
  }
}
function card(o, i) {
  const rn = l => esc(NB.route(l.RouteNo));
  const strip = [];
  if (o.x.d > 40) strip.push(`<span class="w">${I.walk}${o.wA}</span>`);
  o.legs.forEach(l => strip.push(`<span class="rt">${I.bus}${rn(l)}</span>`));
  if (o.y.d > 40) strip.push(`<span class="w">${I.walk}${o.wB}</span>`);
  const lv = o.leaveSafe != null ? Math.min(o.leave + 15, o.leaveSafe) : o.leave; // leave early enough to catch it 9 times in 10
  const inMin = lv - nowMin();
  const go = timeTouched || inMin > 60 ? `<span class="go">Leave ${NB.fmt(lv)}</span>` : inMin <= 0 ? '<span class="go soon">Leave now</span>' : `<span class="go${inMin <= 3 ? ' soon' : ''}">Leave in ${inMin} min</span>`;
  const pc = o.p != null ? Math.round(o.p * 100) : null;
  const badges = [i === 0 ? '<span class="badge best">Best</span>' : '', o.smart ? '<span class="badge smart">Smart route</span>' : '',
    pc != null ? `<span class="badge p ${pc >= 85 ? 'hi' : pc >= 60 ? 'mid' : 'lo'}">${pc}% catch</span>` : '',
    o.ghost ? `<span class="badge late">Skipped ${o.ghost}% of days</span>` : '', o.detour ? '<span class="badge late">Long way round</span>' : '', o.live ? '<span class="badge live">Live</span>' : '', o.late ? `<span class="badge late">${o.late} min late</span>` : '', o.early ? `<span class="badge early">${o.early} min early</span>` : ''].join('');
  const s1 = NB.clean(o.legs[0].fromstationname) || o.x.s.stationname.trim();
  return `<li class="card${i === 0 ? ' best' : ''}" data-i="${i}">
    <div class="c1"><span class="times">${NB.fmt(lv)}<i>→</i>${o.predArr ? '~' : ''}${NB.fmt(o.arrive)}</span><span class="dur">${o.arrive - lv} min</span></div>
    <div class="strip">${strip.join(I.chev)}</div>
    <div class="c3">${go}${badges}${o.km ? `<span>${(+o.km).toFixed(1)} km by bus</span>` : ''}${o.fare ? `<span>₹${o.fare}</span>` : ''}${o.legs.length > 1 ? `<span>1 change · ${o.gap} min</span>` : ''}</div>
    <div class="from">${o.x.d > 40 ? `Walk ${NB.km(o.x.d)} to ` : 'Board at '}<b>${esc(s1)}</b> · bus ${NB.fmt(o.dep)}${o.busAt != null && !o.checked && o.busAt !== o.dep ? ` (expect ~${NB.fmt(o.busAt)})` : ''}${o.usual ? ` · ${esc(o.usual)}` : ''}${o.lastAt ? ` · now near ${esc(o.lastAt)}` : ''}</div>${o.legs[1] && o.legs[1].walkM ? `<div class="from">Change: walk ${NB.km(o.legs[1].walkM)} from <b>${esc(NB.clean(o.legs[0].HaltStationName))}</b> to <b>${esc(NB.clean(o.legs[1].fromstationname))}</b></div>` : ''}
  </li>`;
}
function render(t, final, done, total) {
  rebuild();
  rows = NB.rank(found, 15);
  head('Buses to ' + (pt.to ? pt.to.name : 'destination'), `${timeTouched ? 'Leaving ' + esc(t) : 'Leaving now'} · from ${esc(pt.from ? (pt.from.live ? 'your location' : pt.from.name) : 'your location')}`);
  const prog = final ? '' : `Checking nearby stops… ${done}/${total}`;
  const far = me && pt.from && !pt.from.live && NB.dist(me.lat, me.lng, pt.from.lat, pt.from.lng) > 300 ? `<div class="note you">You're ${NB.km(NB.dist(me.lat, me.lng, pt.from.lat, pt.from.lng))} from ${esc(pt.from.name)}. Tap ◎ to start from where you are.</div>` : '';
  // short trips: say so when simply walking is about as quick as the bus (or there's only a detour)
  let walkIt = '';
  if (pt.from && pt.to) {
    const dw = NB.dist(pt.from.lat, pt.from.lng, pt.to.lat, pt.to.lng), wm = NB.walkMin(dw);
    const busMin = rows.length ? rows[0].arrive - rawT0 : Infinity;
    if (wm <= 45 && (wm <= busMin + 5 || rows.every(o => o.detour)) && (final || rows.length))
      walkIt = `<div class="note walkit"><b>Walking is ${wm <= busMin ? 'quicker' : 'about as quick'}: ${wm} min</b> (${NB.km(dw * NB.DETOUR)} by street)${rows.length && rows.every(o => o.detour) ? '. The buses here go the long way round.' : '.'} <button class="lnk" data-walkit>Walk there</button></div>`;
  }
  if (!rows.length) {
    setHTML($('status'), (final ? `<span class="err">No buses found after ${esc(t)} within ${NB.km(+$('walk').value)} walking.</span> Try a later time or a longer walk.${far}` : prog + far) + walkIt);
    setHTML($('res'), final ? '' : '<li class="sk"></li><li class="sk"></li><li class="sk"></li>');
    return;
  }
  setHTML($('status'), walkIt + prog + far);
  setHTML($('res'), rows.map(card).join(''));
}
$('status').addEventListener('click', e => {
  if (e.target.closest('[data-walkit]') && pt.from && pt.to) openUrl(`https://www.google.com/maps/dir/?api=1&origin=${pt.from.lat},${pt.from.lng}&destination=${pt.to.lat},${pt.to.lng}&travelmode=walking`);
});
$('res').addEventListener('click', e => { const li = e.target.closest('.card'); if (li) openTrip(rows[+li.dataset.i]); });
setInterval(() => { if (!hidden && !curTrip && rows.length && !searching) render(lastT, true); }, 30000); // keeps "Leave in N min" honest

async function search() {
  const id = ++searchId;
  closeTrip(); closeSug();
  if (!pt.from || pt.from.live) { if (me) setPoint('from', myPoint()); else { toast('Waiting for your location, or type a start'); return; } }
  const a = pt.from, b = pt.to; if (!b) return;
  remember(b);
  if (!timeTouched) { NBS.logTrip(tripLog, me || a, b, Date.now()); store.set('nb_trips', JSON.stringify(tripLog)); }
  raw = []; found = []; rows = []; searching = true;
  view('results'); sheet('');
  if (!timeTouched) $('time').value = hhmm(new Date()); // "now" means now, not when the app was opened
  const t = $('time').value || hhmm(new Date()); const t0 = NB.mins(t); lastT = t; rawT0 = t0;
  render(t, false, 0, 1);
  fitPts([[a.lat, a.lng], [b.lat, b.lng]], 15);
  const maxW = +$('walk').value;
  const A = NB.nearAreas(stops, a, maxW, 5), B = NB.nearAreas(stops, b, maxW, 5);
  if (!A.length || !B.length) { searching = false; setHTML($('res'), ''); setHTML($('status'), `<span class="err">No bus stop within ${NB.km(maxW)} of ${!A.length ? 'your start' : 'your destination'}.</span> Increase the walking distance.`); return; }
  const pairs = []; for (const x of A) for (const y of B) if (x.s.stationid !== y.s.stationid) pairs.push([x, y]);
  pairs.sort((p, q) => (p[0].d + p[1].d) - (q[0].d + q[1].d)); // closest pairs first: the likely answer shows fast
  let done = 0, pending = false, finished = false;
  const paint = final => {
    if (id !== searchId) return;
    if (final) { finished = true; render(t, true, done, pairs.length); return; }
    if (pending || finished) return; pending = true;
    requestAnimationFrame(() => { pending = false; if (id === searchId && !finished) render(t, false, done, pairs.length); });
  };
  Promise.all([walkTable(a, A), walkTable(b, B)]).then(() => { if (id === searchId && raw.length) paint(finished); });
  let next = 0;
  const worker = async () => {
    while (next < pairs.length && id === searchId) {
      const [x, y] = pairs[next++];
      const jt = NB.fmt(t0 + (x.wmin != null ? x.wmin : NB.walkMin(x.d)) - 2);
      const key = x.s.stationid + '>' + y.s.stationid + '@' + jt;
      let j = cache.get(key);
      if (!j || Date.now() - j.at > 120000) {
        try { j = { at: Date.now(), v: await api(`/SearchByLocation/getConnectedRoutes_V1?sourceId=${x.s.stationid}&destination=${y.s.stationid}&JourneyTime=${encodeURIComponent(jt)}&lan=en`, undefined, 12000) }; cache.set(key, j); }
        catch (err) { j = { v: [] }; }
      }
      if (id !== searchId) return;
      done++;
      for (const r of (Array.isArray(j.v) ? j.v : [])) raw.push({ r, x, y });
      paint(false);
    }
  };
  await Promise.all(Array.from({ length: Math.min(10, pairs.length) }, worker));
  if (id !== searchId) return;
  searching = false;
  paint(true);
  if (await smartChanges(id, t0, a, b, A, B) && id === searchId) paint(true);
  await fixLive(id, t);
}
async function connected(a, b, jt) {
  const key = a + '>' + b + '@' + jt; let j = cache.get(key);
  if (!j || Date.now() - j.at > 120000) { j = { at: Date.now(), v: await api(`/SearchByLocation/getConnectedRoutes_V1?sourceId=${a}&destination=${b}&JourneyTime=${encodeURIComponent(jt)}&lan=en`, undefined, 12000) }; cache.set(key, j); }
  return Array.isArray(j.v) ? j.v : [];
}
/* Smart changes: from the route network, changes with a short walk between two stops (or one Citilinc's search
   didn't offer), each checked against Citilinc's real timetable for both buses */
async function smartChanges(id, t0, a, b, A, B) {
  if (!net) return 0;
  const pts = L0 => L0.map(x => ({ lat: +x.s.latitude, lng: +x.s.longitude, d: x.d }));
  const { list } = NBS.transfers(net, pts(A), pts(B), { limit: 4, freq: ctx.shared && ctx.shared.f });
  const kmNow = Math.min(...found.filter(o => o.km > 0 && !o.detour).map(o => o.km), Infinity);
  const want = list.filter(c => c.busKm < kmNow * 0.9); // only changes that ride clearly less than what Citilinc offered
  const single = (rs, rno, after) => rs.map(r => { try { const l = JSON.parse(r.halt || '[]'); return l.length === 1 ? l[0] : null; } catch (e) { return null; } })
    .filter(l => l && NB.mins(l.StartTime.slice(11, 16)) >= after)
    .sort((p, q) => (NBS.rno(q.RouteNo) === NBS.rno(rno)) - (NBS.rno(p.RouteNo) === NBS.rno(rno)) || p.StartTime.localeCompare(q.StartTime))[0];
  const area = (p, s) => ({ s: { stationid: s[3], stationname: s[0], latitude: s[1], longitude: s[2] }, d: NB.dist(p.lat, p.lng, s[1], s[2]), names: [s[0]] });
  let added = 0;
  await Promise.all(want.map(async c => {
    try {
      const x = area(a, c.o), y = area(b, c.d), w0 = NB.walkMin(x.d);
      const l1 = single(await connected(c.o[3], c.a[3], NB.fmt(t0 + w0 - 2)), c.r1, t0 + w0); if (!l1 || id !== searchId) return;
      const arr1 = NB.mins(l1.EndTime.slice(11, 16)), wc = NB.walkMin(c.walkChange);
      const l2 = single(await connected(c.b[3], c.d[3], NB.fmt(arr1 + wc + 2)), c.r2, arr1 + Math.max(NB.MIN_CHANGE_MIN, wc + 2)); if (!l2 || id !== searchId) return;
      const r = { smart: 1, halt: JSON.stringify([l1, Object.assign({}, l2, { walkM: c.walkChange })]), sourcetime: l1.StartTime.slice(11, 16), destinationtime: l2.EndTime.slice(11, 16), totaldistance: c.busKm };
      raw.push({ r, x, y }); added++;
    } catch (e) { }
  }));
  return added;
}
const tripCache = new Map();
async function tripDetails(tid, fresh) {
  const c = tripCache.get(tid); if (!fresh && c && Date.now() - c.at < 30000) return c.v;
  const v = await api(`/SearchByLocation/GetTripDetails_V1?tripid=${tid}&lan=en`, undefined, 12000);
  const list = Array.isArray(v) ? v : []; tripCache.set(tid, { at: Date.now(), v: list });
  if (NBS.record(learnSt, list)) saveLearn(); // every passed stop teaches the real delay
  return list;
}
async function fixLive(id, t, depth) {
  depth = depth || 0;
  const live = rows.filter(o => o.live && !o.checked);
  if (!live.length) return;
  await Promise.all([...new Set(live.map(o => o.legs[0].TripID))].map(tid => tripDetails(tid).catch(() => null)));
  if (id !== searchId) return;
  render(t, true, 1, 1);
  if (depth < 2 && rows.some(o => o.live && !o.checked)) await fixLive(id, t, depth + 1);
}

/* ---------- trip mode ---------- */
let curTrip = null, tripTimer = null, tripState = {}, meWatch = null;
function openTrip(o) {
  if (!o) return;
  const leg = o.legs[0];
  curTrip = { id: leg.TripID, route: leg.RouteID, mine: NB.clean(leg.fromstationname) || o.x.s.stationname, dest: NB.clean(leg.HaltStationName), opt: o, fitted: false, riding: false, warned: false };
  tripState = {};
  closeSug();
  $('top').classList.add('hide'); $('tbar').classList.add('on');
  const last = o.legs[o.legs.length - 1];
  $('tttl').innerHTML = `${o.legs.map(l => `<span class="rt">${I.bus}${esc(NB.route(l.RouteNo))}</span>`).join(' ')} <span style="margin-left:4px">to ${esc(NB.clean(last.HaltStationName))}</span><small>Get on at ${esc(curTrip.mine)}${o.legs.length > 1 ? ' · 1 change' : ''}</small>`;
  view('tripv');
  head('Your trip', `Arrive about ${NB.fmt(o.arrive)} · ${o.arrive - o.leave} min door to door`);
  for (const id of ['tstops', 'tsum', 'advice']) $(id)._h = '';
  $('tstops').innerHTML = ''; $('tsum').innerHTML = '<div class="sk" style="height:60px;margin-bottom:10px"></div>';
  $('advice').className = 'advice'; $('advice').innerHTML = '<span class="sub">Finding your position…</span>';
  $('fitBus').style.display = '';
  setLayer('near', null);
  sheet('');
  startLocation();
  let t = null; meWatch = p => { clearTimeout(t); t = setTimeout(() => updateMe(p), 250); }; // at most ~4 redraws a second
  meListeners.add(meWatch);
  loadTrip(true);
  clearInterval(tripTimer); tripTimer = setInterval(() => { if (!hidden) loadTrip(true); }, 20000);
}
function closeTrip() {
  if (!curTrip) return false;
  curTrip = null; clearInterval(tripTimer);
  if (meWatch) { meListeners.delete(meWatch); meWatch = null; }
  for (const k of ['route', 'stops', 'bus', 'walk1', 'walk2', 'labels']) setLayer(k, null);
  $('top').classList.remove('hide'); $('tbar').classList.remove('on'); $('fitBus').style.display = 'none';
  if (rows.length) { view('results'); render(lastT, true); } else renderHome();
  showNearStops();
  return true;
}
window.nbBack = () => { if (sugFor) { closeSug(); document.activeElement && document.activeElement.blur && document.activeElement.blur(); return true; } return closeTrip(); };
$('back').onclick = closeTrip;
$('ref').onclick = () => { if (curTrip) curTrip.sig = ''; loadTrip(true); toast('Refreshing live position…'); };
$('fitAll').onclick = () => { if (curTrip) fitTrip(); else if (pt.from && pt.to) fitPts([[pt.from.lat, pt.from.lng], [pt.to.lat, pt.to.lng]]); else if (me) map.setView([me.lat, me.lng], 15); };
$('fitBus').onclick = () => { if (tripState.bus) map.setView(tripState.bus, 16); else toast('This bus has no live position yet'); };
function fitTrip() {
  const s = tripState;
  if (curTrip && curTrip.riding && s.alight) return fitPts([me && [me.lat, me.lng], [s.alight.lat, s.alight.lng]], 16);
  fitPts([s.board && [s.board.lat, s.board.lng], s.alight && [s.alight.lat, s.alight.lng], me && [me.lat, me.lng], s.bus], 16);
}
async function drawBusPath(list, mi, di) {
  const tid = curTrip && curTrip.id;
  const pts = list.map(x => (+x.stoplat && +x.stoplong) ? { lat: +x.stoplat, lng: +x.stoplong } : null);
  try {
    const whole = await streetPath(pts.filter(Boolean), 'car');
    if (!curTrip || curTrip.id !== tid) return;
    const g = L.layerGroup([L.polyline(whole.pts, { color: '#101418', weight: 4, opacity: .25, interactive: false })]);
    if (mi >= 0 && di > mi) {
      const ride = await streetPath(pts.slice(mi, di + 1).filter(Boolean), 'car').catch(() => null);
      if (ride && curTrip && curTrip.id === tid) L.polyline(ride.pts, { color: '#101418', weight: 6, opacity: .85, interactive: false }).addTo(g);
    }
    setLayer('route', g);
    if (layers.stops) layers.stops.eachLayer(l => l.bringToFront && l.bringToFront());
  } catch (e) { if (curTrip) loadRoute(curTrip.route); }
}
async function loadRoute(routeId) {
  if (!routeId) return;
  let pts = null;
  const c = store.json('nb_route_' + routeId, null); if (c && Date.now() - c.at < 7 * 864e5) pts = c.p;
  if (!pts) {
    try {
      const j = await apiGet(`/SearchByLocation/GetRouteWayPoints?routeid=${routeId}`, 15000);
      pts = (Array.isArray(j) ? j : []).map(p => [+p.routelat, +p.routelong]).filter(p => p[0] && p[1]);
      if (pts.length) store.set('nb_route_' + routeId, JSON.stringify({ at: Date.now(), p: pts }));
    } catch (e) { pts = []; }
  }
  if (!curTrip || curTrip.route !== routeId || !pts.length) return;
  setLayer('route', L.polyline(pts, { color: '#101418', weight: 5, opacity: .45, interactive: false }));
}

async function loadTrip(fresh) {
  if (!curTrip) return;
  const tid = curTrip.id;
  let s = [];
  try { s = await tripDetails(tid, fresh); } catch (err) { if (!tripState.list) setHTML($('tsum'), '<div class="note err">Could not load live data: ' + esc(err.message) + '</div>'); return; }
  if (!curTrip || curTrip.id !== tid) return;
  if (!s.length) { setHTML($('tsum'), '<div class="note">No details for this trip yet.</div>'); return; }
  const f = s[0];
  // nothing changed since the last check (same bus position, same minute)? skip the redraw
  const sig = (f.lastrefresh || '') + '|' + (f.currlattitude || '') + '|' + s.map(x => x.iscovered + (x.eta || '')).join('') + '|' + nowMin();
  if (sig === curTrip.sig) return; curTrip.sig = sig;
  if (!curTrip.route && f.routeid) curTrip.route = f.routeid;
  const mi = NB.stopIndex(s, curTrip.mine), di = NB.stopIndex(s, curTrip.dest);
  if (!curTrip.pathAsked) { curTrip.pathAsked = true; drawBusPath(s, mi, di); }
  let lastCov = -1; s.forEach((x, i) => { if (+x.iscovered === 1) lastCov = i; });
  const running = String(f.busrunningstatus || '').toLowerCase() === 'running' || String(f.trip_status) === '1';
  const nowM = nowMin(), tAt = i => NB.liveTime(s, i, nowM, running);
  const ll = x => (+x.stoplat && +x.stoplong) ? { lat: +x.stoplat, lng: +x.stoplong, name: NB.clean(x.stopname) } : null;
  Object.assign(tripState, {
    list: s, mi, di, lastCov, running,
    board: mi >= 0 ? ll(s[mi]) : null, alight: di >= 0 ? ll(s[di]) : null,
    boardGone: mi >= 0 && +s[mi].iscovered === 1,
    boardAt: mi >= 0 ? tAt(mi) : null, alightAt: di >= 0 ? tAt(di) : null,
    earlier: s.map((x, i) => (i > lastCov && i < mi) ? Object.assign({}, ll(x), { t: tAt(i) }) : null).filter(x => x && x.lat),
    after: s.map((x, i) => (i > mi && i <= di) ? Object.assign({ i }, ll(x)) : null).filter(x => x && x.lat),
    bus: running && +f.currlattitude ? [+f.currlattitude, +f.currlongitude] : null,
    route: f.routeno
  });
  const st = tripState;
  let eta;
  if (mi < 0) eta = `<div class="eta"><b>${running ? 'Bus running' : 'Not started'}</b></div>`;
  else if (st.boardGone) eta = curTrip.riding ? `<div class="eta"><b>On the bus</b><span>arrive about ${NB.fmt(st.alightAt)}</span></div>` : `<div class="eta"><b>Bus has left</b><span>${esc(st.board ? st.board.name : '')} at ${esc(s[mi].actualdeparturetime || s[mi].actualarrivaltime || '?')}</span></div>`;
  else { const m = st.boardAt - nowM, away = running ? mi - lastCov : null; eta = `<div class="eta"><b>${m <= 0 ? 'Due now' : 'In ' + m + ' min'}</b><span>at ${esc(st.board ? st.board.name : '')} · ${NB.fmt(st.boardAt)}${away > 0 ? ` · ${away} stop${away > 1 ? 's' : ''} away` : ''}${running ? '' : ' · not started yet'}</span></div>`; }
  setHTML($('tsum'), eta + `<div class="tmeta">${esc(f.routeno)} · ${esc(f.vehicleno || '')}${running ? ' · last seen near <b>' + esc(f.lastlocationcovered || '—') + '</b>' : ''} · updated ${esc((/\d{2}:\d{2}/.exec(f.lastrefresh || '') || [hhmm(new Date())])[0])}</div><div class="tmeta">Estimate from Citilinc's live data. Buses can be early, late or cancelled.</div>`);
  setHTML($('tstops'), s.map((x, i) => {
    const cls = [+x.iscovered === 1 ? 'done' : '', i === mi ? 'on' : '', i === di ? 'off' : '', mi >= 0 && i >= mi && i < di ? 'ride' : ''].join(' ');
    const tm = +x.iscovered === 1 ? (x.actualarrivaltime ? esc(x.actualarrivaltime) : 'passed') : (running ? '~' : '') + esc(NB.fmt(tAt(i)));
    const dot = running && i === lastCov ? `<span class="bus">${I.bus}</span>` : '<span class="dt"></span>';
    return `<li class="${cls}">${dot}<span>${esc(NB.clean(x.stopname))}${i === mi ? '<span class="tag">Get on</span>' : ''}${i === di ? '<span class="tag">Get off</span>' : ''}</span><span class="tm">${tm}</span></li>`;
  }).join(''));
  const g = L.layerGroup();
  s.forEach((x, i) => {
    const p = ll(x); if (!p) return;
    const key = i === mi || i === di;
    L.circleMarker([p.lat, p.lng], { radius: key ? 8 : 5, color: '#101418', weight: 2, fillColor: i === mi ? '#ffd84a' : i === di ? '#101418' : (+x.iscovered === 1 ? '#9aa6b1' : '#ffffff'), fillOpacity: 1 })
      .bindPopup(`<b>${esc(NB.clean(x.stopname))}</b><br>${+x.iscovered === 1 ? 'Bus passed ' + esc(x.actualarrivaltime || '') : 'Bus due ' + esc(NB.fmt(tAt(i)))}`).addTo(g);
  });
  setLayer('stops', g);
  if (!layers.labels) {
    const lab = L.layerGroup();
    if (st.board) L.marker([st.board.lat, st.board.lng], { icon: L.divIcon({ className: '', html: '<span class="lab on">Get on</span>', iconAnchor: [0, 0] }), zIndexOffset: 800, interactive: false }).addTo(lab);
    if (st.alight) L.marker([st.alight.lat, st.alight.lng], { icon: L.divIcon({ className: '', html: '<span class="lab off">Get off</span>', iconAnchor: [0, 0] }), zIndexOffset: 700, interactive: false }).addTo(lab);
    setLayer('labels', lab);
  }
  if (st.bus) {
    if (layers.bus) layers.bus.setLatLng(st.bus); // move the bus instead of re-creating it
    else setLayer('bus', L.marker(st.bus, { icon: L.divIcon({ className: '', html: `<span class="busic">${I.bus}${esc(f.routeno)}</span>`, iconAnchor: [0, 0] }), zIndexOffset: 1000 }));
  } else setLayer('bus', null);
  if (!curTrip.walk2Asked && st.alight && pt.to && NB.dist(st.alight.lat, st.alight.lng, pt.to.lat, pt.to.lng) > 40) {
    curTrip.walk2Asked = true; const tid2 = curTrip.id;
    streetPath([st.alight, pt.to], 'foot').then(r => { if (curTrip && curTrip.id === tid2) setLayer('walk2', L.polyline(r.pts, { color: '#d93025', weight: 4, dashArray: '2 8', lineCap: 'round', interactive: false })); }).catch(() => { });
  }
  if (!curTrip.fitted) { curTrip.fitted = true; fitTrip(); }
  updateMe(me);
}

function updateMe(p) {
  if (!curTrip) return;
  const box = $('advice'), s = tripState, bs = s.board;
  if (!s.list) return;
  if (!p) { box.className = 'advice'; setHTML(box, '<span class="sub">Waiting for your position… make sure location is on.</span>'); return; }
  if (!curTrip.riding && s.boardGone && bs && NB.dist(p.lat, p.lng, bs.lat, bs.lng) > 150 && s.bus && NB.dist(p.lat, p.lng, s.bus[0], s.bus[1]) < 300) curTrip.riding = true;
  if (curTrip.riding) {
    setLayer('walk1', null);
    let nearest = null, nd = Infinity;
    for (const x of s.after) { const d = NB.dist(p.lat, p.lng, x.lat, x.lng); if (d < nd) { nd = d; nearest = x; } }
    const left = nearest ? Math.max(0, s.di - nearest.i + (nd > 150 ? 1 : 0)) : null;
    const dOff = s.alight ? NB.dist(p.lat, p.lng, s.alight.lat, s.alight.lng) : null;
    const big = dOff != null && dOff < 120 ? `Get off here: ${esc(s.alight.name)}` : left != null && left <= 1 ? `Your stop is next: ${esc(s.alight.name)}` : `${left != null ? left + ' stops' : 'A few stops'} to ${esc(s.alight ? s.alight.name : 'your stop')}`;
    if (!curTrip.warned && ((left != null && left <= 1) || (dOff != null && dOff < 300))) { curTrip.warned = true; bigAlert(`Your stop is next: ${s.alight ? s.alight.name : ''}`); }
    box.className = 'advice ride';
    setHTML(box, `<span class="big">${big}</span><span class="sub">${dOff != null ? NB.km(dOff) + ' to go' : ''}${s.alightAt ? ` · about ${NB.fmt(s.alightAt)}` : ''}. The phone will buzz before your stop.</span><div class="acts"><button id="notOn">I'm not on the bus</button></div>`);
    $('notOn').onclick = () => { curTrip.riding = false; box._h = ''; updateMe(me); };
    return;
  }
  if (!bs) { box.className = 'advice'; setHTML(box, '<span class="sub">You are the blue dot. This trip has no stop position to compare with.</span>'); return; }
  const w = s.walk && s.walk.to === bs.name && NB.dist(p.lat, p.lng, s.walk.from.lat, s.walk.from.lng) < 40 ? s.walk : null;
  const a = NB.stopAdvice(p, bs, s.boardGone ? null : s.boardAt, nowMin(), s.earlier, w);
  if (a.state === 'at' || s.boardGone) setLayer('walk1', null);
  else if (w) { if (!w.layer || layers.walk1 !== w.layer) { w.layer = L.polyline(w.pts, { color: '#1a73e8', weight: 5, dashArray: '2 9', lineCap: 'round', interactive: false }); setLayer('walk1', w.layer); } }
  else if (!s.walkBusy) {
    s.walkBusy = true; const tid = curTrip.id, from = { lat: p.lat, lng: p.lng };
    streetPath([from, bs], 'foot').then(r => { if (curTrip && curTrip.id === tid) { s.walk = Object.assign({ from, to: bs.name }, r); updateMe(me); } })
      .catch(() => { if (curTrip && curTrip.id === tid) setLayer('walk1', L.polyline([[p.lat, p.lng], [bs.lat, bs.lng]], { color: '#1a73e8', weight: 4, dashArray: '2 9', interactive: false })); })
      .finally(() => { s.walkBusy = false; });
  }
  const due = s.boardAt != null ? s.boardAt - nowMin() : null;
  let html, cls = a.state;
  if (s.boardGone) { cls = 'miss'; html = `<span class="big">This bus already left ${esc(bs.name)}</span><span class="sub">Go back and pick the next option, or tap below if you're on it.</span>`; }
  else if (a.state === 'at') html = `<span class="big">You're at the right stop</span><span class="sub">${esc(bs.name)} · ${due != null ? (due > 0 ? `bus in about ${due} min` : 'bus due any moment') : ''}. Look for ${esc(s.route)}.</span>`;
  else if (a.alt) { cls = 'at'; html = `<span class="big">You can board right here</span><span class="sub">${esc(a.alt.name)} comes first on this route (about ${NB.fmt(a.alt.t)}). ${esc(bs.name)} is ${NB.km(a.d)} away.</span>`; }
  else {
    const title = a.state === 'hurry' ? `Hurry to ${esc(bs.name)}` : a.state === 'miss' ? `You'll probably miss it` : `Walk to ${esc(bs.name)}`;
    const spare = a.spare != null ? (a.spare >= 0 ? ` · ${a.spare} min to spare` : ` · ${-a.spare} min short`) : '';
    html = `<span class="big">${title}</span><span class="sub">${NB.km(a.d)}${a.street ? ' by street' : ''} · ${a.walk} min walk · head ${a.dir}${spare}</span>`;
  }
  box.className = 'advice ' + cls;
  const acts = [];
  if (!s.boardGone && a.state !== 'at' && !a.alt) acts.push(`<button class="pri" id="walkTo">${I.nav}Walk there</button>`);
  acts.push(`<button id="showBoth">${I.map}Me + stop</button>`);
  acts.push(`<button id="onBus">${I.bus}I'm on the bus</button>`);
  setHTML(box, html + `<div class="acts">${acts.join('')}</div>`);
  const wb = $('walkTo'); if (wb) wb.onclick = () => openUrl(`https://www.google.com/maps/dir/?api=1&destination=${bs.lat},${bs.lng}&travelmode=walking`);
  $('showBoth').onclick = () => fitPts([[p.lat, p.lng], [bs.lat, bs.lng]], 18);
  $('onBus').onclick = () => { curTrip.riding = true; curTrip.warned = false; box._h = ''; updateMe(me); fitTrip(); };
}
function openUrl(u) { if (native) window.Android.open(u); else window.open(u, '_blank'); }

/* ---------- start ---------- */
sheet('');
loadStops();
/* ---------- about, disclaimer and privacy (shown once on first open, then from the home sheet) ---------- */
function showAbout() { const d = $('about'); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); }
$('aboutOk').addEventListener('click', () => { try { localStorage.setItem('nb_ack', '1'); } catch (e) { } const d = $('about'); d.close ? d.close() : d.removeAttribute('open'); });
try { if (!localStorage.getItem('nb_ack')) showAbout(); } catch (e) { }

/* web version (iPhone etc.): keep the app's files on the phone for instant, offline start */
if (!native && 'serviceWorker' in navigator && location.protocol === 'https:') { try { navigator.serviceWorker.register('sw.js'); } catch (e) { } }
if (native && window.Android.hasLocation()) startLocation();
else if (!native) startLocation();
else setTimeout(() => startLocation(), 600); // asks permission once on first launch
})();
