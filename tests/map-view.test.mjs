import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { viewMap, startView, startFor, routesQuery, tapHoldFor, loadLeaflet } from '../app/map-view.js';

const APP = new URL('../app/', import.meta.url);

test('viewMap: pełny ekran, sprzątanie przez after; GPS zostaje włączony tylko przy zgodzie mapy', () => {
  const view = (settings) => viewMap({ getS: () => ({ settings }) }, {});
  const out = view({ gpsOk: false, mapGpsOk: true });
  assert.deepEqual([out.title, out.gps, out.full, typeof out.after], ['Mapa', true, true, 'function']);
  assert.match(out.html, /<input type="search" id="map-q"/);
  assert.equal(view({ gpsOk: true, mapGpsOk: false }).gps, false);
});

const PIN = { id: 'p1', name: 'Praca', lat: 52.41, lon: 16.92, color: 'amber' };
const ctxWith = ({ places = [PIN], pos = null, mapGpsOk = true } = {}) => ({
  getS: () => ({ places, settings: { radius: 400, gpsOk: true, mapGpsOk } }), GPS: { pos }, POZNAN: [52.4064, 16.9252],
});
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
test('startView: bez zgody mapy pozycja GPS (np. z sekcji) nie centruje mapy', () => {
  assert.deepEqual(startView(ctxWith({ pos: FIX, mapGpsOk: false }), {}, null), { center: [52.4064, 16.9252], zoom: 13, atCity: true });
});
test('routesQuery: trasy na mapie pytają o zgodę mapy i poszerzają promień z ustawień', () => {
  const to = { type: 'place', id: 'p1' };
  const q = routesQuery(ctxWith(), to, { type: 'gps' });
  assert.deepEqual([q.gpsKey, q.widen, q.rFrom, q.rTo, q.to], ['mapGpsOk', true, 400, 400, to]);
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

// Flagi L.Browser z Leafleta 1.9.4 (tak je liczy z user agenta).
const flags = (ua, { touch = true } = {}) => {
  const has = (s) => ua.toLowerCase().includes(s);
  const chrome = !has('edge') && has('chrome');
  return { touchNative: touch, mobile: has('mobile'), webkit: has('webkit'), chrome, safari: !chrome && has('safari') };
};
const IOS = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
test('tapHoldFor: przytrzymanie symulowane na iPhonie, także w aplikacji z ekranu głównego', () => {
  assert.equal(tapHoldFor(flags(`${IOS} Version/18.1 Mobile/15E148 Safari/604.1`)), true);
  assert.equal(tapHoldFor(flags(`${IOS} Mobile/15E148`)), true); // z ekranu głównego: bez słowa „Safari”
  assert.equal(tapHoldFor(flags(`${IOS} CriOS/143.0 Mobile/15E148 Safari/604.1`)), true);
});
test('tapHoldFor: Android i komputer mają własne contextmenu – bez symulacji, więc nigdy dwa okna naraz', () => {
  const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0 Mobile Safari/537.36';
  assert.equal(tapHoldFor(flags(android)), false);
  assert.equal(tapHoldFor(flags('Mozilla/5.0 (Android 15; Mobile; rv:145.0) Gecko/145.0 Firefox/145.0')), false);
  assert.equal(tapHoldFor(flags('Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/18.1 Safari/605.1.15', { touch: false })), false);
});

// document i window podstawione: skrypt „wczytuje się” od razu, ale Leaflet pojawia się tylko, gdy load go ustawi
const fakePage = (win, load) => ({
  createElement: () => ({}),
  head: { appendChild: (el) => { if (el.src) queueMicrotask(() => load(el, win)); } },
});
test('loadLeaflet: skrypt wczytany bez window.L → błąd dla użytkownika, a następna próba może się udać', async () => {
  const win = {};
  await assert.rejects(loadLeaflet(fakePage(win, (el) => el.onload()), win), /^Error: Nie udało się wczytać mapy$/);
  await assert.rejects(loadLeaflet(fakePage(win, (el) => el.onerror()), win), /Nie udało się wczytać mapy/);
  const L = { map: () => {} };
  assert.equal(await loadLeaflet(fakePage(win, (el) => { win.L = L; el.onload(); }), win), L);
  assert.equal(await loadLeaflet(null, win), L); // już wczytany – bez drugiego skryptu
});

// Pola nazw i wyszukiwania: rozszerzone sprawdzanie pisowni w przeglądarce wysyła wpisany tekst na serwer.
test('pola wyszukiwania i nazw mają wyłączone sprawdzanie pisowni', () => {
  const src = ['app.js', 'map-view.js'].map((f) => fs.readFileSync(new URL(f, APP), 'utf8')).join('\n');
  for (const id of ['stop-q', 'stop-to', 'pl-name', 'pt-q', 'se-name', 'np-name', 'map-q']) {
    assert.match(src, new RegExp(`<input [^\\n]*id="${id}"[^\\n]* spellcheck="false"`), id);
  }
});

// Plik spoza SHELL_FILES = aplikacja (albo mapa) nie uruchomi się bez internetu po aktualizacji.
test('sw.js: każdy plik .js i .css z app/ (także Leaflet) jest w SHELL_FILES', () => {
  const sw = fs.readFileSync(new URL('sw.js', APP), 'utf8');
  const list = [.../SHELL_FILES = \[([^\]]*)\]/.exec(sw)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const files = fs.readdirSync(APP, { recursive: true }).map((f) => f.replaceAll('\\', '/')).filter((f) => /\.(js|css)$/.test(f) && f !== 'sw.js');
  assert.deepEqual(files.filter((f) => !list.includes(f)), []);
  assert.deepEqual(list.filter((f) => f !== './' && !fs.existsSync(new URL(f, APP))), []);
});
