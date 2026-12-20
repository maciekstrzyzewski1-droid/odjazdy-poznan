import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../app/engine.js';
import { packAddr, validateAddr } from '../scripts/lib/addr-pack.mjs';
import { decodeAddr, searchAddr, nearestAddr } from '../app/addr.js';
const P = (street, hn, lat, lon) => ({ street, hn, lat, lon });
const PTS = [P('Półwiejska', '2', 52.4031, 16.9301), P('Półwiejska', '2a', 52.4030, 16.9302), P('Półwiejska', '42', 52.4002, 16.9268),
  P('Półwiejska', '44', 52.4000, 16.9266), P('Polna', '5', 52.4180, 16.8930), P('3 Maja', '12', 52.4080, 16.9230),
  P('3 Maja', '1', 52.4085, 16.9235), P('Święty Marcin', '80', 52.4075, 16.9180), P('Święty Marcin', '8', 52.4079, 16.9290),
  P(null, '27', 52.4090, 16.9350)];
const idx = decodeAddr(packAddr(PTS, '2026-12-19T00:00:00Z'));
const q = (s) => searchAddr(idx, normalize(s).split(' ').filter(Boolean)).map((h) => h.label || h.name);

test('pakowanie: pomija adres bez ulicy, współrzędne ±1,2 m', () => {
  assert.equal(idx.count, 9);
  const h = searchAddr(idx, ['polwiejska', '42'])[0];
  assert.ok(Math.abs(h.lat - 52.4002) < 1.1e-5 && Math.abs(h.lon - 16.9268) < 1.1e-5);
});
test('szukanie: początki słów, bez polskich znaków, numer na końcu', () => {
  assert.deepEqual(q('pol 4'), ['Półwiejska 42', 'Półwiejska 44']);
  assert.deepEqual(q('swiety marcin 8'), ['Święty Marcin 8', 'Święty Marcin 80']);
  assert.deepEqual(q('3 maja 12'), ['3 Maja 12']);
  assert.deepEqual(q('polwiejska 2'), ['Półwiejska 2', 'Półwiejska 2a']);
  assert.deepEqual(q('3 maja'), ['3 Maja']);
  assert.deepEqual(q('pol'), ['Polna', 'Półwiejska']);
  assert.deepEqual(q('xyz 1'), []);
});
test('numery porównywane bez względu na wielkość liter', () => {
  const up = decodeAddr(packAddr([P('Kosińskiego', '12A', 52.40, 16.90), P('Kosińskiego', '24', 52.41, 16.91)], 'x'));
  assert.deepEqual(searchAddr(up, ['kosinskiego', '12a']).map((h) => h.label), ['Kosińskiego 12A']);
});
test('ulica: liczba adresów i punkt środkowy', () => {
  const h = searchAddr(idx, ['polwiejska'])[0];
  assert.equal(h.kind, 'street');
  assert.equal(h.n, 4);
});
test('najbliższy adres w promieniu', () => {
  assert.equal(nearestAddr(idx, 52.40021, 16.92682, 40).label, 'Półwiejska 42');
  assert.equal(nearestAddr(idx, 52.30, 16.80, 40), null);
});
test('walidacja pliku', () => {
  assert.deepEqual(validateAddr(packAddr(PTS, 'x'), { min: 1, max: 100 }), []);
  assert.equal(validateAddr(packAddr(PTS, 'x')).length > 0, true);              // za mało adresów
  assert.equal(validateAddr(packAddr([P('A', '1', 50.0, 16.9)], 'x'), { min: 1 }).length > 0, true); // poza Poznaniem
});
test('validateAddr: nieskończona współrzędna nie przechodzi cicho', () => {
  const pts = [P('Polna', '1', 52.41, 16.90), P('Polna', '2', NaN, 16.90), P('Polna', '3', 52.43, 16.90)];
  const file = packAddr(pts, 'x');
  assert.equal(file.count, 2);
  assert.deepEqual(validateAddr(file, { min: 1, max: 10 }), []);
  const bad = JSON.parse(JSON.stringify({ ...file, pts: [['1', 1000, 0, '2', NaN, NaN, '3', 2000, 0]] }));
  assert.ok(validateAddr(bad, { min: 1, max: 10 }).length > 0);
  assert.ok(validateAddr(packAddr([P('Polna', '1', 53.5, 16.9)], 'x'), { min: 1, max: 10 }).length > 0);
});
