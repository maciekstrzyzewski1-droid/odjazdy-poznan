import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timetable, serviceBase, walkEstimate, addWalkRow, markWorse, WALK_MAX_SEC } from '../app/engine.js';
import { walkRowHtml, rowKey, widenNote } from '../app/rows.js';
const A = { lat: 52.4064, lon: 16.9252 };
const north = (m) => ({ lat: A.lat + m / 111194.93, lon: A.lon });
const opts = { speed: 80, detour: 1.3 };
const T = Date.UTC(2026, 11, 19, 9);           // 10:00 w Warszawie
const MIN = 60000;

test('walkEstimate: 1200 m × 1,3 ÷ 80 m/min = 19,5 min = 1170 s', () => {
  const e = walkEstimate(A, north(1200), opts);
  assert.ok(Math.abs(e.dist - 1200) < 1);
  assert.equal(e.sec, 1170);
});
test('walkEstimate: poniżej 50 m – brak wiersza', () => {
  assert.equal(walkEstimate(A, north(40), opts), null);
});
test('addWalkRow: daleki cel pokazany tylko, gdy pieszo najszybciej', () => {
  const est = { dist: 4000, sec: 50 * 60 };
  const busFast = [{ leave: T + 5 * MIN, door: T + 40 * MIN }];
  const busSlow = [{ leave: T + 5 * MIN, door: T + 60 * MIN }];
  assert.equal(addWalkRow(busFast, est, T).length, 1);
  const out = addWalkRow(busSlow, est, T);
  assert.equal(out.length, 2);
  assert.equal(out[0].walkOnly, true);
  assert.equal(out[0].door, T + 50 * MIN);
  assert.equal(busSlow.length, 1); // bez mutacji
});
test('addWalkRow: bliski cel (≤ 45 min) zawsze', () => {
  assert.equal(addWalkRow([], { dist: 1200, sec: 1170 }, T).length, 1);
  assert.ok(WALK_MAX_SEC === 45 * 60);
});
test('addWalkRow: daleki cel – „najszybciej” liczone tylko wśród kursów, na które jeszcze zdążysz', () => {
  const est = { dist: 4500, sec: 57 * 60 };
  const missed = { leave: T - 2 * MIN, door: T + 35 * MIN };   // „biegiem!” / „nie zdążysz pieszo”
  const next = { leave: T + 10 * MIN, door: T + 65 * MIN };
  const out = addWalkRow([missed, next], est, T);
  assert.equal(out.length, 3);
  assert.equal(out[0].walkOnly, true);
  markWorse(out, T);
  assert.equal(out[0].best, true);
  assert.equal(next.best, false);
});
test('addWalkRow: dotarcie w pełnych minutach (jak „ok. N min” w wierszu)', () => {
  assert.equal(addWalkRow([], { dist: 1200, sec: 1170 }, T)[0].door, T + 20 * MIN);
  const r = addWalkRow([], { dist: 1180, sec: 1150 }, T + 40000)[0];   // 19 min 10 s → 19 min
  assert.equal(r.door, T + 40000 + 19 * MIN);
  assert.equal(r.sec, 1150); // surowy szacunek zostaje (próg 45 min liczony z sekund)
});
test('walkRowHtml: tekst wiersza, znacznik i wyjaśnienie po stuknięciu', () => {
  const r = { ...addWalkRow([], { dist: 1200, sec: 1170 }, T)[0], best: true };
  const st = { speed: 80, detour: 1.3 };
  const html = walkRowHtml(r, T, { open: false, ...st });
  const text = html.replace(/<[^>]+>/g, '');
  assert.match(html, /data-key="walk"/);
  assert.match(text, /Pieszo · ok\. 1,2 km/);
  assert.match(html, /<span class="tag best">najszybciej<\/span>/);
  assert.match(text, /ok\. 20min/);
  assert.match(text, /na miejscu 10:20/); // 10:00 + ok. 20 min (addWalkRow zaokrągla dotarcie do pełnych minut)
  assert.match(html, /<div class="leave go">teraz<\/div>/);
  assert.match(html, /<svg/);
  assert.doesNotMatch(html, /Liczymy/);
  const open = walkRowHtml(r, T, { open: true, ...st });
  assert.match(open, /Liczymy: 1,2 km w linii prostej × krętość ulic 1,3 ÷ tempo 80 m\/min ≈ 20 min\. Przy rzece lub torach droga bywa dłuższa\./);
  assert.doesNotMatch(walkRowHtml({ ...r, best: false }, T, { open: false, ...st }), /najszybciej/);
  assert.equal(rowKey(r), 'walk');
});
test('markWorse: pieszo nie przygasza i nie jest przygaszane', () => {
  const walk = { walkOnly: true, leave: T, door: T + 20 * MIN };
  const bus = { leave: T + 5 * MIN, door: T + 15 * MIN };
  const bus2 = { leave: T + MIN, door: T + 25 * MIN };
  markWorse([walk, bus, bus2], T);
  assert.equal(bus.best, true);
  assert.equal(walk.worse, null);
  assert.equal(bus2.worse, bus);
  const fastWalk = { walkOnly: true, leave: T, door: T + 10 * MIN };
  markWorse([fastWalk, bus], T);
  assert.equal(fastWalk.best, true);
  assert.equal(bus.worse, null);
  // kurs z wyjściem teraz (jak pieszo) i późniejszym dotarciem – pieszo nie jest dla niego alternatywą
  const rideNow = { leave: T, door: T + 30 * MIN };
  markWorse([walk, rideNow], T);
  assert.equal(walk.best, true);
  assert.equal(rideNow.worse, null);
});

