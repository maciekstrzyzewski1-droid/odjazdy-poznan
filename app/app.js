// Odjazdy Poznań – interfejs. Dane: ZTM Poznań (GTFS + GTFS-RT). Aplikacja nieoficjalna.
import { Timetable, warsawYmd, fmtHM, decodeTripUpdates, decodeVehiclePositions, applyRt, dedupeTrips, markWorse, boardKeys,
  pruneTransfers, routeCmp, RT_MAX_ABS_DELAY, walkEstimate, addWalkRow } from './engine.js';
import { esc, uid, fmtDist, postOf, isTram, badge, plural, mapParams, mapPointHash, PIN_COLORS } from './util.js';
import { DEFAULT_SETTINGS, normalizeState } from './state.js';
import { rowKey, rowHtml, walkRowHtml } from './rows.js';
import { recordUse, forget } from './search.js';
import { decodeAddr } from './addr.js';
import { mountSearch } from './search-ui.js';
import { addPlace, updatePlace, removePlace, removePlaceMsg, nextColor, swatchesHtml } from './pins.js';
import { viewMap, osmLayer, destroyMap, bindSwatches } from './map-view.js';

const CFG = window.ODJAZDY_CONFIG || {};
const KEY = 'odjazdy.v1';
const POZNAN = [52.4064, 16.9252];

// ======================================================================
// Stan użytkownika (localStorage – tylko na tym urządzeniu)
// ======================================================================
function loadState() {
  try { return normalizeState(JSON.parse(localStorage.getItem(KEY) || 'null')); } catch { return normalizeState(null); }
}
let S = loadState();
function save() {
  try { localStorage.setItem(KEY, JSON.stringify(S)); } catch { toast('Nie udało się zapisać ustawień w pamięci przeglądarki'); }
}

// ======================================================================
// Narzędzia
// ======================================================================
const $ = (sel, root = document) => root.querySelector(sel);
const walkSecFor = (dist) => Math.round((dist * S.settings.detour) / S.settings.speed * 60);
const fmtYmd = (y) => `${y.slice(6, 8)}.${y.slice(4, 6)}.${y.slice(0, 4)}`;
const fmtTrips = (n) => `${n} ${plural(n, 'kurs', 'kursy', 'kursów')}`;
const fmtPosts = (n) => `${n} ${plural(n, 'słupek', 'słupki', 'słupków')}`;

let toastTimer = null;
function toast(msg) {
  const root = $('#toast-root');
  root.innerHTML = `<div class="toast" role="status">${esc(msg)}</div>`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { root.innerHTML = ''; }, 3200);
}

// ======================================================================
// Dane rozkładu
// ======================================================================
let TT = null, META = null, DATA_ERR = null, LOAD_ERR = null, TRIP_IDX = null, metaCheckedAt = 0;
async function fetchJson(url, opts) {
  const res = await fetch(url, opts);
  if (!res.ok) throw new Error(`HTTP ${res.status} (${url})`);
  if (res.headers.get('X-SW-Fallback')) res.fromCache = true;
  const data = await res.json();
  return res.fromCache ? Object.defineProperty(data, '__fromCache', { value: true }) : data;
}
async function loadData() {
  try {
    const meta = await fetchJson('data/meta.json', { cache: 'no-cache' });
    metaCheckedAt = Date.now();
    LOAD_ERR = meta.__fromCache ? 'brak połączenia (rozkład z pamięci telefonu)' : null;
    setAddrFile(meta.files?.addr || null); // plik adresów może się zmienić bez nowej wersji rozkładu
    if (TT && META && META.version === meta.version) return false;
    const tt = await fetchJson(`data/${meta.files.timetable}`);
    TT = new Timetable(tt, meta);
    META = meta;
    // indeksy kursów zmieniają się między wersjami – stare dane na żywo i rozwinięcia są bezużyteczne
    TRIP_IDX = null;
    RT.data = null; RT.fetchedAt = 0;
    expanded.clear();
    DATA_ERR = null;
    return true;
  } catch (e) {
    LOAD_ERR = e.message;
    if (!TT) DATA_ERR = e.message;
    return false;
  }
}
async function ensureTripIdx() {
  if (TRIP_IDX && TRIP_IDX.version === META.version) return TRIP_IDX;
  const meta = META;
  const ids = await fetchJson(`data/${meta.files.tripIds}`);
  const m = new Map();
  ids.forEach((id, k) => { const a = m.get(id); if (a) a.push(k); else m.set(id, [k]); });
  m.version = meta.version;
  if (META === meta) TRIP_IDX = m;
  return m;
}

// Adresy Poznania: plik wczytywany dopiero przy pierwszym wejściu w pole wyszukiwania (nie przy starcie aplikacji).
let ADDR_FILE = null, ADDR = null, ADDR_ERR = null, addrP = null;
function setAddrFile(file) {
  if (file === ADDR_FILE) return;
  ADDR_FILE = file; ADDR = null; ADDR_ERR = null; addrP = null; // wczytywanie starego pliku zostaje zignorowane
}
function ensureAddr() {
  if (ADDR || !ADDR_FILE) return Promise.resolve();
  if (!addrP) {
    const file = ADDR_FILE;
    ADDR_ERR = null;
    const p = fetchJson(`data/${file}`)
      .then((f) => { if (ADDR_FILE === file) ADDR = decodeAddr(f); })
      .catch((e) => { if (ADDR_FILE === file) ADDR_ERR = e.message; }) // ponowna próba przy następnym wejściu w pole
      .finally(() => { if (addrP === p) addrP = null; });
    addrP = p;
  }
  return addrP;
}
const addrState = () => (ADDR ? 'ready' : ADDR_ERR ? 'error' : ADDR_FILE ? 'loading' : 'none');

// ======================================================================
// Dane na żywo (GTFS-RT)
// ======================================================================
const RT = { data: null, fetchedAt: 0, error: null, busy: false };
const rtUrl = () => (S.settings.rtUrl || '').trim() || CFG.rtUrl || '';
const rtOn = () => S.settings.rt && !!rtUrl();
function rtFresh() {
  if (!rtOn() || !RT.data || !META || RT.data.version !== META.version) return false;
  const now = Date.now();
  if (now - RT.fetchedAt > 3 * 60000) return false;
  if (now - RT.data.ts * 1000 > 5 * 60000) return false;
  return true;
}
async function pollRt() {
  if (!rtOn() || !TT || RT.busy || document.hidden) return;
  RT.busy = true;
  const ctl = new AbortController();
  let timer = null;
  try {
    const meta = META;
    const idx = await ensureTripIdx(); // ~0,16 MB raz na wersję rozkładu – poza limitem 10 s
    timer = setTimeout(() => ctl.abort(), 10000);
    // feeds.pb ma opóźnienia i pozycje pojazdów naraz (1 zapytanie). Przy adresie „…/trip_updates”
    // pozycje pobieramy osobno – opcjonalnie, błąd nie blokuje opóźnień.
    const vpUrl = rtUrl().replace(/trip_updates(\.pb)?(\?.*)?$/, 'vehicle_positions$1$2');
    const vpP = vpUrl !== rtUrl()
      ? fetch(vpUrl, { cache: 'no-store', signal: ctl.signal }).then((r) => (r.ok ? r.arrayBuffer() : null)).catch(() => null)
      : Promise.resolve(null);
    const res = await fetch(rtUrl(), { cache: 'no-store', signal: ctl.signal });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const buf = new Uint8Array(await res.arrayBuffer());
    if (buf.length > 5 * 1024 * 1024) throw new Error('za duża odpowiedź');
    const d = decodeTripUpdates(buf);
    if (!d.ts) throw new Error('pusty lub niepoprawny feed');
    if (META !== meta) return; // w międzyczasie wczytano nowy rozkład
    const byTrip = new Map();
    let maxDelay = 0;
    for (const [id, u] of d.updates) {
      const ks = idx.get(id);
      if (ks) for (const k of ks) byTrip.set(k, u);
      if (u.delay > maxDelay && u.delay <= RT_MAX_ABS_DELAY) maxDelay = u.delay;
    }
    let vpByTrip = null;
    const vpBuf = (await vpP) || buf;
    if (vpBuf && vpBuf.byteLength < 5 * 1024 * 1024) {
      try {
        const v = decodeVehiclePositions(vpBuf instanceof Uint8Array ? vpBuf : new Uint8Array(vpBuf));
        if (!v.ts || Math.abs(v.ts - d.ts) < 180) {
          vpByTrip = new Map();
          for (const [id, pos] of v.positions) { const ks = idx.get(id); if (ks) for (const k of ks) vpByTrip.set(k, pos); }
        }
      } catch { /* bez pozycji GPS */ }
    }
    RT.data = { ts: d.ts, byTrip, vpByTrip, count: d.updates.size, maxDelay, version: meta.version };
    RT.fetchedAt = Date.now();
    RT.error = null;
  } catch (e) {
    RT.error = e.name === 'AbortError' ? 'przekroczony czas' : e.message;
  } finally {
    clearTimeout(timer);
    RT.busy = false;
    refreshLive();
  }
}

