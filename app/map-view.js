// Odjazdy Poznań – zakładka „Mapa”: pinezki, położenie GPS, wbijanie pinezek i okienka z trasami.
// Leaflet 1.9.4 wczytuje się dopiero przy pierwszej mapie (loadLeaflet); stan, zapytania i arkusze przychodzą w ctx.
import { esc } from './util.js';
import { nearestAddr } from './addr.js';
import { recordUse } from './search.js';
import { ROUTES_CONSENT, LOCATE_CONSENT } from './rows.js';
import { addPlace, removePlace, removePlaceMsg, isPinned, pinToHome, unpinFromHome, nextColor, pinLetter, pinName, swatchesHtml, colorByArrow } from './pins.js';

const ZOOM = { city: 13, gps: 15, pin: 16, point: 17 };
const PIN_PX = 30;
const NAME_MAX = 60;
const NAME_ADDR_M = 40;    // nazwa z adresu: najbliższy numer do tylu metrów
const NAME_STOP_M = 300;   // inaczej „przy: przystanek”
const ADDR_WAIT_MS = 3000; // przy słabym zasięgu nie czekamy na listę adresów dłużej – nazwa z przystanku
const ROUTES_KEY = 'map-routes';
const BANNER_KEY = 'map-banner';
const PIN_GONE = 'Tej pinezki już nie ma';
// „◎” jako SVG – znak z czcionki systemowej na każdym telefonie wygląda inaczej
const TARGET_ICON = '<svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';

// Pamięć modułu – do zamknięcia aplikacji, nie w localStorage
let view = null;            // zamontowana mapa (nowy obiekt przy każdym render()); null poza zakładką
let remembered = null;      // ostatni widok { center, zoom }
let from = { type: 'gps' }; // „Skąd” w okienkach, wspólne dla wszystkich celów
let point = null;           // punkt z wyszukiwarki { lat, lon, label, to } – ciemny znacznik do stuknięcia obok albo wbicia pinezki
let draft = null;           // pinezka z otwartego okienka „Nowa pinezka” { lat, lon, name, color } – jeszcze niezapisana
let routesTo = null;        // cel otwartego okienka z trasami

const $ = (sel, root) => root.querySelector(sel);
const wait = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
const findPlace = (ctx, id) => ctx.getS().places.find((p) => p.id === id);
const sameEp = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// ---------- wspólne z arkuszem miejsca (app.js) ----------
let leafletP = null;
/**
 * Wczytuje Leaflet (raz). Po błędzie następne wywołanie próbuje od nowa.
 * @param {Document} [doc] podstawiane w testach
 * @param {Window} [win] podstawiane w testach
 * @returns {Promise<object>} L; odrzucone także wtedy, gdy skrypt się wczytał, ale nie utworzył window.L
 */
export function loadLeaflet(doc = globalThis.document, win = globalThis.window) {
  if (win.L) return Promise.resolve(win.L);
  leafletP ??= new Promise((resolve, reject) => {
    const fail = () => { leafletP = null; reject(new Error('Nie udało się wczytać mapy')); };
    doc.head.appendChild(Object.assign(doc.createElement('link'), { rel: 'stylesheet', href: 'vendor/leaflet/leaflet.css' }));
    doc.head.appendChild(Object.assign(doc.createElement('script'), {
      src: 'vendor/leaflet/leaflet.js', onerror: fail,
      onload: () => { if (win.L) resolve(win.L); else fail(); }, // np. strona błędu ze statusem 200 zamiast skryptu
    }));
  });
  return leafletP;
}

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
 * Obsługa rzędu próbek ze swatchesHtml: zaznacza stukniętą albo wskazaną strzałką (z fokusem) i podaje jej klucz.
 * @param {HTMLElement} root element z jednym rzędem próbek
 * @param {(color: string) => void} onColor
 */
