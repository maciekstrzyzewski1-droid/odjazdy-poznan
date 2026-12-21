// Odjazdy Poznań – zakładka „Mapa”: pinezki, położenie GPS, wbijanie pinezek i okienka z trasami.
// Leaflet 1.9.4 wczytuje app.js (loadLeaflet); stan, zapytania i arkusze przychodzą w ctx.
import { esc } from './util.js';
import { nearestAddr } from './addr.js';
import { recordUse } from './search.js';
import { addPlace, removePlace, removePlaceMsg, isPinned, pinToHome, unpinFromHome, nextColor, pinLetter, pinName, swatchesHtml } from './pins.js';

const ZOOM = { city: 13, gps: 15, pin: 16, point: 17 };
const PIN_PX = 30;
const NAME_MAX = 60;
const NAME_ADDR_M = 40;    // nazwa z adresu: najbliższy numer do tylu metrów
const NAME_STOP_M = 300;   // inaczej „przy: przystanek”
const ADDR_WAIT_MS = 3000; // przy słabym zasięgu nie czekamy na listę adresów dłużej – nazwa z przystanku
const ROUTES_KEY = 'map-routes';
const PIN_GONE = 'Tej pinezki już nie ma';
const ROUTES_CONSENT = { who: 'Mapa', hint: 'Wolisz bez lokalizacji? W polu „Skąd” wybierz zapisane miejsce albo przystanek.' };
const LOCATE_CONSENT = { who: 'Mapa', hint: 'Mapa i pinezki działają też bez lokalizacji.' };
// „◎” jako SVG – znak z czcionki systemowej na każdym telefonie wygląda inaczej
const TARGET_ICON = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';

// Pamięć modułu – do zamknięcia aplikacji, nie w localStorage
let view = null;            // zamontowana mapa (nowy obiekt przy każdym render()); null poza zakładką
let remembered = null;      // ostatni widok { center, zoom }
let from = { type: 'gps' }; // „Skąd” w okienkach, wspólne dla wszystkich celów
let point = null;           // punkt z wyszukiwarki { lat, lon, label, to } – ciemny znacznik do stuknięcia obok albo wbicia pinezki
let routesTo = null;        // cel otwartego okienka z trasami

const $ = (sel, root) => root.querySelector(sel);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const findPlace = (ctx, id) => ctx.getS().places.find((p) => p.id === id);
const sameEp = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- wspólne z arkuszem miejsca (app.js) ----------
/**
 * Warstwa kafelków OpenStreetMap z wymaganą atrybucją.
 * @param {object} L Leaflet
 * @returns {object} L.TileLayer
 */
export const osmLayer = (L) => L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19, attribution: '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
});

/**
 * Usuwa mapę. Leaflet 1.9.4 zostawia po remove() zegar animacji przybliżenia (250 ms), który sięga do usuniętej
 * warstwy i rzuca TypeError; bez flagi _animatingZoom ten zegar nic już nie robi.
 * @param {object} map L.Map
 */
export function destroyMap(map) {
  map._animatingZoom = false;
  map.remove();
}

/**
 * Obsługa rzędu próbek ze swatchesHtml: zaznacza stukniętą i podaje jej klucz.
 * @param {HTMLElement} root element z jednym rzędem próbek
 * @param {(color: string) => void} onColor
 */
export function bindSwatches(root, onColor) {
  $('.swatches', root).addEventListener('click', (e) => {
    const sw = e.target.closest('[data-color]');
    if (!sw) return;
    for (const b of root.querySelectorAll('.swatches [data-color]')) b.setAttribute('aria-checked', String(b === sw));
    onColor(sw.dataset.color);
  });
}