// linia 1: dwa przystanki 550 m i 750 m na północ od A, a potem cel 5 km dalej; kursy co 10 min od 9:00
const D = '20261219';
const TT = new Timetable({
  v: 1, dates: [D],
  stops: [['S0', 'Bliżej', 'BLIZ01', north(550).lat, A.lon, 'A'], ['S1', 'Dalej', 'DALE01', north(750).lat, A.lon, 'A'], ['S2', 'Cel', 'CEL01', north(5000).lat, A.lon, 'A']],
  routes: [['R1', '1', 3, '', '', 'MPK', {}]], headsigns: ['Cel'], services: [[0]],
  patterns: { s: [[0, 1, 2]], d: [[0, 60, 600]], a: [null], f: [null], sq: [null], start: [0, 6] },
  trips: { r: [0, 0, 0, 0, 0, 0], h: [0, 0, 0, 0, 0, 0], s: [0, 0, 0, 0, 0, 0], t: [0, 1, 2, 3, 4, 5].map((i) => 32400 + i * 600), n: ['', '', '', '', '', ''], w: [0, 0, 0, 0, 0, 0], q: [0, 0, 0, 0, 0, 0] },
}, {});
const stopIds = (area) => area.stops.map((s) => TT.stops[s.i].id);
test('nearStopsWiden: promień z ustawień wystarcza → bez poszerzania', () => {
  const area = TT.nearStopsWiden(A.lat, A.lon, 700);
  assert.deepEqual([area.radius, stopIds(area)], [700, ['S0']]);
});
test('nearStopsWiden: najmniejszy z 600/800/1000 m, w którym jest przystanek', () => {
  const near = TT.nearStopsWiden(A.lat, A.lon, 400);
  assert.deepEqual([near.radius, stopIds(near)], [600, ['S0']]);           // drugi przystanek (750 m) zostaje poza promieniem
  const from = north(-200);                                                // 750 m i 950 m
  assert.deepEqual([TT.nearStopsWiden(from.lat, from.lon, 400).radius, stopIds(TT.nearStopsWiden(from.lat, from.lon, 400))], [800, ['S0']]);
  const far = north(-400);                                                 // 950 m i 1150 m
  assert.deepEqual([TT.nearStopsWiden(far.lat, far.lon, 400).radius, stopIds(TT.nearStopsWiden(far.lat, far.lon, 400))], [1000, ['S0']]);
});
test('nearStopsWiden: nic do 1000 m → pusta lista i promień, do którego naprawdę szukaliśmy', () => {
  const nowhere = north(-2000);
  assert.deepEqual(TT.nearStopsWiden(nowhere.lat, nowhere.lon, 400), { stops: [], radius: 1000 });
  assert.deepEqual(TT.nearStopsWiden(nowhere.lat, nowhere.lon, 1500), { stops: [], radius: 1500 }); // własny promień większy niż 1000 m
});
test('widenNote: prawdziwe liczby; bez poszerzania – pusty tekst', () => {
  assert.equal(widenNote(400, 600), 'Najbliższy przystanek jest dalej niż 400 m – szukamy do 600 m.');
  assert.equal(widenNote(300, 1000), 'Najbliższy przystanek jest dalej niż 300 m – szukamy do 1,0 km.');
  assert.equal(widenNote(400, 400), '');
});
test('bez przystanków na jednym końcu nie ma kursów, a wiersz „Pieszo” zostaje – także przy dalekim celu', () => {
  const t0 = serviceBase(D) + 9 * 3600000, t1 = t0 + 60 * MIN;
  const stop = (i) => [{ i, walk: 0, dist: 0 }];
  assert.ok(TT.connections(stop(0), stop(2), t0, t1).length > 0); // kursy są, gdy przystanki są
  for (const [o, d] of [[stop(0), []], [[], stop(2)], [[], []]]) {
    const rows = [...TT.connections(o, d, t0, t1), ...TT.transferConnections(o, d, t0, t1)];
    assert.deepEqual(rows, []);
    for (const m of [600, 5000]) { // 5 km = ponad 45 min
      const [walk, ...rest] = addWalkRow(rows, walkEstimate(A, north(m), opts), T);
      assert.deepEqual([walk.walkOnly, rest.length], [true, 0]);
    }
  }
});
