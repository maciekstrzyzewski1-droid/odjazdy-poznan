import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState } from '../app/state.js';
import { PIN_COLORS, inkFor } from '../app/util.js';
import { addPlace, updatePlace, removePlace, isPinned, pinToHome, unpinFromHome, nextColor, pinLetter, pinName } from '../app/pins.js';

const deepFreeze = (o) => { if (o && typeof o === 'object') { Object.values(o).forEach(deepFreeze); Object.freeze(o); } return o; };
const sec = (id, from, to) => ({ id, name: id, from, to, rFrom: 400, rTo: 400, tram: true, bus: true, hidden: [], sort: 'dep' });
const base = () => ({
  places: [{ id: 'p1', name: 'Praca', lat: 52.4, lon: 16.9, color: 'amber' }, { id: 'p2', name: 'Dom', lat: 52.41, lon: 16.92, color: 'red' }],
  sections: [
    sec('s1', { type: 'gps' }, { type: 'place', id: 'p1' }),
    sec('s2', { type: 'stop', name: 'Rondo Kaponiera' }, { type: 'place', id: 'p1' }),
    sec('s3', { type: 'gps' }, { type: 'place', id: 'p2' }),
    sec('s4', { type: 'place', id: 'p1' }, null),
  ],
  settings: { radius: 500 },
  history: [{ k: 'place', id: 'p1', label: 'Praca', t: [1] }, { k: 'place', id: 'p2', label: 'Dom', t: [2] }, { k: 'stop', id: 'p1', label: 'Stop', t: [3] }],
});

test('normalizeState: kolor miejsca', () => {
  const raw = { places: [{ id: 'a', name: 'A', lat: 1, lon: 1 }, { id: 'b', name: 'B', lat: 1, lon: 1, color: 'zielony' }, { id: 'c', name: 'C', lat: 1, lon: 1, color: 'blue' }] };
  assert.deepEqual(normalizeState(raw, 1).places.map((p) => p.color), ['amber', 'amber', 'blue']);
});

test('removePlace: miejsce, sekcje (start i cel), historia; wejście bez zmian', () => {
  const S = deepFreeze(base());
  const before = JSON.stringify(S);
  const R = removePlace(S, 'p1');
  assert.deepEqual(R.places.map((p) => p.id), ['p2']);
  assert.deepEqual(R.sections.map((x) => x.id), ['s3']);
  assert.deepEqual(R.history.map((h) => `${h.k}:${h.id}`), ['place:p2', 'stop:p1']);
  assert.equal(JSON.stringify(S), before);
});

test('isPinned / pinToHome / unpinFromHome', () => {
  const S = deepFreeze(base());
  assert.equal(isPinned(S, 'p1'), true);
  const T = unpinFromHome(S, 'p1');
  assert.deepEqual(T.sections.map((x) => x.id), ['s2', 's3', 's4']);
  assert.equal(isPinned(T, 'p1'), false);
  const U = pinToHome(T, 'p1', 'new');
  assert.deepEqual(U.sections.at(-1), { id: 'new', name: '→ Praca', from: { type: 'gps' }, to: { type: 'place', id: 'p1' }, rFrom: 500, rTo: 500, tram: true, bus: true, hidden: [], sort: 'dep' });
  assert.equal(pinToHome(S, 'p1', 'x'), S);
  assert.equal(pinToHome(S, 'brak', 'x'), S);
});

test('addPlace: kolor, sekcja, promień', () => {
  const S = deepFreeze(base());
  const A = addPlace(S, { id: 'n', name: 'Nowa', lat: 1, lon: 2 });
  assert.equal(A.places.at(-1).color, 'green');
  assert.equal(A.sections.length, 4);
  const B = addPlace(S, { id: 'n', name: 'Nowa', lat: 1, lon: 2, color: 'teal' }, { withSection: true, sectionId: 'sx', radius: 300 });
  assert.equal(B.places.at(-1).color, 'teal');
  assert.deepEqual([B.sections.at(-1).id, B.sections.at(-1).rFrom, B.sections.at(-1).rTo], ['sx', 300, 300]);
  assert.equal(B.settings.radius, 500);
  assert.equal(addPlace(S, { id: 'n', name: 'N', lat: 1, lon: 2, color: 'zielony' }).places.at(-1).color, 'green');
});

test('updatePlace: patch, id i zły kolor ignorowane', () => {
  const S = deepFreeze(base());
  const U = updatePlace(S, 'p1', { name: 'Biuro', color: 'blue', id: 'zly' });
  assert.deepEqual(U.places[0], { id: 'p1', name: 'Biuro', lat: 52.4, lon: 16.9, color: 'blue' });
  assert.equal(updatePlace(S, 'p1', { color: 'x' }).places[0].color, 'amber');
});

test('nextColor', () => {
  assert.equal(nextColor([{ color: 'amber' }, { color: 'red' }]), 'green');
  assert.equal(nextColor([]), 'amber');
  const all = PIN_COLORS.map(([k]) => ({ color: k }));
  assert.equal(nextColor(all), 'amber');
  assert.equal(nextColor([...all, { color: 'amber' }]), 'red');
});

test('pinLetter / pinName / inkFor', () => {
  assert.equal(pinLetter('  półwiejska'), 'P');
  assert.equal(pinLetter('<img>'), '<');
  assert.equal(pinLetter(''), '•');
  assert.equal(pinLetter('  '), '•');
  assert.equal(pinLetter('😀x'), '😀');
  assert.equal(pinLetter('łąka'), 'Ł');
  assert.equal(pinName({ nearestAddrLabel: 'Półwiejska 42', nearestStopName: 'X', count: 2 }), 'Półwiejska 42');
  assert.equal(pinName({ nearestAddrLabel: null, nearestStopName: 'Rondo Kaponiera', count: 2 }), 'przy: Rondo Kaponiera');
  assert.equal(pinName({ count: 2 }), 'Pinezka 3');
  assert.equal(inkFor('#ffb627'), '#141414');
  assert.equal(inkFor('#3e7bfa'), '#ffffff');
});