// ---------- znaczniki ----------
// Nazwa pinezki pochodzi od użytkownika: na mapę trafia tylko przez textContent, title i aria-label, nigdy jako HTML.
function pinMarker(L, { lat, lon, cls, name, letter = pinLetter(name), onOpen = null }) {
  const html = document.createElement('span'); // nowy element dla każdego znacznika – Leaflet wstawia go bez kopiowania
  html.textContent = letter;
  const icon = L.divIcon({ className: `pin ${cls}`, html, iconSize: [PIN_PX, PIN_PX], iconAnchor: [PIN_PX / 2, PIN_PX / 2] });
  const m = L.marker([lat, lon], { icon, title: name, interactive: !!onOpen, keyboard: !!onOpen });
  if (!onOpen) return m;
  m.on('add', () => m.getElement().setAttribute('aria-label', name));
  m.on('click contextmenu', onOpen); // przytrzymanie pinezki też ją otwiera, zamiast wbijać drugą w tym samym miejscu
  m.on('keydown', (e) => {
    if (e.originalEvent.key !== 'Enter' && e.originalEvent.key !== ' ') return;
    e.originalEvent.preventDefault();
    onOpen();
  });
  return m;
}
function drawPins() {
  if (!view?.map) return;
  const { L, ctx, pins } = view;
  pins.clearLayers();
  for (const p of ctx.getS().places) pinMarker(L, { ...p, cls: `c-${p.color}`, onOpen: () => openPin(ctx, p.id) }).addTo(pins);
}
// jeden znacznik „na próbę” danego rodzaju (point – wynik wyszukiwania, draft – pinezka przed zapisaniem); null usuwa
function drawTemp(kind, opts) {
  if (!view?.map) return;
  view[kind]?.remove();
  view[kind] = opts ? pinMarker(view.L, opts).addTo(view.map) : null;
}
function setPoint(next) { point = next; drawPoint(); }
const drawPoint = () => drawTemp('point', point && { ...point, name: point.label, letter: '•', cls: 'temp' });
const drawDraft = ({ lat, lon, name, color }) => drawTemp('draft', { lat, lon, name, cls: `c-${color}` });

// ---------- położenie ----------
// Wołane przy każdym odświeżeniu (onRefresh): kropka i okrąg dokładności; centruje tylko raz, gdy ktoś na to czeka.
function syncGps() {
  if (!view) return;
  const { ctx, L, map } = view;
  if (ctx.getS().settings.gpsOk) ctx.startGps();
  if (!map) return;
  const { pos } = ctx.GPS;
  if (!pos) { view.gps?.group.remove(); view.gps = null; return; }
  const ll = [pos.lat, pos.lon];
  if (!view.gps) {
    const area = L.circle(ll, { radius: pos.acc, interactive: false, className: 'gps-area' });
    const dot = L.circleMarker(ll, { radius: 8, interactive: false, className: 'gps-dot' });
    view.gps = { area, dot, group: L.layerGroup([area, dot]).addTo(map) };
  } else {
    view.gps.area.setLatLng(ll).setRadius(pos.acc);
    view.gps.dot.setLatLng(ll);
  }
  if (!view.centerOnFix) return;
  view.centerOnFix = false;
  map.setView(ll, Math.max(map.getZoom(), ZOOM.gps));
}
function locate(ctx) {
  settle();
  if (!ctx.getS().settings.gpsOk) { consentSheet(ctx); return; }
  view.centerOnFix = true;
  syncGps();
  if (ctx.GPS.pos) return;
  ctx.toast(ctx.GPS.err || 'Ustalam Twoją lokalizację…');
}
function consentSheet(ctx) {
  ctx.openSheet(`${sheetHead('Moja lokalizacja')}<div class="card">${ctx.resultsHtml({ consent: true }, Date.now(), { consent: LOCATE_CONSENT })}</div>`, (root) => {
    // samą zgodę zapisuje wspólna obsługa gps-allow w app.js (i odświeża widok → syncGps)
    $('[data-act="gps-allow"]', root).addEventListener('click', () => { if (view) view.centerOnFix = true; ctx.closeSheet(); });
  });
}

