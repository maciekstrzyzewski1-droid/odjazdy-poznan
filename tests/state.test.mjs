import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeState, DEFAULT_SETTINGS } from '../app/state.js';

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