// ======================================================================
// Lokalizacja
// ======================================================================
const GPS = { pos: null, err: null, watch: null };
function startGps() {
  if (GPS.watch != null || !('geolocation' in navigator)) {
    if (!('geolocation' in navigator)) GPS.err = 'Ta przeglądarka nie udostępnia lokalizacji';
    return;
  }
  GPS.watch = navigator.geolocation.watchPosition(
    (p) => { GPS.pos = { lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy, at: Date.now() }; GPS.err = null; refreshLive(); },
    (e) => {
      GPS.err = e.code === 1 ? 'Brak zgody na lokalizację – zezwól w ustawieniach przeglądarki albo wybierz zapisane miejsce.' : 'Nie udało się ustalić lokalizacji.';
      // przy chwilowym timeoucie zostawiamy świeżą pozycję (do 2 min), w innych przypadkach – nie
      if (e.code !== 3 || Date.now() - (GPS.pos?.at || 0) > 120000) GPS.pos = null;
      refreshLive();
    },
    { enableHighAccuracy: true, maximumAge: 15000, timeout: 25000 },
  );
}
// Po zatrzymaniu nie ufamy starej pozycji – po powrocie użytkownik może być gdzie indziej.
function stopGps() {
  if (GPS.watch != null) { navigator.geolocation.clearWatch(GPS.watch); GPS.watch = null; }
  GPS.pos = null; GPS.err = null;
}
function getPositionOnce() {
  return new Promise((resolve, reject) => {
    if (!('geolocation' in navigator)) return reject(new Error('Brak lokalizacji w tej przeglądarce'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lon: p.coords.longitude, acc: p.coords.accuracy }),
      (e) => reject(new Error(e.code === 1 ? 'Brak zgody na lokalizację' : 'Nie udało się ustalić lokalizacji')),
      { enableHighAccuracy: true, timeout: 20000, maximumAge: 10000 },
    );
  });
}

// ======================================================================
// Punkty początkowe/końcowe i zapytania
// ======================================================================
const placeById = (id) => S.places.find((p) => p.id === id);
function epLabel(ep) {
  if (!ep) return '—';
  if (ep.type === 'gps') return 'Moja lokalizacja';
  if (ep.type === 'place') return placeById(ep.id)?.name || '(usunięte miejsce)';
  if (ep.type === 'point') return ep.label;
  return ep.name;
}
// -> { stops:[{i,dist,walk}], lat, lon } | { pending } | { error }
function areaFor(ep, radius) {
  if (ep.type === 'stop') {
    const g = TT.groupByName.get(ep.name);
    if (!g) return { error: `Nie ma już przystanku „${ep.name}” w rozkładzie.` };
    return { stops: g.stops.map((i) => ({ i, dist: 0, walk: 0 })), lat: g.lat, lon: g.lon, exact: true };
  }
  let pt;
  if (ep.type === 'gps') {
    if (!S.settings.gpsOk) return { consent: true }; // najpierw wyjaśnienie, potem systemowe pytanie
    startGps();
    if (!GPS.pos) return GPS.err ? { error: GPS.err } : { pending: 'Ustalam Twoją lokalizację…' };
    pt = GPS.pos;
  } else if (ep.type === 'point') {
    pt = ep;
  } else {
    pt = placeById(ep.id);
    if (!pt) return { error: 'To miejsce zostało usunięte – popraw sekcję.' };
  }
  const near = TT.nearStops(pt.lat, pt.lon, radius).map((s) => ({ ...s, walk: walkSecFor(s.dist) }));
  if (!near.length) return { error: `Brak przystanków w promieniu ${fmtDist(radius)} od: ${epLabel(ep)}. Zwiększ promień.` };
  return { stops: near, lat: pt.lat, lon: pt.lon, acc: pt.acc };
}

// Przesiadki liczone na rozkładzie (bez danych na żywo) z pamięcią na 5 minut – na telefonie to
// najdroższa część zapytania. Dane na żywo nakładane są przy każdym odświeżeniu.
const XFER_CACHE = new Map();
function transfersFor(A, B, fromMs, toMs) {
  const bucket = Math.floor(fromMs / 300000) * 300000;
  const st = S.settings;
  const key = [META.version, bucket, toMs - fromMs, st.xferMin, st.speed, st.detour,
    A.stops.map((s) => `${s.i}:${s.walk}`).join(','), B.stops.map((s) => `${s.i}:${s.walk}`).join(',')].join('|');
  let raw = XFER_CACHE.get(key);
  if (!raw) {
    raw = TT.transferConnections(A.stops, B.stops, bucket, toMs + 300000, {
      minTransferSec: st.xferMin * 60, maxWalkM: 250, walkSec: walkSecFor,
    });
    if (XFER_CACHE.size > 30) XFER_CACHE.clear();
    XFER_CACHE.set(key, raw);
  }
  return raw.filter((r) => r.dep >= fromMs && r.dep <= toMs)
    .map((r) => ({ ...r, xfer: { ...r.xfer }, leg2: { ...r.leg2 } }));
}

// „Odjazd”: pieszo zawsze na górze (wychodzisz teraz); „Na miejscu”: wszystko, także pieszo, według godziny dotarcia
const walkFirst = (a, b) => Number(!!b.walkOnly) - Number(!!a.walkOnly);
const ROW_SORT = {
  arr: (a, b) => a.door - b.door || a.pDep - b.pDep,
  dep: (a, b) => walkFirst(a, b) || a.pDep - b.pDep || (a.door ?? 0) - (b.door ?? 0),
};
function runQuery(q, now, windowMin) {
  if (!TT) return { error: DATA_ERR || 'Brak danych rozkładu' };
  const A = areaFor(q.from, q.rFrom);
  if (!A.stops) return A;
  // filtr słupków (tablica przystanku) MUSI działać przed zwijaniem wierszy, inaczej
  // kurs zatrzymujący się na dwóch słupkach zespołu „przeskakuje” na niewybrany słupek
  if (q.posts && q.posts.size) {
    A.stops = A.stops.filter((s) => q.posts.has(TT.stops[s.i].id));
    if (!A.stops.length) return { error: 'Wybrane słupki nie występują w aktualnym rozkładzie.' };
  }
  const B = q.to ? areaFor(q.to, q.rTo) : null;
  if (B && !B.stops) return B;
  const live = rtFresh() ? RT.data : null;
  // okno wstecz: kurs spóźniony o X min miał rozkładowy odjazd X min temu
  const back = live ? Math.max(25, Math.ceil((live.maxDelay || 0) / 60) + 2) : 1;
  const fromMs = now - back * 60000;
  const toMs = now + windowMin * 60000;
  let rows = B ? TT.connections(A.stops, B.stops, fromMs, toMs) : TT.departures(A.stops, fromMs, toMs);
  if (B && S.settings.xfer) rows = rows.concat(transfersFor(A, B, fromMs, toMs));
  const hidden = new Set(q.hidden || []);
  const lines = new Map(); // linie w wynikach (przed filtrem linii) – do przycisków filtra
  const modeOk = (route) => (isTram(route) ? q.tram !== false : q.bus !== false);
  rows = rows.filter((r) => {
    const route = TT.routes[TT.tR[r.k]];
    const route2 = r.leg2 ? TT.routes[TT.tR[r.leg2.k]] : null;
    if (!modeOk(route) || (route2 && !modeOk(route2))) return false;
    lines.set(route.short, route);
    if (route2) lines.set(route2.short, route2);
    return !hidden.has(route.short) && !(route2 && hidden.has(route2.short));
  });
  for (const r of rows) {
    if (r.leg2) {
      const l1 = applyRt(TT, { k: r.k, p: r.p, pos: r.pos, D: r.D, base: r.base, dep: r.dep, arr: r.xfer.arr }, live, now);
      const l2 = applyRt(TT, r.leg2, live, now);
      Object.assign(r, { live: l1.live, delay: l1.delay, gone: l1.gone || l2.gone, near: l1.near, vpDist: l1.vpDist, atStop: l1.atStop, pDep: l1.pDep, pArr: l2.pArr });
      r.xfer.pArr = l1.pArr;
      r.xfer.risky = r.xfer.pArr + (r.xfer.walk + 60) * 1000 > l2.pDep;
    } else applyRt(TT, r, live, now);
    r.leave = r.pDep - r.walk * 1000;
    r.door = r.pArr != null ? r.pArr + (r.arrWalk || 0) * 1000 : null;
  }
  rows = rows.filter((r) => !r.gone && r.pDep >= now - 20000 && r.dep <= toMs);
  if (B) {
    rows = dedupeTrips(rows, now, (r) => `${r.leg2 ? 'x|' : ''}${r.k}|${r.D}`);
    rows = pruneTransfers(rows, now);
    // pieszo: od środka startu (GPS / miejsce / zespół) do środka celu – przed markWorse, żeby liczyło się do „najszybciej”
    if (S.settings.walk) rows = addWalkRow(rows, walkEstimate(A, B, S.settings), now);
  } else {
    // tablica bez celu: zwijamy tylko kolejne słupki tej samej „wizyty” kursu w okolicy;
    // kurs pętlowy, który wraca w okolicę później, zostaje pokazany dwa razy (np. 148 na lotnisko)
    const inA = new Set(A.stops.map((s) => s.i));
    const keys = boardKeys(TT, rows, inA);
    rows = dedupeTrips(rows, now, (r) => keys.get(r));
  }
  if (B) markWorse(rows, now);
  rows.sort(ROW_SORT[q.to && q.sort === 'arr' ? 'arr' : 'dep']);
  return { rows, A, B, live: !!live, toMs, lines: [...lines.values()].sort(routeCmp) };
}

