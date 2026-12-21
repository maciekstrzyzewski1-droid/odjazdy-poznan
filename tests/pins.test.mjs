import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { normalizeState } from '../app/state.js';
import { PIN_COLORS, PIN_COLOR_NAMES, inkFor, isPinColor } from '../app/util.js';
import { addPlace, updatePlace, removePlace, removePlaceMsg, isPinned, pinToHome, unpinFromHome, nextColor, pinLetter, pinName, swatchesHtml, colorByArrow } from '../app/pins.js';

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

test('removePlace: stan bez historii → pusta historia, reszta jak zwykle', () => {
  const { history: _none, ...rest } = base();
  const R = removePlace(deepFreeze(rest), 'p1');
  assert.deepEqual(R.history, []);
  assert.deepEqual(R.places.map((p) => p.id), ['p2']);
  assert.deepEqual(R.sections.map((x) => x.id), ['s3']);
});

test('removePlaceMsg: pytanie wymienia dokładnie te sekcje, które znikną', () => {
  const S = deepFreeze(base());
  assert.equal(removePlaceMsg(S, 'p1'), 'Usunąć „Praca”? Używają go sekcje: s1, s2, s4 – zostaną też usunięte.');
  assert.equal(removePlaceMsg({ ...S, sections: [] }, 'p1'), 'Usunąć „Praca”?');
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
  const C = addPlace(S, { id: 'n', name: 'Nowa', lat: 1, lon: 2 }, { withSection: true, sectionId: 'sy' }); // bez radius → settings.radius
  assert.deepEqual([C.sections.at(-1).id, C.sections.at(-1).rFrom, C.sections.at(-1).rTo], ['sy', 500, 500]);
  assert.equal(addPlace(S, { id: 'n', name: 'N', lat: 1, lon: 2, color: 'zielony' }).places.at(-1).color, 'green');
});

test('updatePlace: patch, id i zły kolor ignorowane', () => {
  const S = deepFreeze(base());
  const U = updatePlace(S, 'p1', { name: 'Biuro', color: 'blue', id: 'zly' });
  assert.deepEqual(U.places[0], { id: 'p1', name: 'Biuro', lat: 52.4, lon: 16.9, color: 'blue' });
  assert.equal(updatePlace(S, 'p1', { color: 'x' }).places[0].color, 'amber');
  // zły kolor (także undefined) nie blokuje reszty zmian i nie kasuje dotychczasowego koloru; patch zostaje nietknięty
  for (const color of ['x', undefined]) {
    const patch = deepFreeze({ name: 'Biuro', color });
    assert.deepEqual(updatePlace(S, 'p1', patch).places[0], { id: 'p1', name: 'Biuro', lat: 52.4, lon: 16.9, color: 'amber' });
  }
});

test('isPinColor: tylko klucze z PIN_COLORS', () => {
  for (const [k, hex] of PIN_COLORS) {
    assert.equal(isPinColor(k), true, k);
    assert.equal(isPinColor(hex), false, hex);
  }
  for (const bad of ['', 'zielony', 'AMBER', 'toString', null, undefined, 0, ['amber']]) assert.equal(isPinColor(bad), false, String(bad));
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
  // nazwa podpowiedziana z przystanku: litera przystanku, nie „P” od „przy: ”
  assert.equal(pinLetter('przy: Rondo Kaponiera'), 'R');
  assert.equal(pinLetter(pinName({ nearestStopName: 'Śródka', count: 0 })), 'Ś');
  assert.equal(pinLetter('przy:'), 'P');
  assert.equal(pinLetter('przy: '), 'P');
  assert.equal(pinLetter('przystań'), 'P');
  assert.equal(pinName({ nearestAddrLabel: 'Półwiejska 42', nearestStopName: 'X', count: 2 }), 'Półwiejska 42');
  assert.equal(pinName({ nearestAddrLabel: null, nearestStopName: 'Rondo Kaponiera', count: 2 }), 'przy: Rondo Kaponiera');
  assert.equal(pinName({ count: 2 }), 'Pinezka 3');
  assert.equal(inkFor('#ffb627'), '#141414');
  assert.equal(inkFor('#3e7bfa'), '#ffffff');
});