// ---------- wbijanie pinezek ----------
function setAdding(on) {
  view.adding = on;
  view.hint.hidden = !on;
  view.addBtn.setAttribute('aria-pressed', String(on));
  view.canvas.classList.toggle('adding', on);
}
// kończy to, co w toku: tryb „Stuknij mapę”, pinezkę czekającą na nazwę i czekanie na pierwszą pozycję GPS
function settle() {
  if (!view) return;
  setAdding(false);
  view.job = null;
  view.centerOnFix = false;
  drawTemp('draft', null);
}
function suggestName(ctx, lat, lon) {
  const addr = ctx.getAddr();
  const stop = ctx.TT().nearStops(lat, lon, NAME_STOP_M)[0];
  return pinName({
    nearestAddrLabel: addr ? nearestAddr(addr, lat, lon, NAME_ADDR_M)?.label : null,
    nearestStopName: stop ? ctx.TT().stops[stop.i].name : null,
    count: ctx.getS().places.length,
  });
}
async function newPin(ctx, { lat, lng }, label = '') {
  settle();
  const v = view;
  const job = {};
  v.job = job;
  const draft = { lat, lon: lng, color: nextColor(ctx.getS().places) };
  drawDraft({ ...draft, name: label }); // widać od razu, gdzie trafi pinezka – także gdy adresy wczytują się powoli
  if (!label) {
    await Promise.race([ctx.ensureAddr(), wait(ADDR_WAIT_MS)]);
    if (view !== v || v.job !== job) return; // w międzyczasie inna zakładka, inna pinezka albo okienko
  }
  newPinSheet(ctx, { ...draft, name: (label || suggestName(ctx, lat, lng)).slice(0, NAME_MAX) });
}
function newPinSheet(ctx, start) {
  let color = start.color;
  drawDraft(start);
  ctx.openSheet(`<h2>Nowa pinezka</h2>
    <label class="field"><span>Nazwa</span><input type="text" id="np-name" maxlength="${NAME_MAX}" value="${esc(start.name)}" autocomplete="off"></label>
    <div class="field"><span id="np-color-l">Kolor</span>${swatchesHtml(color, 'np-color-l')}</div>
    <label class="check"><input type="checkbox" id="np-home"> Pokaż też na ekranie Trasy</label>
    <div class="btns" style="margin-top:14px">
      <button class="btn" data-act="sheet-close">Anuluj</button>
      <button class="btn primary" id="np-save">Zapisz</button>
    </div>`, (root) => {
    const input = $('#np-name', root);
    const preview = () => drawDraft({ ...start, color, name: input.value });
    input.addEventListener('input', preview);
    bindSwatches(root, (c) => { color = c; preview(); });
    $('#np-save', root).addEventListener('click', () => {
      const name = input.value.trim();
      if (!name) { ctx.toast('Podaj nazwę pinezki'); return; }
      const id = ctx.uid();
      ctx.setS(addPlace(ctx.getS(), { id, name, lat: start.lat, lon: start.lon, color }, { withSection: $('#np-home', root).checked, sectionId: ctx.uid() }));
      setPoint(null);
      drawPins();
      openPin(ctx, id);
    });
    return () => drawTemp('draft', null);
  });
}

// ---------- okienka z trasami ----------
const sheetHead = (name, dot = '') => `<div class="sheet-h"><h2>${dot}${esc(name)}</h2><button class="icon-btn" data-act="sheet-close" aria-label="Zamknij">✕</button></div>`;
// „Skąd” z pamięci; pinezka usunięta albo taka sama jak cel → moja lokalizacja
function startFor(ctx, to) {
  if (from.type === 'place' && !findPlace(ctx, from.id)) from = { type: 'gps' };
  return sameEp(from, to) ? { type: 'gps' } : from;
}
function routesHtml(ctx, to) {
  const { radius, window: windowMin } = ctx.getS().settings;
  const now = Date.now();
  const q = { from: startFor(ctx, to), to, rFrom: radius, rTo: radius, tram: true, bus: true, hidden: [], sort: 'dep' };
  return ctx.resultsHtml(ctx.runQuery(q, now, windowMin), now, { consent: ROUTES_CONSENT });
}
function bindFrom(ctx, root, to) {
  const sel = $('#mr-from', root);
  const sync = () => { sel.innerHTML = ctx.epOptions(startFor(ctx, to), { allowNone: false }); };
  const choose = (ep) => {
    const ok = !sameEp(ep, to);
    if (ok) from = ep; else ctx.toast('Start i cel są takie same');
    sync();
    ctx.refreshLive();
    return ok;
  };
  sel.addEventListener('change', () => {
    const { value } = sel;
    if (value === 'pick') {
      sync(); // do czasu wyboru zostaje dotychczasowy start
      ctx.pickTarget((s) => choose(ctx.epOf(s)), root, { title: 'Skąd' });
      return;
    }
    const ep = ctx.parseEp(value);
    if (ep) choose(ep); // „keep” – bez zmian
  });
}
function routesSheet(ctx, { name, dot, to, buttons }, bind) {
  ctx.openSheet(`${sheetHead(name, dot)}
    <label class="field"><span>Skąd</span><select id="mr-from">${ctx.epOptions(startFor(ctx, to), { allowNone: false })}</select></label>
    <div class="card">${ctx.live(ROUTES_KEY, () => routesHtml(ctx, to))}</div>
    <div class="sheet-f btns">${buttons}</div>`, (root) => {
    routesTo = to;
    bindFrom(ctx, root, to);
    bind(root);
    return () => { routesTo = null; };
  });
}
function openPin(ctx, id) {
  settle();
  const pin = findPlace(ctx, id);
  if (!pin) { ctx.toast(PIN_GONE); return; }
  const S = ctx.getS();
  ctx.setS({ ...S, history: recordUse(S.history, { k: 'place', id, label: pin.name, lat: pin.lat, lon: pin.lon }, Date.now()) });
  const homeLabel = () => (isPinned(ctx.getS(), id) ? 'Odepnij' : 'Przypnij na Trasy');
  routesSheet(ctx, {
    name: pin.name, dot: `<span class="cdot c-${esc(pin.color)}" aria-hidden="true"></span>`, to: { type: 'place', id },
    buttons: `<button class="btn" id="mr-home">${homeLabel()}</button><button class="btn" id="mr-edit">Edytuj</button><button class="btn danger" id="mr-del">Usuń</button>`,
  }, (root) => {
    $('#mr-home', root).addEventListener('click', (e) => {
      const was = isPinned(ctx.getS(), id);
      ctx.setS(was ? unpinFromHome(ctx.getS(), id) : pinToHome(ctx.getS(), id, ctx.uid()));
      e.currentTarget.textContent = homeLabel();
      ctx.toast(was ? 'Odpięto z ekranu Trasy' : 'Przypięto na ekran Trasy');
    });
    $('#mr-edit', root).addEventListener('click', () => ctx.placeSheet(id));
    $('#mr-del', root).addEventListener('click', () => {
      if (!confirm(removePlaceMsg(ctx.getS(), id))) return;
      ctx.setS(removePlace(ctx.getS(), id));
      ctx.closeSheet();
      drawPins();
    });
  });
}
function openPoint(ctx) {
  settle();
  const { lat, lon, label, to } = point;
  const board = to.type === 'stop' ? `<a class="btn" href="#/stop/${encodeURIComponent(to.name)}">Tablica odjazdów</a>` : '';
  routesSheet(ctx, { name: label, to, buttons: `${board}<button class="btn primary" id="mr-pin">Wbij pinezkę tutaj</button>` }, (root) => {
    $('#mr-pin', root).addEventListener('click', () => newPin(ctx, { lat, lng: lon }, label));
  });
}
function showPoint(ctx, p) {
  setPoint({ ...p, onOpen: () => openPoint(ctx) });
  view.map?.setView([p.lat, p.lon], ZOOM.point);
  openPoint(ctx);
}

