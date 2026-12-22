import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState, allowGps, readImport, IMPORT_MAX_BYTES, DEFAULT_SETTINGS } from '../app/state.js';

test('normalizeState: puste wejście daje domyślny stan', () => {
  const s = normalizeState(null);
  assert.deepEqual(s.places, []);
  assert.deepEqual(s.sections, []);
  assert.deepEqual(s.settings, DEFAULT_SETTINGS);
});
test('normalizeState: odrzuca złe miejsca i przycina wartości', () => {
  const s = normalizeState({ places: [{ id: 'a', name: 'Dom', lat: 52.4, lon: 16.9 }, { id: 'b', name: 'X', lat: 'zle', lon: 1 }],
    settings: { speed: 999, detour: 0 } });
  assert.equal(s.places.length, 1);
  assert.equal(s.settings.speed, 140);
  assert.equal(s.settings.detour, 1);
});
test('normalizeState: „Pieszo” domyślnie włączone, wyłączenie się zapamiętuje', () => {
  assert.equal(normalizeState(null).settings.walk, true);
  assert.equal(normalizeState({ settings: { walk: false } }).settings.walk, false);
});

const SEC = { id: 's1', name: 'Do domu', from: { type: 'gps' } };
test('normalizeState: stare „recent” zamienia się w historię przystanków (bez klucza recent)', () => {
  const s = normalizeState({ recent: ['Rondo Kaponiera', 'Most Teatralny'] }, 1_000_000);
  assert.equal(s.history.length, 2);
  assert.equal(s.history[0].id, 'Rondo Kaponiera');
  assert.equal(s.history[0].k, 'stop');
  assert.deepEqual(s.history[0].t, [1_000_000]);
  assert.deepEqual(s.history[1].t, [940_000]);
  assert.equal('recent' in s, false);
});
test('normalizeState: istniejąca historia wygrywa z recent, brak obu daje pustą historię', () => {
  const h = [{ k: 'stop', id: 'A', label: 'A', t: [5] }];
  assert.deepEqual(normalizeState({ history: h, recent: ['B'] }, 9).history, h);
  assert.deepEqual(normalizeState({ history: [], recent: ['B'] }, 9).history, []);
  assert.deepEqual(normalizeState(null).history, []);
});
test('normalizeState: cel „point” – poprawny zostaje, z pustą etykietą odrzucony', () => {
  const to = { type: 'point', lat: 52.4, lon: 16.9, label: 'Półwiejska 42' };
  assert.deepEqual(normalizeState({ sections: [{ ...SEC, to }] }).sections[0].to, to);
  assert.equal(normalizeState({ sections: [{ ...SEC, to: { ...to, label: '' } }] }).sections.length, 0);
  assert.equal(normalizeState({ sections: [{ ...SEC, to: { ...to, label: '   ' } }] }).sections.length, 0);
  assert.equal(normalizeState({ sections: [{ ...SEC, to: { ...to, lat: 95 } }] }).sections.length, 0);
  assert.equal(normalizeState({ sections: [{ ...SEC, to: { ...to, lon: NaN } }] }).sections.length, 0);
});
test('normalizeState: etykieta celu „point” ma 1–60 znaków po przycięciu; zapis bez spacji i obcych pól', () => {
  const to = { type: 'point', lat: 52.4, lon: 16.9, label: 'Półwiejska 42' };
  const keep = (label) => normalizeState({ sections: [{ ...SEC, to: { ...to, label } }] }).sections;
  assert.equal(keep('y'.repeat(61)).length, 0);
  assert.equal(keep('y'.repeat(5000)).length, 0);
  assert.equal(keep('y'.repeat(60))[0].to.label, 'y'.repeat(60));
  assert.equal(keep(`  ${'y'.repeat(60)}  `)[0].to.label, 'y'.repeat(60));
  const raw = { ...to, label: '  Półwiejska 42  ', junk: '<b>' };
  assert.deepEqual(normalizeState({ sections: [{ ...SEC, from: raw, to: null }] }).sections[0].from, to);
  assert.deepEqual(normalizeState({ sections: [{ ...SEC, to: raw }] }).sections[0].to, to);
});
test('normalizeState: walidacja wpisów historii', () => {
  const long = 'x'.repeat(80);
  const s = normalizeState({ history: [
    { k: 'zly', id: 'x', label: 'x', t: [1] },
    { k: 'stop', id: '', label: 'x', t: [1] },
    { k: 'stop', id: 'x', label: '  ', t: [1] },
    { k: 'stop', id: 'x', label: 'x', t: [] },
    { k: 'stop', id: 'x', label: 'x', t: ['a'] },
    { k: 'addr', id: 'a|1', label: `  ${long}  `, lat: 52.4, lon: 16.9, t: [3, 2, NaN] },
    { k: 'addr', id: 'b|1', label: 'b', lat: 99, lon: 16.9, t: [3] },
    { k: 'addr', id: 'c|1', label: 'c', t: [3] },
    { k: 'stop', id: 'Most', label: 'Most', lat: 99, lon: 16.9, t: [3] },
    { k: 'place', id: 'p', label: 'P', t: [4] },
  ] }, 10);
  // adres bez poprawnych współrzędnych odpada (adres w historii ma działać przed wczytaniem listy adresów)
  assert.deepEqual(s.history.map((h) => h.id), ['a|1', 'Most', 'p']);
  assert.equal(s.history[0].label.length, 60);
  assert.deepEqual(s.history[0].t, [3, 2]);
  assert.equal('lat' in s.history[1], false);
});
test('normalizeState: scala duplikaty k+id i przycina do 30 czasów i 200 pozycji', () => {
  const dup = normalizeState({ history: [
    { k: 'stop', id: 'A', label: 'A', t: [5, 1] }, { k: 'stop', id: 'A', label: 'A', t: [9, 3] }] }, 100);
  assert.equal(dup.history.length, 1);
  assert.deepEqual(dup.history[0].t, [9, 5, 3, 1]);
  const many = Array.from({ length: 250 }, (_, i) => ({ k: 'stop', id: `s${i}`, label: `s${i}`, t: [1000 + i] }));
  assert.equal(normalizeState({ history: many }, 2000).history.length, 200);
  const t = Array.from({ length: 40 }, (_, i) => 100 - i);
  assert.equal(normalizeState({ history: [{ k: 'stop', id: 'A', label: 'A', t }] }, 200).history[0].t.length, 30);
});