export function bindSwatches(root, onColor) {
  const box = $('.swatches', root);
  const select = (sw) => {
    for (const b of box.querySelectorAll('[data-color]')) {
      b.setAttribute('aria-checked', String(b === sw));
      b.tabIndex = b === sw ? 0 : -1;
    }
    onColor(sw.dataset.color);
  };
  box.addEventListener('click', (e) => {
    const sw = e.target.closest('[data-color]');
    if (sw) select(sw);
  });
  box.addEventListener('keydown', (e) => {
    if (e.altKey || e.ctrlKey || e.metaKey) return; // np. Alt+← to „wstecz” w przeglądarce
    const color = colorByArrow(e.target.dataset.color, e.key);
    if (!color) return;
    e.preventDefault();
    const sw = $(`[data-color="${color}"]`, box);
    sw.focus();
    select(sw);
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
const drawDraft = (d) => drawTemp('draft', d && { lat: d.lat, lon: d.lon, name: d.name, cls: `c-${d.color}` });
function setDraft(next) { draft = next; drawDraft(draft); }

// ---------- położenie ----------
// Mapa ma własną zgodę: zgoda sekcji obiecuje, że lokalizacja nigdzie nie trafia, a tu kafelki zdradzają okolicę serwerowi OSM.
const mapGpsOk = (ctx) => ctx.getS().settings.mapGpsOk;
const mapPos = (ctx) => (mapGpsOk(ctx) ? ctx.GPS.pos : null);
// Wołane przy każdym odświeżeniu (onRefresh): kropka i okrąg dokładności; centruje tylko raz, gdy ktoś na to czeka.
function syncGps() {
  if (!view) return;
  const { ctx, L, map } = view;
  if (mapGpsOk(ctx)) ctx.startGps();
  if (!map) return;
  const pos = mapPos(ctx);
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
  if (!mapGpsOk(ctx)) { consentSheet(ctx); return; }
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
  setDraft(null);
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
  const start = { lat, lon: lng, color: nextColor(ctx.getS().places) };
  // widać od razu, gdzie trafi pinezka – także gdy adresy wczytują się powoli; zapamięta ją dopiero okienko
  drawDraft({ ...start, name: label });
  if (!label) {
    await Promise.race([ctx.ensureAddr(), wait(ADDR_WAIT_MS)]);
    if (view !== v || v.job !== job) return; // w międzyczasie inna zakładka, inna pinezka albo okienko
  }
  newPinSheet(ctx, { ...start, name: (label || suggestName(ctx, lat, lng)).slice(0, NAME_MAX) });
}
function newPinSheet(ctx, start) {
  let color = start.color;
  ctx.openSheet(`<h2>Nowa pinezka</h2>
    <label class="field"><span>Nazwa</span><input type="text" id="np-name" maxlength="${NAME_MAX}" value="${esc(start.name)}" autocomplete="off" spellcheck="false"></label>
    <div class="field"><span id="np-color-l">Kolor</span>${swatchesHtml(color, 'np-color-l')}</div>
    <label class="check"><input type="checkbox" id="np-home"> Pokaż też na ekranie Trasy</label>
    <div class="btns" style="margin-top:14px">
      <button class="btn" data-act="sheet-close">Anuluj</button>
      <button class="btn primary" id="np-save">Zapisz</button>
    </div>`, (root) => {
    const input = $('#np-name', root);
    const preview = () => setDraft({ ...start, color, name: input.value });
    preview();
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
    return () => setDraft(null);
  });
}

// ---------- okienka z trasami ----------
const sheetHead = (name, dot = '') => `<div class="sheet-h"><h2>${dot}${esc(name)}</h2><button class="icon-btn" data-act="sheet-close" aria-label="Zamknij">✕</button></div>`;
/**
 * Start tras w okienku: zapamiętane „Skąd”, a gdy to usunięta pinezka albo sam cel – moja lokalizacja.
 * @param {object} ctx narzędzia aplikacji (tu: getS)
 * @param {object} to cel tras
 * @param {object} chosen zapamiętane „Skąd”
 * @returns {object} punkt startu zapytania
 */
export function startFor(ctx, to, chosen) {
  const gone = chosen.type === 'place' && !findPlace(ctx, chosen.id);
  return gone || sameEp(chosen, to) ? { type: 'gps' } : chosen;
}
/**
 * Zapytanie o trasy w okienku. Mapa nie ma suwaka promienia, więc gdy w promieniu z ustawień nie ma przystanku, szuka dalej (widen).
 * @param {object} ctx narzędzia aplikacji (tu: getS)
 * @param {object} to cel tras
 * @param {object} chosen zapamiętane „Skąd”
 * @returns {object} zapytanie dla runQuery
 */
export function routesQuery(ctx, to, chosen) {
  const { radius } = ctx.getS().settings;
  return {
    from: startFor(ctx, to, chosen), to, rFrom: radius, rTo: radius, widen: true, gpsKey: ROUTES_CONSENT.key,
    tram: true, bus: true, hidden: [], sort: 'dep',
  };
}
function routesHtml(ctx, to) {
  const now = Date.now();
  return ctx.resultsHtml(ctx.runQuery(routesQuery(ctx, to, from), now, ctx.getS().settings.window), now, { consent: ROUTES_CONSENT });
}
// odświeżane części okienka; mount() podłącza je ponownie po render(), bo okienko zostaje otwarte
const liveBanner = (ctx) => ctx.live(BANNER_KEY, ctx.dataBanner);
const liveRoutes = (ctx, to) => ctx.live(ROUTES_KEY, () => routesHtml(ctx, to));
function bindFrom(ctx, root, to) {
  const sel = $('#mr-from', root);
  const sync = () => { sel.innerHTML = ctx.epOptions(startFor(ctx, to, from), { allowNone: false }); };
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
    ${liveBanner(ctx)}
    <label class="field"><span>Skąd</span><select id="mr-from">${ctx.epOptions(startFor(ctx, to, from), { allowNone: false })}</select></label>
    <div class="card">${liveRoutes(ctx, to)}</div>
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
/**
 * Dokąd patrzy mapa na starcie: pinezka z adresu, punkt z adresu, ostatni widok, pozycja GPS, na końcu całe miasto.
 * Pozycja GPS liczy się tylko przy zgodzie mapy (mapGpsOk).
 * @param {object} ctx narzędzia aplikacji (tu: getS, GPS, POZNAN)
 * @param {{placeId?: string, pt?: {lat: number, lon: number}}} params cel z adresu (mapParams)
 * @param {?{center: object, zoom: number}} last ostatni widok mapy
 * @returns {{center: object, zoom: number, atCity?: true}} atCity = tylko domyślny widok miasta, więc pierwsza pozycja GPS
 *   może go zastąpić
 */
export function startView(ctx, { placeId, pt }, last) {
  const pin = placeId ? findPlace(ctx, placeId) : null;
  if (pin) return { center: [pin.lat, pin.lon], zoom: ZOOM.pin };
  if (pt) return { center: [pt.lat, pt.lon], zoom: ZOOM.point };
  if (last) return last;
  const pos = mapPos(ctx);
  return pos ? { center: [pos.lat, pos.lon], zoom: ZOOM.gps } : { center: ctx.POZNAN, zoom: ZOOM.city, atCity: true };
}
/**
 * Czy Leaflet ma symulować przytrzymanie palca. iOS nie wysyła contextmenu, a domyślny warunek Leafleta szuka słowa „Safari”,
 * którego nie ma aplikacja otwarta z ekranu głównego. Chrome na Androidzie ma własne contextmenu – tam symulacja otwierałaby
 * drugie okienko.
 * @param {{touchNative: boolean, mobile: boolean, webkit: boolean, chrome: boolean}} browser L.Browser
 * @returns {boolean}
 */
export const tapHoldFor = ({ touchNative, mobile, webkit, chrome }) => !!(touchNative && mobile && webkit && !chrome);
function createMap(L, params) {
  const v = view;
  const { ctx, canvas } = v;
  const start = startView(ctx, params, remembered);
  v.map = L.map(canvas, { zoomControl: false, tapHold: tapHoldFor(L.Browser) }); // od razu w v, żeby dropMap posprzątał także po błędzie w połowie budowania
  const map = v.map.setView(start.center, start.zoom);
  osmLayer(L).addTo(map);
  L.control.zoom({ position: 'bottomleft', zoomInTitle: 'Przybliż', zoomOutTitle: 'Oddal' }).addTo(map);
  Object.assign(v, { L, pins: L.layerGroup().addTo(map), centerOnFix: !!start.atCity });
  map.on('movestart', () => { v.centerOnFix = false; }); // ktoś przesunął mapę – nie wyrywamy mu jej z ręki
  map.on('contextmenu', (e) => newPin(ctx, e.latlng.wrap())); // prawy przycisk i przytrzymanie palca
  map.on('click', (e) => { if (v.adding) newPin(ctx, e.latlng.wrap()); else setPoint(null); }); // stuknięcie obok chowa znacznik z wyszukiwarki
  v.resize = new ResizeObserver(() => map.invalidateSize());
  v.resize.observe(canvas);
  requestAnimationFrame(() => { if (v.map) map.invalidateSize(); });
  drawPins();
  drawPoint();
  drawDraft(draft); // okienko „Nowa pinezka” zostaje otwarte po powrocie do aplikacji, a mapa jest już nowa
  syncGps();
  v.addBtn.disabled = false;
  v.gpsBtn.disabled = false;
}
function dropMap(v) {
  v.resize?.disconnect();
  if (v.map) destroyMap(v.map);
  v.map = null;
}
function showMapError(v, text) {
  v.canvas.className = 'map-canvas'; // bez klas (i szarego tła) po niedokończonej mapie Leafleta
  v.canvas.innerHTML = `<div class="empty"><p>${esc(text)}</p></div>`;
}
// Dwa różne błędy: Leaflet się nie wczytał (zwykle brak połączenia) albo sama mapa się nie zbudowała (błąd aplikacji).
// W obu okienko celu z adresu i tak się otwiera – trasy nie potrzebują mapy.
async function openMap(ctx, v, params) {
  let L = null;
  try {
    L = await loadLeaflet();
  } catch (e) {
    showMapError(v, `${e.message}. Sprawdź połączenie i otwórz mapę jeszcze raz.`);
  }
  if (view !== v) return;
  try {
    if (L) createMap(L, params);
  } catch (e) {
    console.error(e);
    dropMap(v);
    showMapError(v, `Błąd mapy: ${e.message}. Otwórz mapę jeszcze raz.`);
  }
  openTarget(ctx, params);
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
  if (routesTo) { liveBanner(ctx); liveRoutes(ctx, routesTo); } // okienko otwarte przed ponownym render()
  ctx.onRefresh(syncGps);
  openMap(ctx, v, params);
  return () => {
    ac.abort();
    search.destroy();
    if (v.map && !v.centerOnFix) remembered = { center: v.map.getCenter(), zoom: v.map.getZoom() };
    dropMap(v);
    view = null;
  };
}

/**
 * Widok „Mapa” dla render() w app.js.
 * @param {object} ctx narzędzia aplikacji (getS, setS, TT, GPS, runQuery, resultsHtml, openSheet… – patrz mapCtx w app.js)
 * @param {{placeId?: string, pt?: {lat: number, lon: number, label: string}}} params z mapParams
 * @returns {{html: string, title: string, gps: boolean, full: true, after: (root: HTMLElement) => () => void}}
 */
export function viewMap(ctx, params) {
  const html = `<div class="mapfull">
    <div class="map-canvas" role="region" aria-label="Mapa"></div>
    <div class="map-search">
      <input type="search" id="map-q" placeholder="Przystanek, adres albo pinezka" aria-label="Szukaj na mapie" autocomplete="off" spellcheck="false" enterkeyhint="search">
      <div class="sg" id="map-sg" hidden></div>
    </div>
    <div class="map-hint" role="status" hidden><span>Stuknij mapę, żeby wbić pinezkę</span><button id="map-cancel">Anuluj</button></div>
    <div class="map-btns">
      <button class="map-btn" id="map-gps" aria-label="Moja lokalizacja" title="Moja lokalizacja" disabled>${TARGET_ICON}</button>
      <button class="map-btn add" id="map-add" aria-label="Wbij pinezkę" title="Wbij pinezkę" aria-pressed="false" disabled>+</button>
    </div>
  </div>`;
  return { html, title: 'Mapa', gps: mapGpsOk(ctx), full: true, after: (root) => mount(ctx, root, params) };
}