// ---------- pole wyszukiwania ----------
function pickOnMap(ctx, s) {
  if (s.k === 'place') {
    view.map?.setView([s.lat, s.lon], ZOOM.pin);
    openPin(ctx, s.id);
    return false; // użycie pinezki zapisuje samo okienko – bez liczenia dwa razy
  }
  const { lat, lon } = s.k === 'stop' ? ctx.TT().groupByName.get(s.id) : s; // przystanek ze starej historii nie ma współrzędnych
  showPoint(ctx, { lat, lon, label: s.label, to: ctx.epOf(s) });
  return true;
}
// Podpowiedzi zasłaniają mapę, więc widać je tylko, gdy pole jest w użyciu (klasa .open), a nie po późnym wczytaniu adresów.
function mountMapSearch(ctx, root, on) {
  const box = $('.map-search', root);
  const input = $('#map-q', root);
  const open = () => box.classList.add('open');
  const close = () => box.classList.remove('open');
  for (const type of ['focus', 'click', 'input']) on(input, type, open);
  on(box, 'keydown', (e) => { if (e.key === 'Escape') { close(); input.blur(); } });
  on(box, 'focusout', (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) close(); });
  on(document, 'pointerdown', (e) => { if (!box.contains(e.target)) close(); });
  return ctx.mountSearch(input, $('#map-sg', root), ctx.searchOpts((s) => {
    input.value = '';
    input.blur();
    close();
    return pickOnMap(ctx, s);
  }));
}

