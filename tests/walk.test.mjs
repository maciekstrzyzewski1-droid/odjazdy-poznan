import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walkEstimate, addWalkRow, markWorse, WALK_MAX_SEC } from '../app/engine.js';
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
});
