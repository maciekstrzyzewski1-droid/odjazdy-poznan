// Położenie GPS z podstawionymi document i navigator.
import { test, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import { GPS, startGps, stopGps } from '../app/gps.js';

const saved = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
const calls = { watch: 0, clear: 0, ok: null };
const geolocation = {
  watchPosition: (ok) => { calls.watch++; calls.ok = ok; return 7; },
  clearWatch: () => { calls.clear++; },
};
const setNavigator = (value) => Object.defineProperty(globalThis, 'navigator', { value, configurable: true });
beforeEach(() => {
  setNavigator({ geolocation });
  globalThis.document = { hidden: false };
  stopGps();
  Object.assign(calls, { watch: 0, clear: 0, ok: null });
});
after(() => { Object.defineProperty(globalThis, 'navigator', saved); delete globalThis.document; });

test('GPS nie startuje, gdy strona jest ukryta; po powrocie tak', () => {
  document.hidden = true;
  startGps(() => {});
  assert.deepEqual([calls.watch, GPS.watch], [0, null]);
  document.hidden = false;
  startGps(() => {});
  startGps(() => {}); // drugie wywołanie nie włącza drugiego odczytu
  assert.deepEqual([calls.watch, GPS.watch], [1, 7]);
});
test('GPS: nowa pozycja woła onChange, zatrzymanie kasuje pozycję', () => {
  let changed = 0;
  startGps(() => { changed++; });
  calls.ok({ coords: { latitude: 52.4, longitude: 16.9, accuracy: 12 } });
  assert.deepEqual([changed, GPS.pos.lat, GPS.pos.acc], [1, 52.4, 12]);
  stopGps();
  assert.deepEqual([calls.clear, GPS.pos, GPS.watch], [1, null, null]);
});
test('GPS: przeglądarka bez lokalizacji → komunikat', () => {
  setNavigator({});
  startGps(() => {});
  assert.equal(GPS.err, 'Ta przeglądarka nie udostępnia lokalizacji');
});
