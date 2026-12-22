/* Pure trip-planning logic. No page or network code here, so tests can run it in Node. */
(function (root) {
  const L = {};

  L.WALK_M_PER_MIN = 75;   // easy walking pace
  L.DETOUR = 1.3;          // real streets are longer than a straight line
  L.AT_STOP_M = 60;        // within this distance you are "at" the stop
  L.MIN_CHANGE_MIN = 4;    // shortest bus-to-bus change we trust
  L.CHANGE_MUST_SAVE_MIN = 5;
  // detours: Citilinc happily suggests riding 10 km out to a hub and 10 km back. A trip is a detour when the
  // bus km is more than 2.5x the straight distance between the stops (and 4+ km more than it).
  L.DETOUR_RATIO = 2.5; L.DETOUR_EXTRA_KM = 4;
  L.KM_PENALTY_MIN = 2;      // when ranking, each bus km above the shortest option counts as 2 extra minutes
  L.MISS_PENALTY_MIN = 20;  // smart ranking: a bus you might miss costs (1 - catch chance) x 20 min
  L.LONG_RIDE_RATIO = 1.6;   // options riding more than 1.6x (+3 km) the shortest option's km are dropped
  L.GROUP_M = 90;           // stops closer than this count as one place

  L.norm = s => String(s || '').replace(/\((U|D)\)/gi, '').replace(/\s+/g, ' ').trim().toLowerCase();
  L.clean = s => String(s || '').replace(/\s*\((U|D)\)/gi, '').trim();
  L.mins = t => { const m = /(\d{1,2}):(\d{2})/.exec(t || ''); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  L.fmt = m => { m = ((Math.round(m) % 1440) + 1440) % 1440; return String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0'); };
  L.km = d => d < 1000 ? Math.round(d / 10) * 10 + ' m' : (d / 1000).toFixed(1) + ' km';
  L.walkMin = d => Math.ceil(d * L.DETOUR / L.WALK_M_PER_MIN);
  L.route = r => String(r || '').replace(/ - (Up|Down)/i, '');

  L.dist = function (a, b, c, d) {
    const R = 6371000, p1 = a * Math.PI / 180, p2 = c * Math.PI / 180, dp = p2 - p1, dl = (d - b) * Math.PI / 180;
    const h = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(h));
  };
  L.bearing = function (a, b, c, d) {
    const p1 = a * Math.PI / 180, p2 = c * Math.PI / 180, dl = (d - b) * Math.PI / 180;
    const y = Math.sin(dl) * Math.cos(p2), x = Math.cos(p1) * Math.sin(p2) - Math.sin(p1) * Math.cos(p2) * Math.cos(dl);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  };
  L.compass = deg => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(deg / 45) % 8];

  /* "19.948, 73.840" or "73.84, 19.94" -> {lat,lng} */
  L.parseCoords = function (s) {
    const m = /(-?\d{1,2}\.\d{3,})\s*[, ]\s*(-?\d{2,3}\.\d{3,})/.exec(s || '');
    if (!m) return null;
    let a = +m[1], b = +m[2];
    if (a > 60 && b < 40) [a, b] = [b, a];
    return { lat: a, lng: b };
  };

  /* Google Maps links: route waypoints, a place pin, /dir/A/B names, ?q=, origin/destination */
  L.parseGmaps = function (u) {
    let s = String(u || '').trim();
    try { s = decodeURIComponent(s); } catch (e) { }
    const coords = [];
    const re = /!1d(-?\d+\.\d+)!2d(-?\d+\.\d+)/g; let m;
    while ((m = re.exec(s))) coords.push({ lat: +m[2], lng: +m[1] });
    if (!coords.length) { const p = /!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/.exec(s); if (p) coords.push({ lat: +p[1], lng: +p[2] }); }
    let names = [];
    const dir = /\/maps\/dir\/([^@?]+)/.exec(s);
    if (dir) names = dir[1].split('/').map(x => x.replace(/\+/g, ' ').trim()).filter(x => x && !x.startsWith('data='));
    const qp = k => { const r = new RegExp('[?&]' + k + '=([^&]+)').exec(s); return r ? r[1].replace(/\+/g, ' ') : null; };
    const origin = qp('origin'), destination = qp('destination'), q = qp('q') || qp('query');
    if (!names.length && (origin || destination)) names = [origin || '', destination || ''];
    if (!names.length && q) names = [q];
    if (!names.length && !coords.length) { const c = L.parseCoords(s); if (c) coords.push(c); }
    return { coords, names, short: /maps\.app\.goo\.gl|goo\.gl\/maps/.test(s) && !coords.length && !names.length };
  };

  /* Group stops within ~90 m into one "area" (CBS, CBS 2, CBS/Mela Stand ...), nearest first */
  L.nearAreas = function (stops, p, maxM, limit) {
    const list = stops.map(s => ({ s, d: L.dist(p.lat, p.lng, +s.latitude, +s.longitude) })).filter(x => x.d <= maxM).sort((a, b) => a.d - b.d);
    if (p.stop) {
      const i = list.findIndex(x => x.s.stationid === p.stop);
      if (i > 0) list.unshift(list.splice(i, 1)[0]);
      if (i < 0) { const s = stops.find(s => s.stationid === p.stop); if (s) list.unshift({ s, d: 0 }); }
    }
    const areas = [];
    for (const x of list) {
      // only merge stops that are practically the same place (both sides of one road); stops 100 m+ apart
      // can be on different roads with different buses (e.g. Bhosla College vs Savarkar Nagar)
      const a = areas.find(a => L.dist(+a.s.latitude, +a.s.longitude, +x.s.latitude, +x.s.longitude) < L.GROUP_M);
      if (a) { if (!a.names.includes(x.s.stationname.trim())) a.names.push(x.s.stationname.trim()); continue; }
      if (areas.length < limit) areas.push(Object.assign({}, x, { names: [x.s.stationname.trim()] }));
    }
    return areas;
  };

  /* Turn one search result from Citilinc into an option, or null if it is impossible/unusable */
  L.toOption = function (r, x, y, t0) {
    let legs = [];
    try { legs = JSON.parse(r.halt || '[]'); } catch (e) { }
    if (!legs.length) return null;
    const dep = L.mins(r.sourcetime); let arr = L.mins(r.destinationtime);
    if (dep == null || arr == null) return null;
    let ride = arr - dep;
    if (ride < 0 || (legs.length > 1 && ride > 90)) return null;
    // every leg must end after it starts, and the next must start after the previous ends
    let prevEnd = null;
    for (const l of legs) {
      const ls = L.mins((l.StartTime || '').slice(11, 16)), le = L.mins((l.EndTime || '').slice(11, 16));
      if (ls == null || le == null || le < ls || (prevEnd != null && ls < prevEnd)) return null;
      prevEnd = le;
    }
    if (legs.length > 1 && Math.abs(prevEnd - (dep + ride)) > 3) return null;
    let gap = null;
    for (let k = 1; k < legs.length; k++) {
      const g = L.mins(legs[k].StartTime.slice(11, 16)) - L.mins(legs[k - 1].EndTime.slice(11, 16));
      gap = gap == null ? g : Math.min(gap, g);
    }
    if (gap != null && gap < L.MIN_CHANGE_MIN) return null;
    // live buses sometimes report an impossible ride; use a road-speed estimate (~22 km/h) until checked
    let est = false; const kmTrip = +r.totaldistance || 0;
    if (kmTrip && ride < kmTrip * 1.5) { ride = Math.round(kmTrip * 2.7); arr = dep + ride; est = true; }
    // walking minutes: real street routing when we have it (x.wmin), else a straight-line estimate
    const wA = x.wmin != null ? x.wmin : L.walkMin(x.d), wB = y.wmin != null ? y.wmin : L.walkMin(y.d), leave = dep - wA;
    if (leave < t0 - 1) return null;
    const straight = x.s && y.s ? L.dist(+x.s.latitude, +x.s.longitude, +y.s.latitude, +y.s.longitude) / 1000 : 0;
    const detour = !!(kmTrip && straight && kmTrip > Math.max(L.DETOUR_RATIO * straight, straight + L.DETOUR_EXTRA_KM));
    return {
      km: kmTrip, straight, detour, smart: !!r.smart,
      legs, x, y, gap, est, dep, arr, ride, wA, wB, leave, arrive: arr + wB, walk: x.d + y.d,
      fare: legs.reduce((s, l) => s + (+l.JourneyFare || 0), 0),
      live: legs.some(l => String(l.TripStatus) === '1')
    };
  };

  /* One option per final bus; drop detours and changes that don't save real time.
     Order: arrival time, plus 2 min for every bus km above the shortest ride (so a few minutes more walking
     beats a long loop on the bus). */
  L.rank = function (found, limit) {
    const ok = found.filter(o => !o.gone);
    const kms = ok.map(o => o.km).filter(k => k > 0), minKm = kms.length ? Math.min(...kms) : 0;
    const score = o => o.arrive + (o.km && minKm ? L.KM_PENALTY_MIN * (o.km - minKm) : 0) + (o.p != null ? (1 - o.p) * L.MISS_PENALTY_MIN : 0);
    let pool = ok.filter(o => !o.km || !minKm || o.km <= minKm * L.LONG_RIDE_RATIO + 3);
    if (pool.some(o => !o.detour)) pool = pool.filter(o => !o.detour);   // a detour only shows when nothing else exists
    for (const o of pool) o.score = score(o);
    const better = (o, c) => o.score !== c.score ? o.score < c.score : o.leave !== c.leave ? o.leave > c.leave : o.walk < c.walk;
    const best = new Map();
    for (const o of pool) {
      const k = o.legs[o.legs.length - 1].TripID;
      const c = best.get(k); if (!c || better(o, c)) best.set(k, o);
    }
    let cand = [...best.values()];
    const bestDirect = Math.min(...cand.filter(o => o.legs.length === 1).map(o => o.arrive), Infinity);
    cand = cand.filter(o => o.legs.length === 1 || o.arrive <= bestDirect - L.CHANGE_MUST_SAVE_MIN);
    return cand.sort((p, q) => (p.score - q.score) || (q.leave - p.leave) || (p.walk - q.walk)).slice(0, limit || 15);
  };

  /* Citilinc answers in three shapes: a list, {data:"<json text>"}, or (when asked for JSON) the whole
     list encoded as a JSON string. Peel until we reach real data. */
  L.unwrap = function (text) {
    let j = typeof text === 'string' ? JSON.parse(text) : text;
    for (let k = 0; k < 3; k++) {
      if (typeof j === 'string') { try { j = JSON.parse(j); continue; } catch (e) { break; } }
      if (j && !Array.isArray(j) && typeof j.data === 'string') { try { j = JSON.parse(j.data); continue; } catch (e) { break; } }
      break;
    }
    return j;
  };

  L.stopIndex = function (list, name) {
    const k = L.norm(name);
    let i = list.findIndex(x => L.norm(x.stopname) === k || L.norm(x.displayname) === k);
    if (i < 0) i = list.findIndex(x => L.norm(x.stopname).startsWith(k) || k.startsWith(L.norm(x.stopname)));
    return i;
  };

  /* Citilinc's live ETA can run far ahead of the real bus. Never show a time earlier than the timetable;
     use the live time only when it says the bus is late. */
  L.safeTime = function (sched, eta) {
    const a = L.mins(sched), b = L.mins(eta);
    if (a == null) return b;
    return Math.max(a, b == null ? a : b);
  };

  /* Live time at stop i of a trip. Citilinc's ETA can be far too early (bus still kilometres away),
     but buses also really do run early. We allow "early" only by as much as the bus has actually proven:
     if the last stop it passed was scheduled for later than now, it is that many minutes ahead. */
  L.liveTime = function (list, i, now, running) {
    const x = list[i]; if (!x) return null;
    const sch = L.mins(x.scheluledarrivaltime), eta = L.mins(x.eta);
    if (sch == null) return eta;
    if (!running || eta == null) return sch;
    let cov = -1; list.forEach((y, k) => { if (+y.iscovered === 1 && k < i) cov = k; });
    let lead = 0;
    if (cov >= 0 && now != null) { const sc = L.mins(list[cov].scheluledarrivaltime); if (sc != null) lead = Math.max(0, sc - now); }
    return Math.max(eta, sch - lead);
  };

  /* Read a running trip and correct an option; marks it gone if the bus already passed the boarding stop */
  L.applyTrip = function (o, list, now) {
    const bi = L.stopIndex(list, o.legs[0].fromstationname);
    if (bi < 0) return o;
    const b = list[bi];
    if (+b.iscovered === 1) { o.gone = true; return o; }
    const sB = L.mins(b.scheluledarrivaltime);
    if (sB == null) return o;
    const boardT = now == null ? L.safeTime(b.scheluledarrivaltime, b.eta) : L.liveTime(list, bi, now, true);
    o.late = boardT - sB > 2 ? boardT - sB : 0;
    o.early = sB - boardT > 2 ? sB - boardT : 0;
    let cov = -1; list.forEach((x, i) => { if (+x.iscovered === 1) cov = i; });
    o.lastAt = cov >= 0 ? L.clean(list[cov].stopname) : '';
    o.away = cov >= 0 ? bi - cov : null;
    if (o.legs.length === 1) {
      const ai = L.stopIndex(list, o.legs[0].HaltStationName);
      const sA = ai >= 0 ? L.mins(list[ai].scheluledarrivaltime) : null;
      const ride = sA != null && sA >= sB ? sA - sB : o.ride;
      o.dep = boardT; o.ride = ride; o.arr = boardT + ride; o.est = false;
    } else {
      const shift = boardT - o.dep; if (shift !== 0) { o.dep += shift; o.arr += shift; }
    }
    o.leave = o.dep - o.wA; o.arrive = o.arr + o.wB;
    return o;
  };

  /* Where am I relative to the boarding stop?  me={lat,lng,acc}; stop={lat,lng,name}; busAt=minutes or null; now=minutes */
  /* walk = optional real street route {d: metres, min: minutes} */
  L.stopAdvice = function (me, stop, busAt, now, otherStops, walk) {
    const straight = L.dist(me.lat, me.lng, stop.lat, stop.lng);
    const near = Math.max(L.AT_STOP_M, Math.min(me.acc || 0, 120));
    const d = straight <= near ? straight : (walk && walk.d ? walk.d : straight);
    const res = { d, walk: walk && walk.min != null && straight > near ? walk.min : L.walkMin(d), dir: L.compass(L.bearing(me.lat, me.lng, stop.lat, stop.lng)), street: !!(walk && walk.d) };
    if (straight <= near) { res.state = 'at'; }
    else {
      res.state = 'away';
      if (busAt != null) {
        const spare = busAt - now - res.walk;
        res.spare = spare;
        res.state = spare >= 3 ? 'ok' : spare >= 0 ? 'hurry' : 'miss';
      }
    }
    // standing at a different stop the same bus still reaches?
    if (res.state !== 'at' && otherStops) {
      const here = otherStops.find(s => L.dist(me.lat, me.lng, s.lat, s.lng) <= near);
      if (here) res.alt = here;
    }
    return res;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = L;
  else root.NB = L;
})(this);