test('zgoda mapy: domyślnie brak, także u osób ze zgodą sekcji', () => {
  assert.equal(normalizeState(null).settings.mapGpsOk, false);
  assert.equal(normalizeState({ settings: { gpsOk: true } }).settings.mapGpsOk, false);
});
test('allowGps: zgoda sekcji nie włącza mapy, zgoda mapy nie włącza sekcji; bez mutacji', () => {
  const s = normalizeState(null);
  const flags = ({ settings }) => [settings.gpsOk, settings.mapGpsOk];
  assert.deepEqual(flags(allowGps(s, 'gpsOk')), [true, false]);
  assert.deepEqual(flags(allowGps(s, 'mapGpsOk')), [false, true]);
  assert.deepEqual(flags(s), [false, false]);
  assert.equal(allowGps(s, 'rt2'), s); // nieznana zgoda – bez zmian
});

const fileOf = (data, size) => { const text = JSON.stringify(data); return { size: size ?? text.length, text: async () => text }; };
test('readImport: zgody i adres pośrednika zostają takie, jak na urządzeniu', async () => {
  const device = normalizeState({ settings: { gpsOk: false, mapGpsOk: true, rtUrl: 'https://moj.example/rt', speed: 80 } });
  const file = { places: [{ id: 'a', name: 'Dom', lat: 52.4, lon: 16.9 }], settings: { gpsOk: true, mapGpsOk: false, rtUrl: 'https://obcy.example/rt', speed: 95 } };
  const s = await readImport(fileOf(file), device);
  assert.deepEqual([s.settings.gpsOk, s.settings.mapGpsOk, s.settings.rtUrl], [false, true, 'https://moj.example/rt']);
  assert.deepEqual([s.settings.speed, s.places[0].name], [95, 'Dom']); // reszta z pliku
  const fresh = await readImport(fileOf({ settings: { gpsOk: true, mapGpsOk: true, rtUrl: 'https://obcy.example/rt' } }), normalizeState(null));
  assert.deepEqual([fresh.settings.gpsOk, fresh.settings.mapGpsOk, fresh.settings.rtUrl], [false, false, '']);
});
test('readImport: za duży plik odrzucony przed odczytem', async () => {
  const file = { size: IMPORT_MAX_BYTES + 1, text: () => { throw new Error('plik został odczytany'); } };
  await assert.rejects(readImport(file, normalizeState(null)), /^Error: Plik jest za duży$/);
  await assert.rejects(readImport({ size: 3, text: async () => 'abc' }, normalizeState(null)), SyntaxError);
});
