// Shared learning robot: runs on GitHub Actions every 30 minutes (05:30-23:00 IST).
// 1) Lists every route's upcoming and running trips (ListofRoutes/SearchByRoutes_V1).
// 2) For running trips, reads trip details and learns "real time - timetable" at each passed stop.
// 3) Counts timetabled trips that never started ("ghost" buses).
// Only delay numbers are kept: no driver names, vehicle numbers or anything about people.
// Usage: node robot/collect.mjs <data-dir>   (reads/writes state.json, writes stats.json)
import fs from 'node:fs';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const NB = require('../logic.js'); globalThis.NB = NB;
const S = require('../smart.js');
const B = 'https://nmpmlportalapi.amnex.com', dir = process.argv[2] || 'data';
const UA = 'NashikBus-robot/1.0 (+github.com/viveksawkare912-ui/nashik-bus-web)';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(path, post) {
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetch(B + path, { method: post != null ? 'POST' : 'GET', headers: { 'User-Agent': UA, ...(post ? { 'Content-Type': 'application/json' } : {}) }, body: post || undefined, signal: AbortSignal.timeout(20000) });
      let j = JSON.parse(await r.text());
      while (typeof j === 'string') j = JSON.parse(j);
      if (j && !Array.isArray(j) && 'data' in j) j = j.data;
      while (typeof j === 'string') j = JSON.parse(j);
      return j;
    } catch (e) { await sleep(1500 * (k + 1)); }
  }
  return null;
}
async function pool(items, n, f) { let i = 0; await Promise.all(Array.from({ length: n }, async () => { while (i < items.length) { const x = items[i++]; await f(x); await sleep(150); } })); }

const ist = new Date(Date.now() + 5.5 * 3600e3), day = Math.floor(ist.getTime() / 864e5), now = ist.getUTCHours() * 60 + ist.getUTCMinutes();
fs.mkdirSync(dir, { recursive: true });
let st; try { st = JSON.parse(fs.readFileSync(dir + '/state.json', 'utf8')); } catch (e) { st = S.newStore(); }
st.g = st.g || {}; st.gseen = st.gseen || {}; st.trips = st.trips || 0; st.f = st.f || {}; st.fc = st.fc || {};
const prevDay = st.day;
S.age(st, day);
if (prevDay && prevDay !== day) { const f = Math.pow(0.97, day - prevDay); for (const k of Object.keys(st.g)) { st.g[k] = st.g[k].map(v => v * f); if (st.g[k][0] < 0.05) delete st.g[k]; } st.gseen = {}; st.trips *= f;
  // trips a day per route: blend yesterday's count into the running average
  for (const [r, c] of Object.entries(st.fc)) st.f[r] = st.f[r] == null ? c : Math.round((st.f[r] * 0.7 + c * 0.3) * 10) / 10;
  st.fc = {}; }

const routes = (await call('/ListofRoutes/GetRoutes', JSON.stringify({ lan: 'en' }))) || [];
const running = []; let listed = 0;
const gk = (rno, start) => { const k = S.rno(rno) + '|' + S.dp(start); return st.g[k] = st.g[k] || [0, 0]; };
// each trip once a day: running -> planned+1, ran+1; due 15+ min ago and still not running -> planned+1 (ran+1 later if it starts)
await pool(routes, 4, async r => {
  const t = await call(`/ListofRoutes/SearchByRoutes_V1?RoutesIDs=${r.routeid}&lan=en`);
  for (const x of Array.isArray(t) ? t : []) {
    listed++;
    const start = NB.mins(x.arrivalatsource), id = String(x.tripid); if (start == null) continue;
    const seen = st.gseen[id];
    if (!st.gseen[id + '#f']) { st.gseen[id + '#f'] = 1; const k = S.rno(r.rno); st.fc[k] = (st.fc[k] || 0) + 1; }
    if (String(x.trip_status) === '1') {
      running.push({ id, rno: r.rno });
      if (!seen) { const g = gk(r.rno, start); g[0]++; g[1]++; st.trips++; st.gseen[id] = 'ran'; }
      else if (seen === 'wait') { gk(r.rno, start)[1]++; st.trips++; st.gseen[id] = 'ran'; }
    } else if (!seen && start < now - 15 && start > now - 120) { gk(r.rno, start)[0]++; st.gseen[id] = 'wait'; }
  }
});
let samples = 0;
await pool(running, 4, async x => {
  const list = await call(`/SearchByLocation/GetTripDetails_V1?tripid=${x.id}&lan=en`, '');
  if (Array.isArray(list) && list.length) samples += S.record(st, list, x.rno);
});
fs.writeFileSync(dir + '/state.json', JSON.stringify(st));
// published stats: [n, p10, p50, p90] per route|stop|time-of-day, and [planned, ran] per route|time-of-day
const h = {};
for (const [k, hist] of Object.entries(st.h)) { const s = S.summary(hist); if (s && s[0] >= 2) h[k] = s; }
const g = {}; for (const [k, v] of Object.entries(st.g)) if (v[0] >= 1) g[k] = v.map(x => Math.round(x * 10) / 10);
// trips a day: the running average, or today's count so far if that's bigger (first days)
const fr = {}; for (const k of new Set([...Object.keys(st.f), ...Object.keys(st.fc)])) fr[k] = Math.max(st.f[k] || 0, st.fc[k] || 0);
fs.writeFileSync(dir + '/stats.json', JSON.stringify({ v: 1, updated: new Date(ist).toISOString().slice(0, 16), trips: Math.round(st.trips), h, g, f: fr }));
console.log(`routes ${routes.length}, trips listed ${listed}, running ${running.length}, new samples ${samples}, keys ${Object.keys(h).length}, stats ${(fs.statSync(dir + '/stats.json').size / 1024).toFixed(0)} KB`);
