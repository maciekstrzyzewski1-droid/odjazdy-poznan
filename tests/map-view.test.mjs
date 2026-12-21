import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { viewMap, startView, startFor } from '../app/map-view.js';

const APP = new URL('../app/', import.meta.url);

test('viewMap: pełny ekran, GPS zostaje włączony, sprzątanie przez after', () => {
  const out = viewMap({}, {});
  assert.deepEqual([out.title, out.gps, out.full, typeof out.after], ['Mapa', true, true, 'function']);
  assert.match(out.html, /<input type="search" id="map-q"/);
});

const PIN = { id: 'p1', name: 'Praca', lat: 52.41, lon: 16.92, color: 'amber' };
const ctxWith = ({ places = [PIN], pos = null } = {}) => ({ getS: () => ({ places }), GPS: { pos }, POZNAN: [52.4064, 16.9252] });
const PT = { lat: 52.40112, lon: 16.92827, label: 'Półwiejska 42' };
const LAST = { center: { lat: 52.5, lng: 17 }, zoom: 12 };
const FIX = { lat: 52.39, lon: 16.9, acc: 20 };

test('startView: pinezka z adresu > punkt > ostatni widok > GPS > miasto', () => {
  const pin = { center: [52.41, 16.92], zoom: 16 };
  assert.deepEqual(startView(ctxWith({ pos: FIX }), { placeId: 'p1', pt: PT }, LAST), pin);
  assert.deepEqual(startView(ctxWith({ pos: FIX }), { pt: PT }, LAST), { center: [52.40112, 16.92827], zoom: 17 });
  assert.equal(startView(ctxWith({ pos: FIX }), {}, LAST), LAST);
  assert.deepEqual(startView(ctxWith({ pos: FIX }), {}, null), { center: [52.39, 16.9], zoom: 15 });
  assert.deepEqual(startView(ctxWith(), {}, null), { center: [52.4064, 16.9252], zoom: 13, atCity: true });
});
test('startView: usunięta pinezka w adresie → widok jak bez niej', () => {
  assert.equal(startView(ctxWith({ places: [] }), { placeId: 'p1' }, LAST), LAST);
  assert.equal(startView(ctxWith({ places: [] }), { placeId: 'p1' }, null).atCity, true);
});
test('startFor: wybrany start zostaje; równy celowi albo z usuniętej pinezki → moja lokalizacja', () => {
  const gps = { type: 'gps' }, pin = { type: 'place', id: 'p1' }, stop = { type: 'stop', name: 'Rondo Kaponiera' };
  assert.equal(startFor(ctxWith(), pin, stop), stop);
  assert.equal(startFor(ctxWith(), stop, pin), pin);
  assert.deepEqual(startFor(ctxWith(), pin, gps), gps);
  assert.deepEqual(startFor(ctxWith(), pin, { ...pin }), gps);
  assert.deepEqual(startFor(ctxWith(), stop, { ...stop }), gps);
  assert.deepEqual(startFor(ctxWith({ places: [] }), stop, pin), gps);
});

// Plik spoza SHELL_FILES = aplikacja (albo mapa) nie uruchomi się bez internetu po aktualizacji.
test('sw.js: każdy plik .js i .css z app/ (także Leaflet) jest w SHELL_FILES', () => {
  const sw = fs.readFileSync(new URL('sw.js', APP), 'utf8');
  const list = [.../SHELL_FILES = \[([^\]]*)\]/.exec(sw)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const files = fs.readdirSync(APP, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.(js|css)$/.test(f) && f !== 'sw.js');
  assert.deepEqual(files.filter((f) => !list.includes(f)), []);
  assert.deepEqual(list.filter((f) => f !== './' && !fs.existsSync(new URL(f, APP))), []);
});