// ======================================================================
// Renderowanie: widok + odświeżane fragmenty
// ======================================================================
const expanded = new Set(); // klucze rozwiniętych wierszy (rowKey)
let LIVE = new Map();
let ON_REFRESH = []; // funkcje widoku wołane przy każdym odświeżeniu (np. kropka GPS na mapie); czyszczone w render()
function live(key, fn) { LIVE.set(key, fn); return `<div data-live="${esc(key)}">${safe(fn)}</div>`; }
function safe(fn) { try { return fn(); } catch (e) { console.error(e); return `<div class="banner err">Błąd: ${esc(e.message)}</div>`; } }
function onRefresh(fn) { ON_REFRESH.push(fn); }
function refreshLive() {
  for (const el of document.querySelectorAll('[data-live]')) {
    const fn = LIVE.get(el.dataset.live);
    if (fn) el.innerHTML = safe(fn);
  }
  for (const fn of ON_REFRESH) safe(fn);
  renderStatus();
}
function renderStatus() {
  const el = $('#status');
  if (!el) return;
  if (!TT) { el.innerHTML = ''; return; }
  const on = rtFresh();
  const txt = on ? 'na żywo' : rtOn() ? (RT.error ? 'bez danych na żywo' : 'łączę…') : 'rozkład';
  el.innerHTML = `<span class="pulse${on ? ' on' : ''}"></span>${txt}`;
  el.title = on ? `Dane na żywo: ${fmtTrips(RT.data.count)}` : RT.error ? `Dane na żywo niedostępne: ${RT.error}` : '';
}

function dataBanner() {
  if (!TT) return '';
  const today = warsawYmd(Date.now());
  if (!TT.covers(today)) {
    return `<div class="banner err">Rozkład w aplikacji obowiązuje ${fmtYmd(TT.dates[0])}–${fmtYmd(TT.dates.at(-1))} i nie obejmuje dzisiejszego dnia. <button class="link" data-act="update-data">Pobierz aktualny</button></div>`;
  }
  const left = TT.dates.filter((d) => d >= today).length;
  if (left <= 2) return `<div class="banner warn">Rozkład kończy się ${fmtYmd(TT.dates.at(-1))}. <button class="link" data-act="update-data">Sprawdź aktualizację</button></div>`;
  return '';
}

