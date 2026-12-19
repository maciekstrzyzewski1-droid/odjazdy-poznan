import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walkEstimate, addWalkRow, markWorse, WALK_MAX_SEC } from '../app/engine.js';
import { walkRowHtml, rowKey } from '../app/rows.js';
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
