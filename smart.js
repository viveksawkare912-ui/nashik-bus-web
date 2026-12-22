/* Nashik Bus "smart" layer: learns how buses really run and plans with it.
   - Delay learning: real time vs timetable at every stop, by route, stop and time of day (on the phone + shared stats)
   - Catch odds: chance you make the bus (and the change), from your walk and the bus's usual spread
   - Ghost buses: share of timetabled trips that never start (shared stats)
   - Own route network: changes with a short walk between two different stops, which Citilinc's search misses
   - Learns you: your walking speed and your usual trips by place and time
   Pure functions; app.js keeps the stored state. Works in the app and in Node (tests, robot). */
(function (root) {
  const NB = root.NB || (typeof require === 'function' ? require('./logic.js') : null);
  const S = {};

  /* ---------- time of day ---------- */
  S.PARTS = [480, 660, 840, 1020, 1200, 1440]; // until 8:00, 11:00, 14:00, 17:00, 20:00, midnight
  S.dp = m => { m = ((m % 1440) + 1440) % 1440; for (let i = 0; i < S.PARTS.length; i++) if (m < S.PARTS[i]) return i; return 5; };
  S.rno = r => String(r || '').toUpperCase().replace(/\s*-\s*(UP|DOWN)\s*$/, '').replace(/\s+/g, '').trim();
  S.key = (rno, stop, dp) => S.rno(rno) + '|' + (stop ? NB.norm(NB.clean(stop)) : '') + '|' + dp;

  /* ---------- delay histograms (1-minute bins, -15..+45) ---------- */
  const clampBin = d => Math.max(-15, Math.min(45, Math.round(d)));
  S.add = (h, d, w) => { const b = clampBin(d); h[b] = (h[b] || 0) + (w || 1); return h; };
  S.count = h => Object.values(h).reduce((s, c) => s + c, 0);
  S.quant = (h, q) => {
    const bins = Object.keys(h).map(Number).sort((a, b) => a - b), n = S.count(h); if (!n) return 0;
    let acc = 0; for (const b of bins) { acc += h[b]; if (acc >= q * n) return b; } return bins[bins.length - 1];
  };
  S.summary = h => { const n = S.count(h); return n ? [Math.round(n * 10) / 10, S.quant(h, .1), S.quant(h, .5), S.quant(h, .9)] : null; };

  /* local learning store: { v, day, h: {key: {bin: count}}, seen: {trip|stop: 1} } */
  S.newStore = () => ({ v: 1, day: 0, h: {}, seen: {} });
  S.age = (st, day) => { // older samples count less: x0.97 a day, so the last month matters most
    if (!st.day) { st.day = day; return st; }
    const k = day - st.day; if (k <= 0) return st;
    const f = Math.pow(0.97, k);
    for (const key of Object.keys(st.h)) {
      const h = st.h[key]; for (const b of Object.keys(h)) { h[b] *= f; if (h[b] < 0.05) delete h[b]; }
      if (!Object.keys(h).length) delete st.h[key];
    }
    st.day = day; st.seen = {}; return st;
  };
  const dmins = (a, b) => { let d = NB.mins(a) - NB.mins(b); if (d < -720) d += 1440; if (d > 720) d -= 1440; return d; };
  /* learn from one trip's details (GetTripDetails_V1): every passed stop gives "actual - timetable" */
  S.record = (st, list, rnoHint) => {
    let n = 0;
    for (const x of list || []) {
      if (+x.iscovered !== 1 || !x.actualarrivaltime || !x.scheluledarrivaltime) continue;
      if (NB.mins(x.actualarrivaltime) == null || NB.mins(x.scheluledarrivaltime) == null) continue;
      const d = dmins(x.actualarrivaltime, x.scheluledarrivaltime); if (Math.abs(d) > 90) continue;
      const seenK = x.tripid + '|' + NB.norm(NB.clean(x.stopname)); if (st.seen[seenK]) continue; st.seen[seenK] = 1;
      const rno = x.routeno || rnoHint, dp = S.dp(NB.mins(x.scheluledarrivaltime));
      S.add(st.h[S.key(rno, x.stopname, dp)] = st.h[S.key(rno, x.stopname, dp)] || {}, d);
      S.add(st.h[S.key(rno, '', dp)] = st.h[S.key(rno, '', dp)] || {}, d, 0.25); // route-level backup, lightly
      n++;
    }
    return n;
  };

  /* ---------- predictions ---------- */
  S.DEFAULT = [0, -2, 1, 8]; // no data yet: buses tend to be a little late, sometimes early
  const blend = (a, b) => { // [n, p10, p50, p90] weighted by sample count
    if (!a) return b; if (!b) return a; const n = a[0] + b[0]; if (!n) return a;
    return [n, ...[1, 2, 3].map(i => Math.round((a[i] * a[0] + b[i] * b[0]) / n))];
  };
  /* expected delay at a stop for a bus timetabled at minute m: {n, p10, p50, p90, src} */
  S.predict = (ctx, rno, stop, m) => {
    const dp = S.dp(m), loc = ctx.local ? ctx.local.h : {}, sh = (ctx.shared && ctx.shared.h) || {};
    const ls = loc[S.key(rno, stop, dp)], lr = loc[S.key(rno, '', dp)];
    let s = blend(ls && S.summary(ls), sh[S.key(rno, stop, dp)]);
    let src = 'stop';
    if (!s || s[0] < 3) { const r = blend(lr && S.summary(lr), sh[S.key(rno, '', dp)]); if (r && r[0] >= 3) { s = r; src = 'route'; } }
    if (!s || s[0] < 3) { s = S.DEFAULT; src = 'none'; }
    return { n: s[0], p10: s[1], p50: s[2], p90: s[3], src };
  };
  /* share of this route's timetabled trips that really start (shared stats) */
  S.runProb = (ctx, rno, m) => {
    const g = ctx.shared && ctx.shared.g && ctx.shared.g[S.rno(rno) + '|' + S.dp(m)];
    if (!g || g[0] < 3) return 0.95;
    return Math.max(0.3, Math.min(0.99, (g[1] + 9.5) / (g[0] + 10)));
  };
  S.phi = z => { // normal CDF
    const t = 1 / (1 + 0.2316419 * Math.abs(z)), d = 0.3989423 * Math.exp(-z * z / 2);
    const p = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274))));
    return z > 0 ? 1 - p : p;
  };
  const sdOf = p => Math.max(1, (p.p90 - p.p10) / 2.56);
  S.walkSd = w => 0.5 + w * 0.12; // walks vary ~12% (crossings, signals)

  /* Add learned predictions to an option: predicted bus time, catch odds, safe leave time, words */
  S.enrich = (o, now, ctx) => {
    const l0 = o.legs[0], lN = o.legs[o.legs.length - 1];
    const board = NB.clean(l0.fromstationname) || (o.x && o.x.s && o.x.s.stationname) || '';
    let mu, sd, pr = null;
    if (o.checked) { mu = o.dep; sd = 1 + 0.08 * Math.max(0, o.dep - now); } // live position checked: tight
    else { pr = S.predict(ctx, l0.RouteNo, board, o.dep); mu = o.dep + pr.p50; sd = sdOf(pr); }
    const run1 = o.live ? 1 : S.runProb(ctx, l0.RouteNo, o.dep);
    const ws = S.walkSd(o.wA), tot = Math.sqrt(sd * sd + ws * ws);
    // leave early enough to make it 9 times out of 10
    o.leaveSafe = Math.floor(mu - 1.28 * tot - o.wA);
    const youAt = Math.max(now, o.leaveSafe) + o.wA;
    let p = run1 * S.phi((mu - youAt - 0.5) / tot);
    // a change: the second bus must leave after the first arrives (both can be late)
    if (o.legs.length > 1) {
      const l1 = o.legs[1], at = NB.clean(l1.fromstationname);
      const a = S.predict(ctx, l0.RouteNo, NB.clean(l0.HaltStationName), NB.mins((l0.EndTime || '').slice(11, 16)) || o.dep);
      const b = S.predict(ctx, l1.RouteNo, at, NB.mins((l1.StartTime || '').slice(11, 16)) || o.dep);
      const walkC = l1.walkM ? NB.walkMin(l1.walkM) : 0;
      o.pChange = S.runProb(ctx, l1.RouteNo, o.dep) * S.phi(((o.gap || 0) - walkC + b.p50 - a.p50 - 0.5) / Math.sqrt(sdOf(a) ** 2 + sdOf(b) ** 2));
      p *= o.pChange;
    }
    o.p = Math.max(0.01, Math.min(0.99, p));
    o.busAt = Math.round(mu); o.run = run1;
    // arrival: the last bus's usual delay at your stop, unless the trip is live-checked
    if (!o.checked) {
      const d = S.predict(ctx, lN.RouteNo, NB.clean(lN.HaltStationName), o.arr);
      if (d.src !== 'none') { o.arrive = o.arr + Math.max(-3, d.p50) + o.wB; o.predArr = true; }
    }
    if (pr && pr.src !== 'none') o.usual = pr.p50 >= 2 ? `usually ${pr.p50} min late` : pr.p50 <= -2 ? `often ${-pr.p50} min early` : 'usually on time';
    if (run1 < 0.85) o.ghost = Math.round((1 - run1) * 100);
    return o;
  };

  /* ---------- own route network ---------- */
  S.netIndex = net => {
    if (net._ix) return net._ix;
    const at = net.stops.map(() => []), grid = new Map(), cell = (la, ln) => Math.floor(la / 0.003) + ':' + Math.floor(ln / 0.003);
    net.routes.forEach((r, ri) => r[3].forEach((s, pos) => at[s].push([ri, pos])));
    net.stops.forEach((s, i) => { const k = cell(s[1], s[2]); if (!grid.has(k)) grid.set(k, []); grid.get(k).push(i); });
    const near = (la, ln, m) => {
      const out = [], c0 = Math.floor(la / 0.003), c1 = Math.floor(ln / 0.003), span = Math.ceil(m / 300);
      for (let a = -span; a <= span; a++) for (let b = -span; b <= span; b++) for (const i of grid.get((c0 + a) + ':' + (c1 + b)) || []) {
        const d = NB.dist(la, ln, net.stops[i][1], net.stops[i][2]); if (d <= m) out.push([i, d]);
      }
      return out;
    };
    return (net._ix = { at, near });
  };
  /* Changes with a short walk between two stops (or at one stop Citilinc didn't offer). from/to: [{lat,lng,d}] start/end stops with
     walking metres. Returns the best few by bus km, each with the four stops' search ids. */
  S.transfers = (net, from, to, opt) => {
    opt = opt || {}; const ix = S.netIndex(net), maxW = opt.changeWalk || 350, limit = opt.limit || 3, freq = opt.freq || {};
    // rarely-run routes (trips a day, from the robot) make poor changes: count them as extra km
    const rare = rno => { const f = freq[S.rno(rno)]; return f == null ? 0 : f < 2 ? 99 : f < 5 ? 4 : f < 10 ? 1 : 0; };
    const snap = list => { const m = new Map(); for (const p of list) for (const [i, dd] of ix.near(p.lat, p.lng, 60)) { const w = p.d + dd; if (!m.has(i) || m.get(i) > w) m.set(i, w); } return m; };
    const O = snap(from), D = snap(to);
    const km = (r, i, j) => (r[4][j] - r[4][i]) / 10;
    // where can one bus take you from the start (best km to each stop), and which stops reach the end with one bus
    const fwd = new Map(), back = new Map(); let direct = Infinity;
    for (const [o, wo] of O) for (const [ri, i] of ix.at[o]) {
      const r = net.routes[ri];
      for (let j = i + 1; j < r[3].length; j++) {
        const a = r[3][j], k = km(r, i, j);
        if (D.has(a)) direct = Math.min(direct, k);
        const c = fwd.get(a); if (!c || c.k + c.w / 1000 > k + wo / 1000) fwd.set(a, { ri, i, j, o, k, w: wo });
      }
    }
    for (const [d, wd] of D) for (const [ri, l] of ix.at[d]) {
      const r = net.routes[ri];
      for (let k0 = 0; k0 < l; k0++) {
        const b = r[3][k0], k = km(r, k0, l);
        const c = back.get(b); if (!c || c.k + c.w / 1000 > k + wd / 1000) back.set(b, { ri, k0, l, d, k, w: wd });
      }
    }
    const cand = [];
    for (const [a, f] of fwd) {
      const sa = net.stops[a];
      for (const [b, wab] of ix.near(sa[1], sa[2], maxW)) {
        const g = back.get(b); if (!g) continue;
        const r1 = net.routes[f.ri], r2 = net.routes[g.ri];
        if (r1[0] === r2[0]) continue; // same route number: not a real change
        const busKm = f.k + g.k, walkM = f.w + wab + g.w;
        const pen = rare(r1[0]) + rare(r2[0]); if (pen >= 99) continue;
        cand.push({ score: busKm + walkM / 1000 * 1.2 + pen, busKm, walkM, wab, f, g, a, b });
      }
    }
    cand.sort((p, q) => p.score - q.score);
    const out = [], used = new Set(), first = cand.length ? cand[0].busKm : 0;
    for (const c of cand) {
      const r1 = net.routes[c.f.ri], r2 = net.routes[c.g.ri], k = r1[0] + '>' + r2[0];
      if (used.has(k)) continue;
      if (isFinite(direct) && c.busKm > direct * 1.2) continue; // a direct bus is as short: Citilinc already offers it
      if (c.busKm > first * 1.6 + 3) break;                       // far longer than the best change: not worth asking
      const st = i => net.stops[i];
      if (!st(c.f.o)[3] || !st(c.a)[3] || !st(c.b)[3] || !st(c.g.d)[3]) continue; // need search ids for all four stops
      used.add(k);
      out.push({ r1: r1[0], r2: r2[0], busKm: Math.round(c.busKm * 10) / 10, walkChange: Math.round(c.wab),
        o: st(c.f.o), a: st(c.a), b: st(c.b), d: st(c.g.d) });
      if (out.length >= limit) break;
    }
    return { list: out, direct: isFinite(direct) ? direct : null };
  };
  /* bus km along the network between two stops for a route number (for honest km on cards), or null */
  S.routeKm = (net, rno, fromName, toName) => {
    const R = S.rno(rno), f = NB.norm(NB.clean(fromName)), t = NB.norm(NB.clean(toName)); let best = null;
    for (const r of net.routes) {
      if (S.rno(r[0]) !== R) continue;
      const i = r[3].findIndex(s => NB.norm(net.stops[s][0]) === f); if (i < 0) continue;
      const j = r[3].findIndex((s, k) => k > i && NB.norm(net.stops[s][0]) === t); if (j < 0) continue;
      const k = (r[4][j] - r[4][i]) / 10; if (best == null || k < best) best = k;
    }
    return best;
  };

  /* ---------- learns you ---------- */
  /* walking speed from GPS: two good fixes 4-30 s apart, moving at walking pace */
  S.walkSample = (prev, cur) => {
    if (!prev || !cur || prev.acc > 20 || cur.acc > 20) return null;
    const dt = (cur.at - prev.at) / 1000; if (dt < 4 || dt > 30) return null;
    const d = NB.dist(prev.lat, prev.lng, cur.lat, cur.lng); if (d < 8) return null;
    const v = d / dt * 60; return v >= 42 && v <= 120 ? v : null; // m/min (2.5-7.2 km/h)
  };
  S.walkSpeed = samples => {
    if (!samples || samples.length < 20) return null;
    const s = samples.slice().sort((a, b) => a - b); const m = s[Math.floor(s.length / 2)];
    return Math.max(55, Math.min(100, Math.round(m * 0.92))); // straight-line pace runs a little ahead of street pace
  };
  /* usual trips: what you search from about here, about now */
  S.logTrip = (log, from, to, when) => {
    const d = new Date(when); log.push({ m: d.getHours() * 60 + d.getMinutes(), we: d.getDay() === 0 || d.getDay() === 6 ? 1 : 0,
      f: from ? [+from.lat.toFixed(4), +from.lng.toFixed(4)] : null, to: { name: to.name, lat: +to.lat.toFixed(5), lng: +to.lng.toFixed(5), stop: to.stop || null, sub: to.sub || '' }, at: when });
    while (log.length > 150) log.shift();
    return log;
  };
  S.usual = (log, here, when) => {
    const d = new Date(when), m = d.getHours() * 60 + d.getMinutes(), we = d.getDay() === 0 || d.getDay() === 6 ? 1 : 0;
    const groups = [];
    for (const e of log) {
      const dm = Math.min(Math.abs(e.m - m), 1440 - Math.abs(e.m - m)); if (dm > 75 || e.we !== we) continue;
      if (here && e.f && NB.dist(here.lat, here.lng, e.f[0], e.f[1]) > 600) continue;
      if (here && NB.dist(here.lat, here.lng, e.to.lat, e.to.lng) < 400) continue; // already there
      let g = groups.find(g => NB.dist(g.to.lat, g.to.lng, e.to.lat, e.to.lng) < 200);
      if (!g) groups.push(g = { to: e.to, n: 0, last: 0 });
      g.n++; if (e.at > g.last) { g.last = e.at; g.to = e.to; }
    }
    return groups.filter(g => g.n >= 2).sort((a, b) => b.n - a.n || b.last - a.last);
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = S; else root.NBS = S;
})(typeof window !== 'undefined' ? window : globalThis);