const ROUTES = [
  [/^#?\/?$/, () => viewHome(), 'home'],
  [/^#\/s\/([\w-]+)$/, (m) => viewSection(m[1]), 'home'],
  [/^#\/map(?:\/([^?]*))?(?:\?(.*))?$/, (m) => needsData() || viewMap(mapCtx, mapParams(m[1], m[2])), 'map'],
  [/^#\/nearby$/, () => viewNearby(), 'nearby'],
  [/^#\/stops$/, () => viewStops(), 'stops'],
  [/^#\/stop\/(.+)$/, (m) => { let n; try { n = decodeURIComponent(m[1]); } catch { n = m[1]; } return viewStop(n); }, 'stops'],
  [/^#\/settings$/, () => viewSettings(), 'settings'],
  [/^#\/about$/, () => viewAbout(), 'settings'],
];
let currentTab = 'home';
let viewCleanup = null; // funkcja zwrócona przez out.after(view) – sprzątanie widoku (np. mapy) przed następnym render()
function cleanupView() {
  const fn = viewCleanup;
  viewCleanup = null;
  if (fn) safe(fn);
}
function render() {
  cleanupView();
  LIVE = new Map();
  ON_REFRESH = [];
  const h = location.hash || '#/';
  let out = null;
  for (const [re, fn, tab] of ROUTES) {
    const m = re.exec(h);
    if (m) { currentTab = tab; out = fn(m); break; }
  }
  if (!out) { location.hash = '#/'; return; }
  $('#title').innerHTML = out.title || 'Odjazdy<span class="dot">·</span>Poznań';
  $('#back').hidden = !out.back;
  $('#back').dataset.to = out.back || '';
  for (const a of document.querySelectorAll('nav.tabs a')) {
    if (a.dataset.tab === currentTab) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  const view = $('#view');
  view.classList.toggle('full', out.full === true);
  view.innerHTML = out.html;
  if (out.after) {
    const cleanup = out.after(view);
    if (typeof cleanup === 'function') viewCleanup = cleanup;
  }
  // lokalizacja tylko tam, gdzie potrzebna (oszczędzanie baterii)
  if (!out.gps) stopGps();
  renderStatus();
}

function needsData() {
  if (TT) return null;
  if (DATA_ERR) {
    return { html: `<div class="banner err">Nie udało się wczytać rozkładu: ${esc(DATA_ERR)}</div><button class="btn primary block" data-act="reload">Spróbuj ponownie</button>` };
  }
  return { html: '<div class="splash"><div class="board">ODJAZDY</div><div>Ładuję rozkład…</div></div>' };
}

// ---------- Strona główna: sekcje ----------
// kropka w kolorze miejsca (klasy .c-<kolor> w style.css); przy sekcji – tylko gdy celem jest miejsce
const colorDot = (place) => (place ? `<span class="cdot c-${esc(place.color)}" aria-hidden="true"></span>` : '');
const sectionDot = (sec) => (sec.to?.type === 'place' ? colorDot(placeById(sec.to.id)) : '');
function sectionSub(sec) {
  const a = `${esc(epLabel(sec.from))}${sec.from.type !== 'stop' ? ` (${fmtDist(sec.rFrom)})` : ''}`;
  if (!sec.to) return `odjazdy: ${a}`;
  return `${a} → ${esc(epLabel(sec.to))}${sec.to.type !== 'stop' ? ` (${fmtDist(sec.rTo)})` : ''}`;
}
const SECTION_CONSENT = { who: 'Ta sekcja', hint: 'Wolisz bez lokalizacji? Edytuj sekcję i wybierz zapisane miejsce albo przystanek.' };
const consentHtml = ({ who, hint }) => `<div class="empty"><p><b>${who} używa Twojej lokalizacji</b>, żeby znaleźć przystanki w pobliżu i policzyć czas dojścia.
      Lokalizacja zostaje w telefonie – aplikacja nigdzie jej nie wysyła ani nie zapisuje.</p>
      <div class="btns"><button class="btn primary" data-act="gps-allow">Użyj lokalizacji</button>
      <a class="btn" href="prywatnosc.html">Prywatność</a></div>
      <p class="hint" style="margin-top:10px">${hint}</p></div>`;
function resultsHtml(res, now, { limit = Infinity, compact = false, consent = SECTION_CONSENT } = {}) {
  if (res.consent) return consentHtml(consent);
  if (res.pending) return `<div class="empty"><p>${esc(res.pending)}</p></div>`;
  if (res.error) return `<div class="empty"><p>${esc(res.error)}</p></div>`;
  let rows = res.rows;
  if (S.settings.hideWorse) rows = rows.filter((r) => !(r.worse && !r.best));
  if (compact) rows = rows.filter((r) => !(r.walk && r.leave < now - 90000));
  const winMin = Math.round((res.toMs - now) / 60000);
  if (!rows.length) return `<div class="empty"><p>Brak bezpośrednich kursów w najbliższych ${winMin} min.</p></div>`;
  const open = (r) => !compact && expanded.has(rowKey(r));
  const { speed, detour } = S.settings;
  const html = rows.slice(0, limit).map((r) => (r.walkOnly
    ? walkRowHtml(r, now, { open: open(r), speed, detour })
    : rowHtml(r, now, { tt: TT, rt: RT.data, open: open(r), compact }))).join('');
  const onlyWalk = !rows.some((r) => !r.walkOnly);
  return `<ul class="rows">${html}</ul>${onlyWalk ? `<p class="hint">Brak kursów w najbliższych ${winMin} min.</p>` : ''}`;
}
const ridesCount = (rows) => rows.filter((r) => !r.walkOnly).length;
function viewHome() {
  const nd = needsData(); if (nd) return nd;
  const needGps = S.sections.some((s) => s.from.type === 'gps' || s.to?.type === 'gps');
  let html = dataBanner();
  if (!S.sections.length) {
    html += `<div class="empty">
      <h2>Twoje trasy</h2>
      <p>Dodaj miejsce (np. <b>Praca</b>, <b>Uczelnia</b>, <b>Dom</b>) – aplikacja pokaże <b>wszystkie</b> tramwaje i autobusy,
      które dowiozą Cię tam bez przesiadki, ze wszystkich przystanków w promieniu ${fmtDist(S.settings.radius)}.</p>
      <div class="btns"><button class="btn primary" data-act="place-new">+ Dodaj miejsce</button>
      <button class="btn" data-act="section-new">+ Nowa sekcja</button></div>
    </div>
    <div class="card"><div class="card-h"><div class="t"><h2>Odjazdy w pobliżu</h2><div class="sub">wszystko z przystanków wokół Ciebie</div></div></div>
    <div class="card-f"><span></span><a class="link" href="#/nearby">Otwórz →</a></div></div>`;
  } else {
    for (const sec of S.sections) {
      html += `<section class="card"><div class="card-h"><div class="t"><h2>${sectionDot(sec)}${esc(sec.name)}</h2><div class="sub">${sectionSub(sec)}</div></div>
        <button class="icon-btn" data-act="section-edit" data-id="${esc(sec.id)}" aria-label="Edytuj sekcję">✎</button></div>
        ${live(`home-${sec.id}`, () => {
          const now = Date.now();
          const res = runQuery(sec, now, Math.min(S.settings.window, 120));
          const n = res.rows ? ridesCount(res.rows) : 0;
          return resultsHtml(res, now, { limit: 4, compact: true })
            + (res.rows ? `<div class="card-f"><span>${fmtTrips(n)} w ${Math.min(S.settings.window, 120)} min</span><a class="link" href="#/s/${esc(sec.id)}">Wszystkie →</a></div>` : '');
        })}
      </section>`;
    }
    html += '<div class="btns"><button class="btn" data-act="section-new">+ Nowa sekcja</button><button class="btn" data-act="place-new">+ Miejsce</button></div>';
  }
  html += footHtml();
  return { html, gps: needGps };
}
const ADDR_CREDIT = 'Adresy: Państwowy Rejestr Granic – GUGiK'; // wymagane przez regulamin geoportalu
// Warunki ZTM: źródło danych, data ostatniej aktualizacji, informacja o przetworzeniu.
function dataUpdated() {
  if (!META || !META.feeds?.length) return '';
  const p = META.feeds.map((f) => f.published).sort().at(-1) || '';
  return /^\d{8}/.test(p) ? `${p.slice(6, 8)}.${p.slice(4, 6)}.${p.slice(0, 4)}` : '';
}
function footHtml() {
  const v = TT ? `Rozkład ${fmtYmd(TT.dates[0])}–${fmtYmd(TT.dates.at(-1))}` : '';
  const upd = dataUpdated();
  return `<div class="foot">${v}<br>Źródło danych: <a href="https://www.ztm.poznan.pl/otwarte-dane/dla-deweloperow/" rel="noopener">ZTM Poznań – otwarte dane</a>${upd ? ` (aktualizacja ${upd})` : ''},
    przetworzone przez aplikację.${META?.addr ? `<br>${ADDR_CREDIT}` : ''}<br>Aplikacja nieoficjalna, niezwiązana z ZTM Poznań. W razie wątpliwości obowiązuje rozkład na przystanku.
    <br><a href="#/about">O aplikacji</a> · <a href="prywatnosc.html">Prywatność</a></div>`;
}

function viewAbout() {
  const upd = dataUpdated();
  const html = `
    <div class="card" style="padding:14px"><p style="margin-top:0"><b>Odjazdy Poznań</b> pokazuje wszystkie tramwaje i autobusy,
      które dowiozą Cię do celu – bezpośrednio albo z jedną przesiadką – ze wszystkich przystanków w wybranym promieniu,
      z czasem dojścia i danymi na żywo.</p>
      <p class="hint" style="margin-bottom:0">Aplikacja jest darmowa, bez kont, reklam i analityki. Kod źródłowy:
      <a href="https://github.com/maciekstrzyzewski1-droid/odjazdy-poznan" rel="noopener">GitHub</a>.</p></div>
    <h3 class="sec">Źródło danych</h3>
    <div class="card" style="padding:14px"><p class="hint" style="margin:0">Rozkład jazdy (GTFS) i dane na żywo (GTFS-RT):
      <a href="https://www.ztm.poznan.pl/otwarte-dane/dla-deweloperow/" rel="noopener">otwarte dane ZTM Poznań</a>.<br>
      Ostatnia aktualizacja danych rozkładu: <b>${esc(upd || '—')}</b>${META ? ` (przygotowano ${esc(new Date(META.generated).toLocaleString('pl-PL'))})` : ''}.<br>
      Dane są <b>przetworzone przez aplikację</b>: łączenie plików rozkładu, wyszukiwanie połączeń bezpośrednich i z przesiadką,
      czas dojścia pieszo, korekta odjazdu na podstawie opóźnień i pozycji GPS pojazdów.<br>
      Aplikacja jest <b>nieoficjalna</b> i niezwiązana z ZTM Poznań ani Miastem Poznań. Dane mogą być niepełne lub opóźnione –
      w razie wątpliwości obowiązuje rozkład na przystanku i komunikaty ZTM.</p></div>
    <h3 class="sec">Prywatność</h3>
    <div class="card" style="padding:14px"><p class="hint" style="margin:0">Lokalizacja i zapisane miejsca zostają w telefonie.
      Szczegóły: <a href="prywatnosc.html">polityka prywatności</a>.</p></div>
    <h3 class="sec">Kontakt</h3>
    <div class="card" style="padding:14px"><p class="hint" style="margin:0">Błędy i pomysły:
      <a href="https://github.com/maciekstrzyzewski1-droid/odjazdy-poznan/issues" rel="noopener">zgłoszenia na GitHubie</a>.</p></div>
    <div class="foot">Mapa: © współtwórcy OpenStreetMap · Leaflet${META?.addr ? `<br>${ADDR_CREDIT}` : ''}</div>`;
  return { html, title: 'O aplikacji', back: '#/settings' };
}

// ---------- Widok sekcji ----------
const extraWindow = new Map();
function viewSection(id) {
  const nd = needsData(); if (nd) return nd;
  const sec = S.sections.find((s) => s.id === id);
  if (!sec) return { html: '<div class="empty"><p>Nie ma takiej sekcji.</p><a class="link" href="#/">Wróć</a></div>', back: '#/' };
  const html = `${dataBanner()}
    <div class="hint" style="margin:0 2px 10px">${sectionSub(sec)}</div>
    <div class="toolbar">
      ${sec.to ? `<div class="seg" role="group" aria-label="Sortowanie">
        <button data-act="sec-sort" data-id="${esc(sec.id)}" data-v="dep" aria-pressed="${sec.sort !== 'arr'}">Odjazd</button>
        <button data-act="sec-sort" data-id="${esc(sec.id)}" data-v="arr" aria-pressed="${sec.sort === 'arr'}">Na miejscu</button></div>
        <button class="chip" data-act="toggle-worse" aria-pressed="${!S.settings.hideWorse}">${S.settings.hideWorse ? 'Pokaż' : 'Ukryj'} wolniejsze</button>` : ''}
      <button class="icon-btn" data-act="section-edit" data-id="${esc(sec.id)}" aria-label="Edytuj sekcję">✎</button>
    </div>
    ${live(`sec-${sec.id}`, () => {
      const now = Date.now();
      const win = S.settings.window + (extraWindow.get(sec.id) || 0);
      const res = runQuery(sec, now, win);
      const hidden = new Set(sec.hidden);
      const chips = res.lines && (res.lines.length > 1 || hidden.size)
        ? `<div class="chips scroll" aria-label="Linie – stuknij, aby ukryć">${res.lines.map((r) => `<button class="chip" data-act="sec-line" data-id="${esc(sec.id)}" data-line="${esc(r.short)}" aria-pressed="${!hidden.has(r.short)}">${badge(r, true)}</button>`).join('')}</div>`
        : '';
      return `${chips}<div class="card">${resultsHtml(res, now)}</div>`;
    })}
    <button class="btn block" data-act="more" data-id="${esc(sec.id)}">Pokaż kolejną godzinę</button>
    ${footHtml()}`;
  return { html, title: esc(sec.name), back: '#/', gps: sec.from.type === 'gps' };
}

// ---------- Mapa (map-view.js): narzędzia aplikacji, z których korzysta widok ----------
const mapCtx = {
  getS: () => S, setS: (next) => { S = next; save(); }, TT: () => TT, GPS, startGps, POZNAN,
  runQuery, resultsHtml, live, onRefresh, refreshLive, epOptions, parseEp, epOf: (s) => epOf(s), pickTarget,
  placeSheet, openSheet, closeSheet, loadLeaflet, ensureAddr, getAddr: () => ADDR, mountSearch, searchOpts, toast, uid,
};

// ---------- W pobliżu ----------
function nearbyQuery() {
  const src = S.nearby.src;
  const from = src === 'gps' || !placeById(src) ? { type: 'gps' } : { type: 'place', id: src };
  return { from, to: null, rFrom: S.nearby.r, tram: true, bus: true, hidden: [] };
}
function viewNearby() {
  const nd = needsData(); if (nd) return nd;
  const q = nearbyQuery();
  const opts = [`<option value="gps"${q.from.type === 'gps' ? ' selected' : ''}>📍 Moja lokalizacja</option>`]
    .concat(S.places.map((p) => `<option value="${esc(p.id)}"${q.from.id === p.id ? ' selected' : ''}>${esc(p.name)}</option>`));
  const html = `${dataBanner()}
    <div class="row-2">
      <label class="field"><span>Skąd</span><select data-act="nearby-src">${opts.join('')}</select></label>
      <label class="field"><span>Promień: <b data-out="r">${fmtDist(S.nearby.r)}</b></span>
        <input type="range" min="100" max="1000" step="50" value="${S.nearby.r}" data-act="nearby-r"></label>
    </div>
    ${live('nearby-info', () => {
      const A = areaFor(q.from, q.rFrom);
      if (!A.stops) return '';
      const names = [...new Set(A.stops.map((s) => TT.stops[s.i].name))];
      return `<div class="hint" style="margin:-4px 2px 12px">${fmtPosts(A.stops.length)}: ${esc(names.join(', '))}${A.acc ? ` · dokładność GPS ±${Math.round(A.acc)} m` : ''}</div>`;
    })}
    <div class="card">${live('nearby', () => { const now = Date.now(); return resultsHtml(runQuery(q, now, Math.min(S.settings.window, 60)), now); })}</div>
    <button class="btn block" data-act="nearby-save">Zapisz jako sekcję</button>
    ${footHtml()}`;
  return { html, title: 'W pobliżu', gps: q.from.type === 'gps' };
}

// ---------- Szukaj: historia, pinezki, przystanki i adresy (search-ui.js) ----------
const SEARCH_PH = 'Przystanek, adres albo pinezka';
// historia bez przystanków, których nie ma już w rozkładzie (zniknęły albo zmieniły nazwę);
// bez wczytanego rozkładu (np. arkusz sekcji w Ustawieniach) nie ma czego sprawdzić ani szukać
const liveHistory = () => S.history.filter((h) => h.k !== 'stop' || !TT || TT.groupByName.has(h.id));
// przyjęty wybór z podpowiedzi zapisuje się w historii; onPick zwraca false, gdy go odrzuca
// (ulicę bez numeru obsługuje samo pole)
function searchOpts(onPick) {
  return {
    getHistory: liveHistory, getPlaces: () => S.places, getAddr: () => ADDR,
    stopsFor: (q, n) => (TT ? TT.searchGroups(q, n) : []), addrState, ensureAddr,
    onPick: (s) => {
      if (onPick(s) === false) return;
      S = { ...S, history: recordUse(S.history, s, Date.now()) }; save();
    },
    onForget: (k, id) => { S = { ...S, history: forget(S.history, k, id) }; save(); },
  };
}
// podpowiedź → punkt startu/celu zapytania
const epOf = (s) => (s.k === 'stop' ? { type: 'stop', name: s.id } : s.k === 'place' ? { type: 'place', id: s.id }
  : { type: 'point', lat: s.lat, lon: s.lon, label: s.label });
function pickFromSearch(s) {
  if (s.k === 'place') { location.hash = `#/map/${encodeURIComponent(s.id)}`; return false; } // użycie zapisze okienko pinezki na mapie
  location.hash = s.k === 'stop' ? `#/stop/${encodeURIComponent(s.id)}` : mapPointHash(s);
  return true;
}
function viewStops() {
  const nd = needsData(); if (nd) return nd;
  const html = `<label class="field"><input type="search" id="stop-q" placeholder="${SEARCH_PH}" aria-label="Szukaj" autocomplete="off" enterkeyhint="search"></label>
    <div class="sg" id="stop-res" hidden></div>
    ${liveHistory().length ? '' : '<p class="hint">Wpisz nazwę – wielkość liter i polskie znaki nie mają znaczenia.</p>'}`;
  return {
    html, title: 'Szukaj',
    after: (root) => { mountSearch($('#stop-q', root), $('#stop-res', root), searchOpts(pickFromSearch)).refresh(); },
  };
}
const stopUi = { name: null, posts: new Set(), to: null }; // to: punkt { type: 'stop' | 'place' | 'point', … } albo null
function viewStop(name) {
  const nd = needsData(); if (nd) return nd;
  const g = TT.groupByName.get(name);
  if (!g) return { html: '<div class="empty"><p>Nie znaleziono przystanku.</p></div>', back: '#/stops' };
  if (stopUi.name !== name) { stopUi.name = name; stopUi.posts = new Set(); stopUi.to = null; }
  const posts = g.stops.map((i) => {
    const s = TT.stops[i];
    const hs = new Set();
    const sp = TT.stopPats[i];
    for (let x = 0; x < sp.length && hs.size < 3; x += 2) {
      const p = sp[x], pos = sp[x + 1];
      if (pos === TT.pS[p].length - 1) continue;
      if (TT.pStart[p] < TT.pStart[p + 1]) hs.add(TT.headsigns[TT.tH[TT.pStart[p]]]);
    }
    return { i, id: s.id, post: postOf(s.code), hs: [...hs] };
  }).sort((a, b) => a.post.localeCompare(b.post, 'pl', { numeric: true }));
  const q = () => ({
    from: { type: 'stop', name }, to: stopUi.to,
    rFrom: 0, rTo: S.settings.radius, tram: true, bus: true, hidden: [], sort: 'dep', posts: stopUi.posts,
  });
  const html = `${dataBanner()}
    <div class="chips scroll" aria-label="Słupki – stuknij, aby filtrować">${posts.map((p) => `<button class="chip" data-act="stop-post" data-id="${esc(p.id)}" aria-pressed="${!stopUi.posts.size || stopUi.posts.has(p.id)}"><b>${esc(p.post)}</b> <span class="hint">${esc(p.hs.join(', ') || '—')}</span></button>`).join('')}</div>
    <label class="field"><span>Dokąd? (opcjonalnie – pokaże tylko kursy, które tam dojadą)</span>
      <input type="search" id="stop-to" placeholder="${SEARCH_PH}" value="${esc(stopUi.to ? epLabel(stopUi.to) : '')}" autocomplete="off" enterkeyhint="search"></label>
    <div class="sg" id="stop-to-res" hidden></div>
    <div class="card">${live('stop-board', () => {
      const now = Date.now();
      const query = q();
      return resultsHtml(runQuery(query, now, Math.min(S.settings.window, 90)), now);
    })}</div>
    <button class="btn block" data-act="stop-save">Zapisz jako sekcję</button>
    ${footHtml()}`;
  return {
    html, title: esc(name), back: '#/stops',
    after: (root) => {
      const inp = $('#stop-to', root);
      const out = $('#stop-to-res', root);
      mountSearch(inp, out, searchOpts((s) => {
        if (s.k === 'stop' && s.id === name) { toast('Start i cel są takie same'); return false; }
        stopUi.to = epOf(s); inp.value = s.label; out.hidden = true;
        refreshLive();
      }));
      inp.addEventListener('input', () => { if (!inp.value.trim() && stopUi.to) { stopUi.to = null; refreshLive(); } });
    },
  };
}

// ---------- Ustawienia ----------
const dataCounts = ({ stops, routes, trips }) => `${stops} ${plural(stops, 'przystanek', 'przystanki', 'przystanków')} · ${routes} ${plural(routes, 'linia', 'linie', 'linii')} · ${fmtTrips(trips)}`;
function viewSettings() {
  const st = S.settings;
  const placeRows = S.places.map((p) => `<li class="tap" data-act="place-edit" data-id="${esc(p.id)}"><div class="grow"><div class="name">${colorDot(p)}${esc(p.name)}</div>
      <div class="sub">${TT ? `${fmtPosts(TT.nearStops(p.lat, p.lon, st.radius).length)} w promieniu ${fmtDist(st.radius)}` : ''}</div></div><span>✎</span></li>`).join('');
  const secRows = S.sections.map((s, ix) => `<li><div class="grow tap" data-act="section-edit" data-id="${esc(s.id)}"><div class="name">${sectionDot(s)}${esc(s.name)}</div><div class="sub">${sectionSub(s)}</div></div>
      <button class="icon-btn" data-act="sec-up" data-id="${esc(s.id)}" aria-label="W górę" ${ix === 0 ? 'disabled' : ''}>↑</button></li>`).join('');
  const rtState = () => (!S.settings.rt ? 'wyłączone' : !rtUrl() ? 'brak adresu pośrednika' : rtFresh() ? `działa (${fmtTrips(RT.data.count)}, ${fmtHM(RT.fetchedAt)})` : RT.error ? `błąd: ${esc(RT.error)}` : 'łączę…');
  const html = `
    <h3 class="sec">Miejsca</h3>
    <ul class="list">${placeRows || '<li class="hint">Brak zapisanych miejsc.</li>'}</ul>
    <button class="btn block" data-act="place-new">+ Dodaj miejsce</button>

    <h3 class="sec">Sekcje na stronie głównej</h3>
    <ul class="list">${secRows || '<li class="hint">Brak sekcji.</li>'}</ul>
    <button class="btn block" data-act="section-new">+ Nowa sekcja</button>

    <h3 class="sec">Chodzenie i wyniki</h3>
    <div class="card" style="padding:14px">
      <label class="field"><span>Tempo marszu</span><select data-set="speed">
        ${[[65, 'spokojnie (3,9 km/h)'], [80, 'normalnie (4,8 km/h)'], [95, 'szybko (5,7 km/h)'], [110, 'bardzo szybko (6,6 km/h)']].map(([v, l]) => `<option value="${v}"${st.speed === v ? ' selected' : ''}>${l}</option>`).join('')}
      </select></label>
      <label class="field"><span>Kręte ulice: droga piesza = linia prosta × <b data-out="detour">${st.detour.toFixed(2).replace('.', ',')}</b></span>
        <input type="range" min="1" max="1.8" step="0.05" value="${st.detour}" data-set="detour"></label>
      <label class="field"><span>Domyślny promień nowych sekcji: <b data-out="radius">${fmtDist(st.radius)}</b></span>
        <input type="range" min="100" max="1000" step="50" value="${st.radius}" data-set="radius"></label>
      <label class="field"><span>Pokazuj kursy na najbliższe: <b data-out="window">${st.window} min</b></span>
        <input type="range" min="30" max="240" step="15" value="${st.window}" data-set="window"></label>
      <label class="check"><input type="checkbox" data-set="walk" ${st.walk ? 'checked' : ''}> Pokazuj dojście pieszo jako opcję</label>
      <label class="check"><input type="checkbox" data-set="hideWorse" ${st.hideWorse ? 'checked' : ''}> Ukrywaj wolniejsze opcje (gdy późniejszy kurs dowiezie szybciej)</label>
      <label class="check"><input type="checkbox" data-set="xfer" ${st.xfer ? 'checked' : ''}> Pokazuj połączenia z 1 przesiadką (tylko gdy wyraźnie szybsze niż bezpośrednie)</label>
      <label class="field"><span>Minimalny czas na przesiadkę</span><select data-set="xferMin">
        ${[1, 2, 3, 4, 5].map((v) => `<option value="${v}"${st.xferMin === v ? ' selected' : ''}>${v} min</option>`).join('')}
      </select></label>
      <label class="field" style="margin:8px 0 0"><span>Motyw</span><select data-set="theme">
        ${[['auto', 'jak w systemie'], ['dark', 'ciemny'], ['light', 'jasny']].map(([v, l]) => `<option value="${v}"${st.theme === v ? ' selected' : ''}>${l}</option>`).join('')}
      </select></label>
    </div>

    <h3 class="sec">Dane na żywo (opóźnienia)</h3>
    <div class="card" style="padding:14px">
      <label class="check"><input type="checkbox" data-set="rt" ${st.rt ? 'checked' : ''}> Pokazuj opóźnienia i pozycje pojazdów</label>
      <label class="field"><span>Adres pośrednika GTFS-RT (puste = domyślny: ${esc(CFG.rtUrl || 'brak')})</span>
        <input type="url" data-set="rtUrl" value="${esc(st.rtUrl)}" placeholder="https://…/rt/trip_updates" autocomplete="off" spellcheck="false"></label>
      ${live('rt-state', () => `<div class="hint">Stan: ${rtState()}</div>`)}
    </div>

    <h3 class="sec">Rozkład</h3>
    <div class="card" style="padding:14px">
      ${TT ? `<div class="hint">Obowiązuje: <b>${fmtYmd(TT.dates[0])}–${fmtYmd(TT.dates.at(-1))}</b><br>
        Pliki ZTM: ${META.feeds.map((f) => esc(f.name)).join(', ')}<br>
        Przygotowano: ${esc(new Date(META.generated).toLocaleString('pl-PL'))} · wersja ${esc(META.version)}<br>
        ${dataCounts(META.counts)}</div>` : ''}
      <div class="btns" style="margin-top:12px"><button class="btn" data-act="update-data">Sprawdź aktualizację</button></div>
    </div>

    <h3 class="sec">Informacje</h3>
    <ul class="list"><li class="tap" data-act="go" data-to="#/about"><div class="grow"><div class="name">O aplikacji i źródło danych</div></div><span>›</span></li>
      <li class="tap" data-act="go" data-to="prywatnosc.html"><div class="grow"><div class="name">Prywatność</div></div><span>›</span></li>
      <li><label class="check" style="padding:0"><input type="checkbox" data-set="gpsOk" ${st.gpsOk ? 'checked' : ''}> Zgoda na użycie lokalizacji w sekcjach „Moja lokalizacja”</label></li></ul>

    <h3 class="sec">Historia wyszukiwania</h3>
    <div class="card" style="padding:14px"><div class="hint">${S.history.length} ${plural(S.history.length, 'pozycja', 'pozycje', 'pozycji')}</div>
      <div class="btns" style="margin-top:12px"><button class="btn" data-act="history-clear"${S.history.length ? '' : ' disabled'}>Wyczyść historię wyszukiwania</button></div>
    </div>

    <h3 class="sec">Kopia ustawień</h3>
    <div class="btns"><button class="btn" data-act="export">Eksportuj</button><button class="btn" data-act="import">Importuj</button></div>
    <p class="hint">Miejsca i sekcje są zapisane tylko w tej przeglądarce. Eksport pozwala przenieść je na inne urządzenie.</p>
    <input type="file" id="import-file" accept="application/json,.json" hidden>
    ${footHtml()}`;
  return { html, title: 'Ustawienia' };
}

// ======================================================================
// Arkusze: miejsce, sekcja, wybór przystanku
// ======================================================================
let sheetCleanup = null;
function openSheet(html, after) {
  closeSheet();
  const root = $('#sheet-root');
  root.innerHTML = `<div class="sheet-bg" data-act="sheet-bg"><div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div>${html}</div></div>`;
  document.body.style.overflow = 'hidden';
  if (after) sheetCleanup = after($('.sheet', root)) || null;
}
function closeSheet() {
  if (sheetCleanup) { try { sheetCleanup(); } catch { /* */ } sheetCleanup = null; }
  $('#sheet-root').innerHTML = '';
  document.body.style.overflow = '';
}

// --- Leaflet (wczytywany dopiero przy pierwszym otwarciu mapy) ---
let leafletP = null;
function loadLeaflet() {
  if (window.L) return Promise.resolve(window.L);
  if (!leafletP) {
    leafletP = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'vendor/leaflet/leaflet.css';
      document.head.appendChild(css);
      const s = document.createElement('script');
      s.src = 'vendor/leaflet/leaflet.js';
      s.onload = () => resolve(window.L);
      s.onerror = () => { leafletP = null; reject(new Error('Nie udało się wczytać mapy')); };
      document.head.appendChild(s);
    });
  }
  return leafletP;
}

const pinHex = (color) => PIN_COLORS.find(([k]) => k === color)[1];
function placeSheet(id, preset = {}) {
  const p = id ? placeById(id) : null;
  const st = { name: p?.name || preset.name || '', lat: p?.lat ?? preset.lat ?? null, lon: p?.lon ?? preset.lon ?? null, color: p?.color || nextColor(S.places) };
  const r = S.settings.radius;
  openSheet(`<h2>${p ? 'Edytuj miejsce' : 'Nowe miejsce'}</h2>
    <label class="field"><span>Nazwa</span><input type="text" id="pl-name" maxlength="60" value="${esc(st.name)}" placeholder="np. Praca, UEP, Dom"></label>
    <div class="field"><span id="pl-color-l">Kolor</span>${swatchesHtml(st.color, 'pl-color-l')}</div>
    <div class="btns" style="margin-bottom:10px">
      <button class="btn" id="pl-gps">📍 Moja lokalizacja</button>
      <button class="btn" id="pl-stop">🔎 Szukaj</button>
    </div>
    <div class="map" id="pl-map" aria-label="Mapa – stuknij, aby ustawić punkt"></div>
    <div class="hint" id="pl-info">Stuknij mapę, aby wskazać dokładne miejsce.</div>
    ${!p ? `<label class="check"><input type="checkbox" id="pl-mksec" checked> Utwórz też sekcję z mojej lokalizacji do tego miejsca</label>` : ''}
    <div class="btns" style="margin-top:14px">
      ${p ? '<button class="btn danger" id="pl-del">Usuń</button>' : ''}
      <button class="btn" data-act="sheet-close">Anuluj</button>
      <button class="btn primary" id="pl-save">Zapisz</button>
    </div>`, (root) => {
    let map = null, marker = null, circle = null, stopLayer = null;
    const info = $('#pl-info', root);
    const update = () => {
      if (st.lat == null) return;
      const near = TT ? TT.nearStops(st.lat, st.lon, r) : [];
      const names = [...new Set(near.map((s) => TT.stops[s.i].name))];
      info.innerHTML = `${st.lat.toFixed(5)}, ${st.lon.toFixed(5)} · <b>${fmtPosts(near.length)}</b> w promieniu ${fmtDist(r)}${names.length ? `: ${esc(names.slice(0, 6).join(', '))}${names.length > 6 ? '…' : ''}` : ''}`;
      if (!map) return;
      const ll = [st.lat, st.lon];
      if (!marker) {
        marker = window.L.circleMarker(ll, { radius: 9, color: '#141414', weight: 3, fillColor: pinHex(st.color), fillOpacity: 1 }).addTo(map);
        circle = window.L.circle(ll, { radius: r, color: pinHex(st.color), weight: 1.5, fillOpacity: 0.08 }).addTo(map);
      } else { marker.setLatLng(ll); circle.setLatLng(ll); }
      stopLayer.clearLayers();
      if (TT) for (const s of TT.nearStops(st.lat, st.lon, r * 1.8)) {
        const so = TT.stops[s.i];
        window.L.circleMarker([so.lat, so.lon], { radius: 4, weight: 1, color: '#fff', fillColor: s.dist <= r ? '#3ddc84' : '#8e969f', fillOpacity: 1 })
          .bindTooltip(esc(`${so.name} ${postOf(so.code)}`)).addTo(stopLayer);
      }
    };
    const center = (zoom) => { if (map && st.lat != null) map.setView([st.lat, st.lon], zoom || Math.max(map.getZoom(), 16)); };
    loadLeaflet().then((L) => {
      if (!root.isConnected) return;
      map = L.map($('#pl-map', root), { zoomControl: true, attributionControl: true }).setView(st.lat != null ? [st.lat, st.lon] : POZNAN, st.lat != null ? 16 : 13);
      osmLayer(L).addTo(map);
      stopLayer = L.layerGroup().addTo(map);
      map.on('click', (e) => {
        st.lat = e.latlng.lat; st.lon = e.latlng.lng; update();
        if (map.getZoom() < 15) map.setView(e.latlng, 16);
      });
      setTimeout(() => { if (root.isConnected) map.invalidateSize(); }, 50); // arkusz mógł już zostać zamknięty
      update();
    }).catch((e) => { $('#pl-map', root).innerHTML = `<div class="empty"><p>${esc(e.message)}. Użyj lokalizacji albo wyszukiwania.</p></div>`; });
    update();
    bindSwatches(root, (color) => {
      st.color = color;
      marker?.setStyle({ fillColor: pinHex(color) });
      circle?.setStyle({ color: pinHex(color) });
    });
    $('#pl-gps', root).addEventListener('click', async (ev) => {
      ev.currentTarget.disabled = true;
      try { const pos = await getPositionOnce(); S = { ...S, settings: { ...S.settings, gpsOk: true } }; save(); st.lat = pos.lat; st.lon = pos.lon; update(); center(17); if (pos.acc > 100) toast(`Dokładność tylko ±${Math.round(pos.acc)} m – popraw punkt na mapie`); }
      catch (e) { toast(e.message); }
      finally { ev.currentTarget.disabled = false; }
    });
    $('#pl-stop', root).addEventListener('click', () => {
      pickTarget((s) => {
        // arkusz można otworzyć z Ustawień, zanim wczyta się rozkład – wtedy przystanku nie ma skąd wziąć
        if (s.k === 'stop' && !TT) { toast('Rozkład jeszcze się wczytuje – spróbuj za chwilę'); return false; }
        // przystanek z historii przeniesionej ze starych „Ostatnich” nie ma współrzędnych – bierzemy je z rozkładu
        const pos = s.k === 'stop' ? TT.groupByName.get(s.id) : s;
        if (pos?.lat == null) { toast('Nie ma już tego przystanku w rozkładzie'); return false; }
        st.lat = pos.lat; st.lon = pos.lon;
        const nameInp = $('#pl-name', root);
        if (!nameInp.value.trim()) nameInp.value = s.label;
        update(); center(17);
      }, root, { title: 'Szukaj' });
    });
    $('#pl-del', root)?.addEventListener('click', () => {
      if (!confirm(removePlaceMsg(S, id))) return;
      S = removePlace(S, id); save(); closeSheet(); render();
    });
    $('#pl-save', root).addEventListener('click', () => {
      const name = $('#pl-name', root).value.trim();
      if (!name) { toast('Podaj nazwę miejsca'); return; }
      if (st.lat == null) { toast('Wskaż miejsce na mapie, lokalizacją albo wyszukiwaniem'); return; }
      const fields = { name, lat: st.lat, lon: st.lon, color: st.color };
      S = p ? updatePlace(S, p.id, fields)
        : addPlace(S, { id: uid(), ...fields }, { withSection: !!$('#pl-mksec', root)?.checked, sectionId: uid() });
      save(); closeSheet(); render(); toast('Zapisano');
    });
    return () => { if (map) destroyMap(map); };
  });
}

// mini-arkusz wyszukiwania nad innym arkuszem: przystanek, pinezka albo adres (ulica czeka na numer)
function pickTarget(onPick, parentRoot, { title = 'Szukaj' } = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'sheet-bg';
  wrap.style.zIndex = 55;
  wrap.innerHTML = `<div class="sheet" role="dialog" aria-modal="true"><div class="grab"></div><h2>${esc(title)}</h2>
    <input type="search" id="pt-q" placeholder="${SEARCH_PH}" aria-label="${esc(title)}" autocomplete="off" enterkeyhint="search">
    <div class="sg pt-res" id="pt-res" hidden></div><button class="btn block" id="pt-x" style="margin-top:12px">Anuluj</button></div>`;
  (parentRoot?.closest('#sheet-root') || document.body).appendChild(wrap);
  const close = () => { search.destroy(); wrap.remove(); };
  // wynik onPick przechodzi dalej: false (wybór odrzucony) nie zapisuje się w historii
  const search = mountSearch($('#pt-q', wrap), $('#pt-res', wrap), searchOpts((s) => { close(); return onPick(s); }));
  $('#pt-x', wrap).addEventListener('click', close);
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  setTimeout(() => $('#pt-q', wrap).focus(), 50);
}

// wartość <option> dla wybranego punktu („keep” – punkt z wyszukiwania zostaje bez zmian)
const epValue = (ep) => (ep ? ({ place: `place:${ep.id}`, stop: `stop:${ep.name}`, point: 'keep' })[ep.type] ?? 'gps' : 'none');
function epOptions(selected, { allowNone = false, allowGps = true } = {}) {
  const sel = epValue(selected);
  const o = [];
  if (allowNone) o.push(['none', '— tylko odjazdy (bez celu) —']);
  if (allowGps) o.push(['gps', '📍 Moja lokalizacja']);
  for (const p of S.places) o.push([`place:${p.id}`, p.name]);
  if (selected?.type === 'stop') o.push([`stop:${selected.name}`, `🚏 ${selected.name}`]);
  if (selected?.type === 'point') o.push(['keep', `📍 ${selected.label}`]);
  o.push(['pick', '🔎 Przystanek lub adres…']);
  return o.map(([v, l]) => `<option value="${esc(v)}"${v === sel ? ' selected' : ''}>${esc(l)}</option>`).join('');
}
function parseEp(v) {
  if (v === 'none') return null;
  if (v === 'gps') return { type: 'gps' };
  if (v.startsWith('place:')) return { type: 'place', id: v.slice(6) };
  if (v.startsWith('stop:')) return { type: 'stop', name: v.slice(5) };
  return undefined;
}
function sectionSheet(id, preset = {}) {
  const sec = id ? S.sections.find((s) => s.id === id) : null;
  const d = sec ? structuredClone(sec) : {
    id: uid(), name: preset.name || '', from: preset.from || { type: 'gps' }, to: preset.to === undefined ? (S.places[0] ? { type: 'place', id: S.places[0].id } : null) : preset.to,
    rFrom: preset.rFrom || S.settings.radius, rTo: S.settings.radius, tram: true, bus: true, hidden: [], sort: 'dep',
  };
  const body = () => `<h2>${sec ? 'Edytuj sekcję' : 'Nowa sekcja'}</h2>
    <label class="field"><span>Nazwa</span><input type="text" id="se-name" maxlength="60" value="${esc(d.name)}" placeholder="np. Do pracy"></label>
    <label class="field"><span>Skąd</span><select id="se-from">${epOptions(d.from)}</select></label>
    ${d.from.type !== 'stop' ? `<label class="field"><span>Przystanki w promieniu <b data-out="rf">${fmtDist(d.rFrom)}</b> od startu</span>
      <input type="range" id="se-rf" min="100" max="1000" step="50" value="${d.rFrom}"></label>` : ''}
    <label class="field"><span>Dokąd</span><select id="se-to">${epOptions(d.to, { allowNone: true, allowGps: false })}</select></label>
    ${d.to && d.to.type !== 'stop' ? `<label class="field"><span>…do przystanków w promieniu <b data-out="rt">${fmtDist(d.rTo)}</b> od celu</span>
      <input type="range" id="se-rt" min="100" max="1000" step="50" value="${d.rTo}"></label>` : ''}
    <label class="check"><input type="checkbox" id="se-tram" ${d.tram ? 'checked' : ''}> Tramwaje</label>
    <label class="check"><input type="checkbox" id="se-bus" ${d.bus ? 'checked' : ''}> Autobusy</label>
    ${!S.places.length ? '<p class="hint">Wskazówka: najpierw dodaj miejsce (np. Praca), żeby wybrać je jako cel. Możesz też wybrać przystanek lub adres.</p>' : ''}
    <div class="btns" style="margin-top:14px">
      ${sec ? '<button class="btn danger" id="se-del">Usuń</button>' : ''}
      <button class="btn" data-act="sheet-close">Anuluj</button>
      <button class="btn primary" id="se-save">Zapisz</button>
    </div>`;
  const bind = (root) => {
    const sync = () => {
      d.name = $('#se-name', root).value;
      d.tram = $('#se-tram', root).checked; d.bus = $('#se-bus', root).checked;
      const rf = $('#se-rf', root); if (rf) d.rFrom = +rf.value;
      const rt = $('#se-rt', root); if (rt) d.rTo = +rt.value;
    };
    const rerender = () => { sync(); root.innerHTML = `<div class="grab"></div>${body()}`; bind(root); };
    for (const [selId, field] of [['#se-from', 'from'], ['#se-to', 'to']]) {
      $(selId, root).addEventListener('change', (e) => {
        const v = e.target.value;
        if (v === 'pick') {
          pickTarget((s) => { d[field] = epOf(s); rerender(); }, root, { title: field === 'from' ? 'Skąd' : 'Dokąd' });
          e.target.value = field === 'to' && !d.to ? 'none' : e.target.querySelector('option[selected]')?.value || 'gps';
          return;
        }
        if (v !== 'keep') d[field] = parseEp(v); // „keep” – sekcja zostaje przy obecnym punkcie
        rerender();
      });
    }
    for (const [inpId, out, field] of [['#se-rf', 'rf', 'rFrom'], ['#se-rt', 'rt', 'rTo']]) {
      const el = $(inpId, root);
      if (el) el.addEventListener('input', () => { d[field] = +el.value; $(`[data-out="${out}"]`, root).textContent = fmtDist(+el.value); });
    }
    $('#se-del', root)?.addEventListener('click', () => {
      if (!confirm(`Usunąć sekcję „${sec.name}”?`)) return;
      S.sections = S.sections.filter((s) => s.id !== id);
      save(); closeSheet(); if (location.hash.startsWith('#/s/')) location.hash = '#/'; else render();
    });
    $('#se-save', root).addEventListener('click', () => {
      sync();
      d.name = d.name.trim() || (d.to ? `→ ${epLabel(d.to)}` : `Odjazdy: ${epLabel(d.from)}`);
      if (d.to && d.from.type !== 'gps' && JSON.stringify(d.to) === JSON.stringify(d.from)) { toast('Start i cel są takie same'); return; }
      if (!d.tram && !d.bus) { toast('Zaznacz tramwaje lub autobusy'); return; }
      if (sec) Object.assign(sec, d); else S.sections.push(d);
      save(); closeSheet(); render(); toast('Zapisano');
    });
  };
  openSheet(body(), (root) => { bind(root); });
}

// ======================================================================
// Zdarzenia
// ======================================================================
document.addEventListener('click', async (e) => {
  const el = e.target.closest('[data-act]');
  if (!el) return;
  const act = el.dataset.act;
  if (act === 'noop') { e.stopPropagation(); return; }
  if (act === 'sheet-bg') { if (e.target === el) closeSheet(); return; }
  if (act === 'sheet-close') { closeSheet(); return; }
  if (act === 'toggle') {
    if (e.target.closest('.detail')) return;
    const k = el.dataset.key;
    if (expanded.has(k)) expanded.delete(k); else expanded.add(k);
    refreshLive();
    return;
  }
  // wystarczy odświeżyć fragmenty: zapytanie od lokalizacji samo włącza GPS, a mapa pod okienkiem zostaje na miejscu
  if (act === 'gps-allow') { S = { ...S, settings: { ...S.settings, gpsOk: true } }; save(); refreshLive(); return; }
  if (act === 'go') { const to = el.dataset.to || '#/'; if (to.startsWith('#')) location.hash = to; else location.href = to; return; }
  if (act === 'place-new') return placeSheet(null);
  if (act === 'place-edit') return placeSheet(el.dataset.id);
  if (act === 'section-new') return sectionSheet(null);
  if (act === 'section-edit') return sectionSheet(el.dataset.id);
  if (act === 'sec-sort') { const s = S.sections.find((x) => x.id === el.dataset.id); if (s) { s.sort = el.dataset.v; save(); render(); } return; }
  if (act === 'sec-line') {
    const s = S.sections.find((x) => x.id === el.dataset.id); if (!s) return;
    const l = el.dataset.line;
    s.hidden = s.hidden.includes(l) ? s.hidden.filter((x) => x !== l) : [...s.hidden, l];
    save(); refreshLive(); return;
  }
  if (act === 'sec-up') {
    const i = S.sections.findIndex((x) => x.id === el.dataset.id);
    if (i > 0) { [S.sections[i - 1], S.sections[i]] = [S.sections[i], S.sections[i - 1]]; save(); render(); }
    return;
  }
  if (act === 'toggle-worse') { S.settings.hideWorse = !S.settings.hideWorse; save(); render(); return; }
  if (act === 'more') { extraWindow.set(el.dataset.id, (extraWindow.get(el.dataset.id) || 0) + 60); refreshLive(); return; }
  if (act === 'stop-post') {
    const id = el.dataset.id;
    if (stopUi.posts.has(id)) stopUi.posts.delete(id); else stopUi.posts.add(id);
    for (const c of document.querySelectorAll('[data-act="stop-post"]')) c.setAttribute('aria-pressed', String(!stopUi.posts.size || stopUi.posts.has(c.dataset.id)));
    refreshLive(); return;
  }
  if (act === 'stop-save') {
    const to = stopUi.to;
    return sectionSheet(null, { name: to ? `${stopUi.name} → ${epLabel(to)}` : stopUi.name, from: { type: 'stop', name: stopUi.name }, to });
  }
  if (act === 'nearby-save') {
    const q = nearbyQuery();
    return sectionSheet(null, { name: q.from.type === 'gps' ? 'W pobliżu' : `Odjazdy: ${epLabel(q.from)}`, from: q.from, to: null, rFrom: q.rFrom });
  }
  if (act === 'update-data') {
    el.disabled = true;
    const changed = await loadData();
    el.disabled = false;
    toast(changed ? 'Wczytano nowy rozkład' : LOAD_ERR ? `Nie udało się sprawdzić: ${LOAD_ERR}` : 'Masz najnowszy rozkład');
    render();
    if (changed) pollRt();
    return;
  }
  if (act === 'reload') { location.reload(); return; }
  if (act === 'export') {
    const blob = new Blob([JSON.stringify({ app: 'odjazdy-poznan', v: 1, exported: new Date().toISOString(), ...S }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob); a.download = 'odjazdy-ustawienia.json';
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
    return;
  }
  if (act === 'import') { $('#import-file').click(); return; }
  if (act === 'history-clear') {
    if (!confirm('Wyczyścić historię wyszukiwania?')) return;
    S = { ...S, history: [] }; save(); render(); toast('Wyczyszczono historię wyszukiwania');
    return;
  }
});
$('#back').addEventListener('click', () => { location.hash = $('#back').dataset.to || '#/'; });

document.addEventListener('change', async (e) => {
  const el = e.target;
  if (el.id === 'import-file' && el.files?.[0]) {
    try {
      const text = await el.files[0].text();
      if (text.length > 1_000_000) throw new Error('Plik jest za duży');
      const data = normalizeState(JSON.parse(text));
      const nPlaces = data.places.length, nSections = data.sections.length;
      if (!confirm(`Zastąpić obecne ustawienia? (${nPlaces} ${plural(nPlaces, 'miejsce', 'miejsca', 'miejsc')}, ${nSections} ${plural(nSections, 'sekcja', 'sekcje', 'sekcji')})`)) return;
      S = data; save(); applyTheme(); render(); toast('Zaimportowano');
    } catch (err) { toast(`Nie udało się zaimportować: ${err.message}`); }
    el.value = '';
    return;
  }
  if (el.dataset.act === 'nearby-src') { S.nearby.src = el.value; save(); render(); return; }
  const k = el.dataset.set;
  if (k) {
    const st = S.settings;
    if (el.type === 'checkbox') st[k] = el.checked;
    else if (typeof DEFAULT_SETTINGS[k] === 'number') st[k] = +el.value;
    else st[k] = el.value;
    S = normalizeState(S); save();
    if (k === 'theme') applyTheme();
    if (k === 'rt' || k === 'rtUrl') { RT.data = null; RT.error = null; pollRt(); }
    render();
  }
});
document.addEventListener('input', (e) => {
  const el = e.target;
  if (el.dataset.act === 'nearby-r') {
    S.nearby.r = +el.value;
    const out = $('[data-out="r"]'); if (out) out.textContent = fmtDist(S.nearby.r);
    clearTimeout(el._t); el._t = setTimeout(() => { save(); render(); }, 250);
  }
  if (el.dataset.set && el.type === 'range') {
    const out = $(`[data-out="${el.dataset.set}"]`);
    if (out) out.textContent = el.dataset.set === 'detour' ? (+el.value).toFixed(2).replace('.', ',') : el.dataset.set === 'window' ? `${el.value} min` : fmtDist(+el.value);
  }
});
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && $('#sheet-root').firstChild) closeSheet(); });
window.addEventListener('hashchange', () => { closeSheet(); safeRender(); window.scrollTo(0, 0); });

function applyTheme() {
  const t = S.settings.theme;
  if (t === 'auto') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}

// ======================================================================
// Start
// ======================================================================
function safeRender() {
  try { render(); } catch (e) {
    console.error(e);
    $('#view').classList.remove('full');
    $('#view').innerHTML = `<div class="banner err">Błąd widoku: ${esc(e.message)}</div><a class="link" href="#/">Strona główna</a>`;
  }
}
async function boot() {
  applyTheme();
  safeRender();
  await loadData();
  safeRender();
  pollRt();
  setInterval(refreshLive, 15000);
  setInterval(pollRt, 20000);
  document.addEventListener('visibilitychange', async () => {
    if (document.hidden) { stopGps(); return; }
    if (Date.now() - metaCheckedAt > 30 * 60000) await loadData();
    safeRender(); // wznawia lokalizację tam, gdzie potrzebna
    pollRt();
  });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    // lokalnie (npm run dev) bez SW, żeby zmiany w kodzie były widoczne od razu; ?sw wymusza
    const dev = /^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname) && !/[?&]sw\b/.test(location.search);
    if (dev) navigator.serviceWorker.getRegistrations().then((rs) => rs.forEach((r) => r.unregister())).catch(() => {});
    else navigator.serviceWorker.register('sw.js').catch(() => { /* bez trybu offline */ });
  }
}
boot();
