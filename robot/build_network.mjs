// Builds the route network: every Citilinc route with its stops in order and the km along the route.
// Writes network.js (for the app) and network.json (for the robot / app updates).
// Usage: node robot/build_network.mjs <out-dir> [stops.js path]
import fs from 'node:fs';
const B = 'https://nmpmlportalapi.amnex.com';
const out = process.argv[2] || '.';
const sleep = ms => new Promise(r => setTimeout(r, ms));
async function call(path, post) {
  for (let k = 0; k < 3; k++) {
    try {
      const r = await fetch(B + path, { method: post ? 'POST' : 'GET', headers: { 'User-Agent': 'NashikBus/1.0 (+github.com/viveksawkare912-ui/nashik-bus-web)', ...(post ? { 'Content-Type': 'application/json' } : {}) }, body: post || undefined });
      let j = JSON.parse(await r.text());
      while (typeof j === 'string') j = JSON.parse(j);
      if (j && !Array.isArray(j) && 'data' in j) j = j.data;
      while (typeof j === 'string') j = JSON.parse(j);
      return j;
    } catch (e) { await sleep(1500 * (k + 1)); }
  }
  return null;
}
const norm = s => String(s || '').toLowerCase().replace(/\(\s*[ud]\s*\)/g, '').replace(/[^a-z0-9]/g, '');
const dist = (a, b, c, d) => { const R = 6371000, r = Math.PI / 180, x = (d - b) * r * Math.cos((a + c) / 2 * r), y = (c - a) * r; return Math.sqrt(x * x + y * y) * R; };

// the app's stop list (ids Citilinc's search accepts)
let list = await call('/ListofLocations/GetLocations_V1', JSON.stringify({ lan: 'en' }));
list = (list || []).map(s => [+s.stationid, String(s.stationname).trim(), +s.latitude, +s.longitude]).filter(s => s[2] && s[3]);
const routes = (await call('/ListofRoutes/GetRoutes', JSON.stringify({ lan: 'en' }))) || [];
const stops = [], key = new Map();
function stopIndex(name, lat, lng) {
  const k = norm(name) + '@' + lat.toFixed(4) + ',' + lng.toFixed(4);
  if (key.has(k)) return key.get(k);
  // the search id: same name within 150 m, else the nearest stop within 40 m
  let best = null, bd = 1e9;
  for (const s of list) { const d = dist(lat, lng, s[2], s[3]); const ok = norm(s[1]) === norm(name) ? d < 150 : d < 40; if (ok && d < bd) { bd = d; best = s; } }
  const i = stops.length; stops.push([String(name).replace(/\s+/g, ' ').trim(), +lat.toFixed(5), +lng.toFixed(5), best ? best[0] : 0]); key.set(k, i); return i;
}
const R = []; let n = 0;
for (const r of routes) {
  const s = await call(`/SearchByLocation/GetStationOnRoute?routeid=${r.routeid}&lan=en&check=1`);
  n++; if (n % 25 === 0) console.error(`routes ${n}/${routes.length}`);
  await sleep(120);
  if (!Array.isArray(s) || s.length < 2) continue;
  s.sort((a, b) => a.srno - b.srno);
  const idx = [], km = [];
  for (const x of s) {
    const lat = +x.center_lat, lng = +x.center_lon; if (!lat || !lng) continue;
    idx.push(stopIndex(x.displayname || x.stationname, lat, lng)); km.push(Math.round((+x.totaldistance || 0) * 10));
  }
  if (idx.length >= 2) R.push([String(r.rno), r.routetype === 'Down' ? 'D' : 'U', +r.routeid, idx, km]);
}
const net = { v: 1, updated: new Date().toISOString().slice(0, 10), stops, routes: R };
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(out + '/network.json', JSON.stringify(net));
fs.writeFileSync(out + '/network.js', `/* Citilinc route network (${net.updated}): stops in order on every route, km along the route (x10).\n   stops: [name, lat, lng, search id or 0]; routes: [route no, U/D, route id, stop indexes, km x10]. Built by robot/build_network.mjs */\nwindow.NB_NET = ${JSON.stringify(net)};\n`);
console.error(`routes ${R.length}, stops ${stops.length}, linked to search ids ${stops.filter(s => s[3]).length}`);