// Kolory w CSS (.c-<klucz> { --pin; --ink }) to druga kopia PIN_COLORS – test pilnuje, żeby się nie rozjechały.
test('style.css: każda klasa .c-<klucz> ma kolor z PIN_COLORS i napis z inkFor (i nie ma innych)', () => {
  const css = fs.readFileSync(new URL('../app/style.css', import.meta.url), 'utf8');
  const rules = new Map([...css.matchAll(/\.c-([a-z]+)\s*\{([^}]*)\}/g)].map((m) => [m[1], m[2]]));
  assert.deepEqual([...rules.keys()], PIN_COLORS.map(([k]) => k));
  for (const [k, hex] of PIN_COLORS) {
    const decl = Object.fromEntries(rules.get(k).split(';').map((d) => d.split(':').map((x) => x.trim())).filter(([p]) => p));
    assert.equal(decl['--pin']?.toLowerCase(), hex, `.c-${k} --pin`);
    assert.equal(decl['--ink']?.toLowerCase(), inkFor(hex), `.c-${k} --ink`);
  }
});

test('PIN_COLOR_NAMES: polska nazwa dla każdego koloru, bez powtórzeń', () => {
  assert.deepEqual(Object.keys(PIN_COLOR_NAMES), PIN_COLORS.map(([k]) => k));
  const names = Object.values(PIN_COLOR_NAMES);
  assert.equal(new Set(names).size, names.length);
  assert.equal(PIN_COLOR_NAMES.amber, 'bursztynowy');
  assert.equal(PIN_COLOR_NAMES.slate, 'grafitowy');
});

test('colorByArrow: strzałki w prawo i w dół dalej, w lewo i w górę wstecz, z zawijaniem', () => {
  assert.equal(colorByArrow('amber', 'ArrowRight'), 'red');
  assert.equal(colorByArrow('amber', 'ArrowDown'), 'red');
  assert.equal(colorByArrow('red', 'ArrowLeft'), 'amber');
  assert.equal(colorByArrow('red', 'ArrowUp'), 'amber');
  assert.equal(colorByArrow('slate', 'ArrowRight'), 'amber');
  assert.equal(colorByArrow('amber', 'ArrowLeft'), 'slate');
  for (const key of ['Enter', ' ', 'Tab', 'a']) assert.equal(colorByArrow('amber', key), null, key);
});

test('swatchesHtml: radiogroup z 8 przyciskami, zaznaczony dokładnie jeden', () => {
  const html = swatchesHtml('teal', 'pl-color-l');
  assert.match(html, /^<div class="swatches" role="radiogroup" aria-labelledby="pl-color-l">/);
  const btns = [...html.matchAll(/<button type="button" class="sw c-([a-z]+)" role="radio" aria-checked="(true|false)" tabindex="(0|-1)" aria-label="([^"]+)" data-color="([a-z]+)"><\/button>/g)];
  assert.equal(btns.length, PIN_COLORS.length);
  assert.deepEqual(btns.map((m) => m[1]), PIN_COLORS.map(([k]) => k));
  assert.deepEqual(btns.map((m) => m[5]), PIN_COLORS.map(([k]) => k));
  assert.deepEqual(btns.map((m) => m[4]), PIN_COLORS.map(([k]) => PIN_COLOR_NAMES[k]));
  assert.deepEqual(btns.filter((m) => m[2] === 'true').map((m) => m[1]), ['teal']);
  assert.deepEqual(btns.filter((m) => m[3] === '0').map((m) => m[1]), ['teal']); // Tab wchodzi tylko na zaznaczoną
  assert.match(swatchesHtml('amber', '"><x'), /aria-labelledby="&quot;&gt;&lt;x"/);
  assert.equal([...swatchesHtml('nieznany', 'l').matchAll(/aria-checked="true"/g)].length, 0);
});