// ---------- mapa ----------
// Dokąd patrzy mapa na starcie; atCity = tylko domyślny widok miasta, więc pierwsza pozycja GPS może go zastąpić.
function startView(ctx, { placeId, pt }) {
  const pin = placeId ? findPlace(ctx, placeId) : null;
  if (pin) return { center: [pin.lat, pin.lon], zoom: ZOOM.pin };
  if (pt) return { center: [pt.lat, pt.lon], zoom: ZOOM.point };
  if (remembered) return remembered;
  const { pos } = ctx.GPS;
  return pos ? { center: [pos.lat, pos.lon], zoom: ZOOM.gps } : { center: ctx.POZNAN, zoom: ZOOM.city, atCity: true };
}
function createMap(L, params) {
  const v = view;
  const { ctx, canvas } = v;
  const start = startView(ctx, params);
  const map = L.map(canvas, { zoomControl: false }).setView(start.center, start.zoom);
  osmLayer(L).addTo(map);
  L.control.zoom({ position: 'bottomleft', zoomInTitle: 'Przybliż', zoomOutTitle: 'Oddal' }).addTo(map);
  Object.assign(v, { L, map, pins: L.layerGroup().addTo(map), centerOnFix: !!start.atCity });
  map.on('movestart', () => { v.centerOnFix = false; }); // ktoś przesunął mapę – nie wyrywamy mu jej z ręki
  map.on('contextmenu', (e) => newPin(ctx, e.latlng.wrap())); // prawy przycisk i przytrzymanie palca
  map.on('click', (e) => { if (v.adding) newPin(ctx, e.latlng.wrap()); else setPoint(null); }); // stuknięcie obok chowa znacznik z wyszukiwarki
  v.resize = new ResizeObserver(() => map.invalidateSize());
  v.resize.observe(canvas);
  requestAnimationFrame(() => { if (view === v) map.invalidateSize(); });
  v.addBtn.disabled = false;
  v.gpsBtn.disabled = false;
  drawPins();
  drawPoint();
  syncGps();
}
// Cel z adresu (#/map/<id>, #/map?pt=…) otwieramy raz: adres wraca do #/map, więc ponowne render()
// (powrót do aplikacji, zapis w arkuszu) nie otwiera okienka drugi raz i nie dolicza użycia.
function openTarget(ctx, { placeId, pt }) {
  if (!placeId && !pt) return;
  history.replaceState(null, '', '#/map');
  if (placeId) openPin(ctx, placeId);
  else showPoint(ctx, { ...pt, to: { type: 'point', ...pt } });
}
function mount(ctx, root, params) {
  const ac = new AbortController();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: ac.signal });
  const v = { ctx, canvas: $('.map-canvas', root), hint: $('.map-hint', root), addBtn: $('#map-add', root), gpsBtn: $('#map-gps', root), map: null };
  view = v;
  const search = mountMapSearch(ctx, root, on);
  on(v.gpsBtn, 'click', () => locate(ctx));
  on(v.addBtn, 'click', () => { const start = !v.adding; settle(); setAdding(start); });
  on($('#map-cancel', root), 'click', settle);
  on(document, 'keydown', (e) => { if (e.key === 'Escape' && v.adding) settle(); });
  if (routesTo) { const to = routesTo; ctx.live(ROUTES_KEY, () => routesHtml(ctx, to)); } // okienko otwarte przed ponownym render()
  ctx.onRefresh(syncGps);
  ctx.loadLeaflet().then((L) => { if (view === v) createMap(L, params); }).catch((e) => {
    if (view === v) v.canvas.innerHTML = `<div class="empty"><p>${esc(e.message)}. Sprawdź połączenie i otwórz mapę jeszcze raz.</p></div>`;
  }).then(() => { if (view === v) openTarget(ctx, params); });
  return () => {
    ac.abort();
    search.destroy();
    v.resize?.disconnect();
    if (v.map) {
      if (!v.centerOnFix) remembered = { center: v.map.getCenter(), zoom: v.map.getZoom() };
      destroyMap(v.map);
    }
    view = null;
  };
}

/**
 * Widok „Mapa” dla render() w app.js.
 * @param {object} ctx narzędzia aplikacji (getS, setS, TT, GPS, runQuery, resultsHtml, openSheet… – patrz mapCtx w app.js)
 * @param {{placeId?: string, pt?: {lat: number, lon: number, label: string}}} params z mapParams
 * @returns {{html: string, title: string, gps: true, full: true, after: (root: HTMLElement) => () => void}}
 */
export function viewMap(ctx, params) {
  const html = `<div class="mapfull">
    <div class="map-canvas" role="region" aria-label="Mapa"></div>
    <div class="map-search">
      <input type="search" id="map-q" placeholder="Przystanek, adres albo pinezka" aria-label="Szukaj na mapie" autocomplete="off" enterkeyhint="search">
      <div class="sg" id="map-sg" hidden></div>
    </div>
    <div class="map-hint" role="status" hidden><span>Stuknij mapę, żeby wbić pinezkę</span><button id="map-cancel">Anuluj</button></div>
    <div class="map-btns">
      <button class="map-btn" id="map-gps" aria-label="Moja lokalizacja" title="Moja lokalizacja" disabled>${TARGET_ICON}</button>
      <button class="map-btn add" id="map-add" aria-label="Wbij pinezkę" title="Wbij pinezkę" aria-pressed="false" disabled>+</button>
    </div>
  </div>`;
  return { html, title: 'Mapa', gps: true, full: true, after: (root) => mount(ctx, root, params) };
}
