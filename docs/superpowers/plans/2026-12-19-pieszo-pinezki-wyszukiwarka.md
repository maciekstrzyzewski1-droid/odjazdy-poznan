# Pieszo, wyszukiwarka z pamięcią, adresy i pinezki – plan wdrożenia

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Wiersz „Pieszo” w każdym zapytaniu z celem, jedno pole wyszukiwania (historia + pinezki + przystanki + adresy Poznania offline) i zakładka „Mapa” z kolorowymi pinezkami, które od razu pokazują wszystkie opcje dojazdu.

**Architecture:** Czysta logika w nowych modułach bez DOM (`engine.js`, `state.js`, `search.js`, `addr.js`, `pins.js`) testowana w Node; widoki w małych modułach (`rows.js`, `search-ui.js`, `map-view.js`) wołane z `app.js`, który najpierw chudnie (wydzielenie bez zmiany działania). Adresy z PRG (GUGiK) budowane w CI raz w tygodniu do `app/data/addr-<hash>.json`, ładowane leniwie.

**Tech Stack:** Vanilla JS (moduły ES, bez kroku budowania, bez zależności), Leaflet 1.9.4 (już w `app/vendor/`), Node 24 (`node --test`), GitHub Actions + Pages, WFS GUGiK.

**Spec:** `docs/superpowers/specs/2026-12-19-pinezki-wyszukiwarka-design.md` oraz `docs/superpowers/specs/2026-12-01-pieszo-design.md` (część 1). Wykonawca czyta oba.

## Global Constraints

- Zero nowych zależności (npm, CDN). Leaflet tylko z `app/vendor/leaflet/` (wersja 1.9.4 – dokumentacja: https://leafletjs.com/reference-1.9.4.html, **nie** `reference.html`, która opisuje 2.0).
- Telefon łączy się tylko z: własną stroną, kafelkami `tile.openstreetmap.org` i Workerem RT. Wpisywany tekst, historia i lokalizacja nie opuszczają urządzenia.
- `app/app.js` nie może przekroczyć 1241 linii (stan wyjściowy); każdy nowy plik ≤ 800 linii (cel 200–400); funkcje < 50 linii.
- Nowe funkcje stanu są niemutujące (zwracają nowy obiekt/tablicę); `app.js` przypisuje `S = …; save()`.
- Każdy nowy plik w `app/` dopisz do `SHELL_FILES` w `app/sw.js` i podbij `SHELL` (`odjazdy-shell-vN`) – inaczej tryb offline się psuje.
- Teksty widoczne dla użytkownika po polsku, dokładnie jak w tym planie (cudzysłowy „”, półpauza –).
- Wszystko, co trafia do `innerHTML`, przez `esc()`; litera pinezki w Leaflecie przez element z `textContent`.
- Rozkład **nigdy** nie przestaje się publikować z powodu adresów (krok CI z adresami nie może zatrzymać joba).
- Praca na gałęziach: część 1 na `feat/pieszo`, części 2–3 na `feat/pinezki`. **Scalenie do `main` = publikacja** (push na `main` uruchamia deploy) – tylko po wyraźnym „tak” Maćka.
- Każdy commit kończy się linią `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Testy: `node --test "tests/*.test.mjs"` (cały zestaw) lub `node --test tests/<plik>.test.mjs`.
- Sprawdzenie UI (CLAUDE.md): `npm run dev` w tle (port 8787), Playwright na http://localhost:8787 w 1280×800 i 390×844, zrzuty ekranu, **zero błędów w konsoli**. Lokalizację w Playwright ustawiasz przez `context.grantPermissions(['geolocation'])` + `context.setGeolocation({ latitude: 52.4064, longitude: 16.9252 })`.

## Decyzje do planu (rozstrzygnięcia luk z przeglądu projektu – do sprawdzenia przez Maćka)

1. **Wybór wyniku w „Szukaj”:** przystanek → tablica przystanku (jak dziś); pinezka → mapa z trasami do niej; adres → mapa wycentrowana na adresie z okienkiem tras „stąd tam” i przyciskiem „Wbij pinezkę tutaj”; ulica bez numeru → **wpisuje „Półwiejska ” do pola i czeka na numer** (zmiana względem projektu: środek długiej ulicy dawałby złe przystanki i czasy).
2. **„Przypnij na Trasy”** = zwykła sekcja „Moja lokalizacja → pinezka” (jak dzisiejsze „Utwórz też sekcję”). „Odepnij” usuwa tylko takie sekcje; sekcje z innym startem zostają. Miejsce z taką sekcją liczy się jako przypięte. Bez nowej flagi.
3. **Wydania:** „Pieszo” wychodzi samo; wyszukiwarka + adresy + mapa wychodzą razem (jedno wydanie, bez przejściowych zachowań).
4. **Adresy bez nazwy ulicy w PRG** (856 z 63 087 = 1,4%, m.in. przy Świętym Wojciechu) – w tej wersji pomijane, liczba zapisana w logu CI. Uzupełnienie (np. z OSM) – osobne zadanie później.

## Review Focus

1. **Adresy jeszcze niewczytane / pierwsze użycie bez internetu** – wyszukiwarka ma działać na historii, pinezkach i przystankach i pokazać wiersz stanu („Wczytuję adresy…” / „Adresy chwilowo niedostępne”), a nie pustą listę. Test: Task 7 (`suggest` z `addr: null`), Task 9 (Playwright offline).
2. **Usunięta pinezka wciąż wskazywana** (historia, sekcje, link `#/map/<id>`) – bez błędu: historia i sekcje sprzątnięte, mapa otwiera się bez okienka + komunikat. Test: Task 10 (`removePlace`), Task 12 (Playwright).
3. **Import starego pliku ustawień** (bez `color`, bez `history`, z `recent`) – miejsca dostają kolor `amber`, `recent` zamienia się w historię. Test: Task 8 i Task 10 (`normalizeState`).
4. **Nazwa pinezki z HTML** (`<img src=x onerror=alert(1)>`) – wyświetla się jako tekst na mapie, w liście i w okienku. Test: Task 10 (`pinLetter`), Task 12 (Playwright: brak alertu, tekst widoczny).
5. **Brak zgody na GPS na mapie** – mapa i pinezki działają, okienko pinezki pokazuje kartę zgody, a „Skąd” pozwala wybrać miejsce lub przystanek. Test: Task 12 (Playwright z odmową lokalizacji).

---

# Część 1 – „Pieszo” (gałąź `feat/pieszo`)

### Task 1: Wydzielenie modułów z `app.js` bez zmiany działania

**Files:**
- Create: `app/util.js`, `app/state.js`, `app/rows.js`
- Modify: `app/app.js`, `app/sw.js`
- Test: `tests/state.test.mjs`

**Interfaces:**
- Produces (`app/util.js`): `esc(s)`, `uid()`, `fmtDist(m)`, `postOf(code)`, `kindOf(route)`, `isTram(route)`, `badge(route, sm?)`, `clamp(x, a, b)` – przeniesione 1:1 z `app.js`.
- Produces (`app/state.js`): `DEFAULT_SETTINGS`, `validEp(ep) → boolean`, `normalizeState(raw, nowMs = Date.now()) → State` – przeniesione 1:1 (parametr `nowMs` na razie nieużywany).
- Produces (`app/rows.js`): `rowKey(r) → string`, `rowHtml(r, now, { tt, rt, open, compact }) → string` (gdzie `rt` = `RT.data` albo `null`), oraz wewnętrzne `minsHtml`, `delayHtml`, `leaveHtml`, `stopListHtml`, `detailHtml`, `vehPosOf` – przeniesione z `app.js`, globalne `TT`/`RT.data`/`expanded` zastąpione parametrami.

- [ ] **Step 1: Write the failing test** `tests/state.test.mjs`

```js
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
```

- [ ] **Step 2:** Run `node --test tests/state.test.mjs` → FAIL (`Cannot find module '../app/state.js'`).
- [ ] **Step 3:** Przenieś kod do trzech modułów; `app.js` importuje je zamiast definiować. `resultsHtml` zostaje w `app.js` i woła `rowHtml(r, now, { tt: TT, rt: RT.data, open: !compact && expanded.has(rowKey(r)), compact })`. Dopisz `util.js`, `state.js`, `rows.js` do `SHELL_FILES`, `SHELL` → `odjazdy-shell-v4`.
- [ ] **Step 4:** Run `node --test "tests/*.test.mjs"` → PASS (27 dotychczasowych + 2 nowe). `wc -l app/app.js` ≤ 1060 (wydzielamy ok. 200 linii).
- [ ] **Step 5:** Playwright (Global Constraints): strona główna z jedną sekcją, „W pobliżu”, tablica przystanku „Rondo Kaponiera”, rozwinięty wiersz – wygląd jak przed zmianą, zero błędów konsoli.
- [ ] **Step 6: Commit** `git commit -m "Wydzielenie util/state/rows z app.js (bez zmiany działania)"`

### Task 2: Silnik „Pieszo”

**Files:**
- Modify: `app/engine.js`
- Test: `tests/walk.test.mjs`

**Interfaces:**
- Produces: `WALK_MAX_SEC = 2700`, `WALK_MIN_M = 50`,
  `walkEstimate(a, b, { speed, detour }) → { dist, sec } | null` (a, b: `{ lat, lon }`; `sec = Math.round(dist × detour ÷ speed × 60)`; `null` gdy `dist < WALK_MIN_M`),
  `addWalkRow(rows, est, nowMs) → rows'` (nowa tablica; dokleja na początek `{ walkOnly: true, dist, sec, dep: nowMs, pDep: nowMs, leave: nowMs, door: nowMs + sec*1000 }`, gdy `est` i (`sec ≤ WALK_MAX_SEC` albo `door ≤` najmniejsze `door` wśród `rows`; pusta lista `rows` → wiersz pokazany, bo innej opcji nie ma)).
- Modifies: `markWorse(rows, nowMs)` – wiersz `walkOnly` bierze udział w wyborze `best`, ale nigdy nie dostaje `worse` i nie jest alternatywą dla innych.

- [ ] **Step 1: Write the failing tests** `tests/walk.test.mjs`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { walkEstimate, addWalkRow, markWorse, WALK_MAX_SEC } from '../app/engine.js';
const A = { lat: 52.4064, lon: 16.9252 };
const north = (m) => ({ lat: A.lat + m / 111194.93, lon: A.lon });
const opts = { speed: 80, detour: 1.3 };
const T = Date.UTC(2026, 11, 19, 9);           // 10:00 w Warszawie
const MIN = 60000;

test('walkEstimate: 1200 m × 1,3 ÷ 80 m/min = 19,5 min = 1170 s', () => {
  const e = walkEstimate(A, north(1200), opts);
  assert.ok(Math.abs(e.dist - 1200) < 1);
  assert.equal(e.sec, 1170);
});
test('walkEstimate: poniżej 50 m – brak wiersza', () => {
  assert.equal(walkEstimate(A, north(40), opts), null);
});
test('addWalkRow: daleki cel pokazany tylko, gdy pieszo najszybciej', () => {
  const est = { dist: 4000, sec: 50 * 60 };
  const busFast = [{ leave: T + 5 * MIN, door: T + 40 * MIN }];
  const busSlow = [{ leave: T + 5 * MIN, door: T + 60 * MIN }];
  assert.equal(addWalkRow(busFast, est, T).length, 1);
  const out = addWalkRow(busSlow, est, T);
  assert.equal(out.length, 2);
  assert.equal(out[0].walkOnly, true);
  assert.equal(out[0].door, T + 50 * MIN);
  assert.equal(busSlow.length, 1); // bez mutacji
});
test('addWalkRow: bliski cel (≤ 45 min) zawsze', () => {
  assert.equal(addWalkRow([], { dist: 1200, sec: 1170 }, T).length, 1);
  assert.ok(WALK_MAX_SEC === 45 * 60);
});
test('markWorse: pieszo nie przygasza i nie jest przygaszane', () => {
  const walk = { walkOnly: true, leave: T, door: T + 20 * MIN };
  const bus = { leave: T + 5 * MIN, door: T + 15 * MIN };
  const bus2 = { leave: T + MIN, door: T + 25 * MIN };
  markWorse([walk, bus, bus2], T);
  assert.equal(bus.best, true);
  assert.equal(walk.worse, null);
  assert.equal(bus2.worse, bus);
  const fastWalk = { walkOnly: true, leave: T, door: T + 10 * MIN };
  markWorse([fastWalk, bus], T);
  assert.equal(fastWalk.best, true);
  assert.equal(bus.worse, null);
});
```

- [ ] **Step 2:** Run `node --test tests/walk.test.mjs` → FAIL (`walkEstimate is not a function`).
- [ ] **Step 3:** Zaimplementuj w `app/engine.js` (używa istniejącego `distM`).
- [ ] **Step 4:** Run `node --test "tests/*.test.mjs"` → PASS (w tym stary test `markWorse`).
- [ ] **Step 5: Commit** `git commit -m "Silnik: szacowanie dojścia pieszo i zasady wiersza Pieszo"`

### Task 3: Wiersz „Pieszo” w wynikach i ustawienie

**Files:**
- Modify: `app/app.js` (`runQuery`, `resultsHtml`, `viewHome`, `viewSettings`), `app/rows.js`, `app/state.js`, `app/style.css`
- Test: `tests/state.test.mjs` (rozszerzenie)

**Interfaces:**
- Consumes: `walkEstimate`, `addWalkRow` (Task 2); `rowHtml` (Task 1).
- Produces: `DEFAULT_SETTINGS.walk = true`; `walkRowHtml(r, now, { open, speed, detour }) → string` w `rows.js`; `rowKey(r)` zwraca `'walk'` dla `walkOnly`.

Zasady (z projektu „Pieszo”): w `runQuery`, gdy jest cel (`B`) i `S.settings.walk`, po `dedupeTrips`/`pruneTransfers`, a przed `markWorse`: `rows = addWalkRow(rows, walkEstimate(A, B, S.settings), now)`. Sortowanie „Odjazd”: wiersz pieszo zawsze pierwszy; „Na miejscu”: według `door`. Licznik na karcie strony głównej („N kursów…”) nie liczy wiersza pieszo. Gdy oprócz pieszo nie ma kursów, pod wierszem `<p class="hint">Brak kursów w najbliższych N min.</p>`.

Wiersz (dokładny tekst): ikona pieszego (SVG w miejscu numeru linii), `l1`: „Pieszo · ok. 1,2 km” (`fmtDist`) + znacznik „najszybciej”, gdy `r.best`; po prawej „ok. 20 min” (`Math.round(sec/60)`), pod spodem „na miejscu 10:20”, wyjście „teraz”. Po stuknięciu: „Liczymy: 1,2 km w linii prostej × krętość ulic 1,3 ÷ tempo 80 m/min ≈ 20 min. Przy rzece lub torach droga bywa dłuższa.”

Ustawienia → „Chodzenie i wyniki”: `<label class="check"><input type="checkbox" data-set="walk"> Pokazuj dojście pieszo jako opcję</label>`.

- [ ] **Step 1: Failing test** (dopisz do `tests/state.test.mjs`): `assert.equal(normalizeState(null).settings.walk, true); assert.equal(normalizeState({ settings: { walk: false } }).settings.walk, false);`
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Zaimplementuj według zasad wyżej.
- [ ] **Step 4:** Run `node --test "tests/*.test.mjs"` → PASS.
- [ ] **Step 5:** Playwright: sekcja z GPS (Global Constraints) do przystanku „Most Teatralny” (ok. 1 km) → wiersz „Pieszo” na górze przy „Odjazd”, wg godziny przy „Na miejscu”; stuknięcie pokazuje wyjaśnienie; wyłączenie w Ustawieniach chowa wiersz; sekcja do odległego celu (np. „Os. Sobieskiego”) – brak wiersza. Zrzuty desktop + mobile, zero błędów konsoli.
- [ ] **Step 6: Commit** `git commit -m "Pieszo jako opcja w wynikach i przełącznik w ustawieniach"`
- [ ] **Step 7: Wydanie 1:** `code-reviewer` na diffie gałęzi, raport dla Maćka (co widać, zrzuty). Po jego „tak”: `git checkout main && git merge --ff-only feat/pieszo && git push`, linia w dzienniku scratchbooka.

---

# Części 2–3 – wyszukiwarka, adresy, mapa (gałąź `feat/pinezki`, jedno wydanie)

### Task 4: Próba dostępu do PRG z serwerów GitHuba

**Files:**
- Create (tymczasowo): `.github/workflows/probe-prg.yml`

- [ ] **Step 1:** Workflow uruchamiany `on: push: branches: [feat/pinezki]`, jeden job `ubuntu-latest`, krok `curl -sS -w '\n%{http_code} %{time_total}s\n'` na:
  `https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=adresyUlice:A07_Punkty_adresowe&RESULTTYPE=hits&CQL_FILTER=ID_GMINY%3D%273064011%27`
  oraz to samo z `COUNT=2&SRSNAME=urn:ogc:def:crs:EPSG::4326&PROPERTYNAME=adresyUlice:NAZWA_ULICY,adresyUlice:NUMER_PORZADKOWY,adresyUlice:ID_IIP,adresyUlice:GEOMETRIA` (zamiast `RESULTTYPE=hits`).
- [ ] **Step 2:** Push gałęzi, `gh run watch` → oczekiwane: HTTP 200, `numberMatched="63087"` (± kilkaset), druga odpowiedź zawiera `<gml:pos>52.… 16.…</gml:pos>`. Zapisz, czy `PROPERTYNAME` działa (mniejsza odpowiedź) – Task 6 używa go tylko wtedy.
- [ ] **Step 3:** Usuń plik workflow, commit `git commit -m "Usunięcie próby PRG"`.
- [ ] **Jeśli HTTP ≠ 200 lub timeout:** zatrzymaj się, zgłoś wynik. Zapas z projektu: Overpass (`[out:json][timeout:240];area(id:3602456294)->.a;nwr["addr:housenumber"]["addr:street"](area.a);out center tags;`) z atrybucją „© współtwórcy OpenStreetMap (ODbL)” – Task 6 zmienia wtedy tylko źródło, format wyjścia bez zmian.

### Task 5: Format pliku adresów – pakowanie, odczyt, szukanie

**Files:**
- Create: `scripts/lib/addr-pack.mjs`, `app/addr.js`
- Test: `tests/addr.test.mjs`

**Interfaces:**
- Produces – format pliku (`AddrFile`):
  `{ v: 1, built: ISO, src: 'PRG GUGiK', count, lat0: 52.25, lon0: 16.70, streets: string[], pts: Array<Array<string|number>> }` – `streets` posortowane `localeCompare(…, 'pl')`; `pts[i]` to płaska lista trójek `[hn, dLat, dLon, …]` dla ulicy `i`, numery w porządku `localeCompare(…, 'pl', { numeric: true })`; współrzędne w jednostkach 1e-5° (`Math.round((lat − lat0) × 1e5)`), pierwsza trójka względem `(lat0, lon0)`, kolejne względem poprzedniego punktu; różnice liczone z już zaokrąglonych wartości, więc błąd się nie sumuje (maks. 0,5e-5° ≈ 0,6 m).
- Produces (`scripts/lib/addr-pack.mjs`): `packAddr(points, builtIso) → AddrFile` (points: `{ street, hn, lat, lon }`; pomija `street == null`), `validateAddr(file, { min = 50000, max = 90000 } = {}) → string[]` (błędy: liczba poza zakresem, punkt poza prostokątem szer. 52,25–52,55 / dł. 16,70–17,10, `v !== 1`).
- Produces (`app/addr.js`, bez DOM): `decodeAddr(file) → AddrIndex`, `searchAddr(index, qWords, limit = 8) → AddrHit[]`, `nearestAddr(index, lat, lon, maxM) → { label, lat, lon, dist } | null`.
  `AddrHit = { kind: 'street', name, lat, lon, n } | { kind: 'addr', name, hn, label: `${name} ${hn}`, lat, lon }`; `qWords` = `normalize(q).split(' ').filter(Boolean)` (`normalize` z `engine.js`).

Algorytm `searchAddr` (testy go wyznaczają): (1) jeśli **wszystkie** słowa są początkami słów nazwy ulicy → wiersze `street` (najpierw ulice, których znormalizowana nazwa zaczyna się od całego zapytania, potem alfabetycznie); (2) inaczej, jeśli istnieje słowo zaczynające się cyfrą: **ostatnie** takie słowo to numer, reszta musi pasować do ulicy → wiersze `addr` z numerami, których `hn.toLowerCase()` zaczyna się od tego słowa, z co najwyżej 5 ulic; (3) inaczej `[]`.

- [ ] **Step 1: Failing tests** `tests/addr.test.mjs`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalize } from '../app/engine.js';
import { packAddr, validateAddr } from '../scripts/lib/addr-pack.mjs';
import { decodeAddr, searchAddr, nearestAddr } from '../app/addr.js';
const P = (street, hn, lat, lon) => ({ street, hn, lat, lon });
const PTS = [P('Półwiejska', '2', 52.4031, 16.9301), P('Półwiejska', '2a', 52.4030, 16.9302), P('Półwiejska', '42', 52.4002, 16.9268),
  P('Półwiejska', '44', 52.4000, 16.9266), P('Polna', '5', 52.4180, 16.8930), P('3 Maja', '12', 52.4080, 16.9230),
  P('3 Maja', '1', 52.4085, 16.9235), P('Święty Marcin', '80', 52.4075, 16.9180), P('Święty Marcin', '8', 52.4079, 16.9290),
  P(null, '27', 52.4090, 16.9350)];
const idx = decodeAddr(packAddr(PTS, '2026-12-19T00:00:00Z'));
const q = (s) => searchAddr(idx, normalize(s).split(' ').filter(Boolean)).map((h) => h.label || h.name);

test('pakowanie: pomija adres bez ulicy, współrzędne ±1,2 m', () => {
  assert.equal(idx.count, 9);
  const h = searchAddr(idx, ['polwiejska', '42'])[0];
  assert.ok(Math.abs(h.lat - 52.4002) < 1.1e-5 && Math.abs(h.lon - 16.9268) < 1.1e-5);
});
test('szukanie: początki słów, bez polskich znaków, numer na końcu', () => {
  assert.deepEqual(q('pol 4'), ['Półwiejska 42', 'Półwiejska 44']);
  assert.deepEqual(q('swiety marcin 8'), ['Święty Marcin 8', 'Święty Marcin 80']);
  assert.deepEqual(q('3 maja 12'), ['3 Maja 12']);
  assert.deepEqual(q('polwiejska 2'), ['Półwiejska 2', 'Półwiejska 2a']);
  assert.deepEqual(q('3 maja'), ['3 Maja']);
  assert.deepEqual(q('pol'), ['Polna', 'Półwiejska']);
  assert.deepEqual(q('xyz 1'), []);
});
test('najbliższy adres w promieniu', () => {
  assert.equal(nearestAddr(idx, 52.40021, 16.92682, 40).label, 'Półwiejska 42');
  assert.equal(nearestAddr(idx, 52.30, 16.80, 40), null);
});
test('walidacja pliku', () => {
  assert.deepEqual(validateAddr(packAddr(PTS, 'x'), { min: 1, max: 100 }), []);
  assert.equal(validateAddr(packAddr(PTS, 'x')).length > 0, true);              // za mało adresów
  assert.equal(validateAddr(packAddr([P('A', '1', 50.0, 16.9)], 'x'), { min: 1 }).length > 0, true); // poza Poznaniem
});
```

- [ ] **Step 2:** Run `node --test tests/addr.test.mjs` → FAIL (brak modułów).
- [ ] **Step 3:** Zaimplementuj. `nearestAddr`: wstępny filtr prostokątem jak `Timetable.nearStops`, potem `distM`.
- [ ] **Step 4:** Run → PASS. Pomiar: 63 000 sztucznych punktów (2300 ulic) → `searchAddr` < 10 ms na zapytanie (`performance.now()` w teście pomocniczym, nie w zestawie).
- [ ] **Step 5: Commit** `git commit -m "Format pliku adresów: pakowanie, odczyt i szukanie po początkach słów"`

### Task 6: Pobieranie adresów PRG w CI

**Files:**
- Create: `scripts/lib/prg.mjs`, `scripts/build-addr.mjs`
- Modify: `.github/workflows/deploy.yml`, `tests/data.test.mjs`, `.gitignore` (`.cache/`)
- Test: `tests/addr.test.mjs` (rozszerzenie)

**Interfaces:**
- Consumes: `packAddr`, `validateAddr` (Task 5).
- Produces (`scripts/lib/prg.mjs`): `prgUrl(startIndex, count) → string`, `parsePrgPage(xml) → { matched: number | null, points: Array<{ uuid, street: string | null, hn, lat, lon }> }` – rzuca błąd, gdy `srsName` punktu ≠ `urn:ogc:def:crs:EPSG::4326`; `uuid` = część UUID z `ID_IIP` (`PL.PZGIK.200.PRG_<uuid>_<data>`); dekoduje encje XML (`&amp;`, `&lt;`, `&gt;`, `&quot;`, `&apos;`).
- Produces (`scripts/build-addr.mjs`, CLI): `node scripts/build-addr.mjs [--out app/data] [--cache .cache/addr] [--max-age-days 7]`; wynik: `app/data/addr-<sha256 12 znaków>.json` + w `app/data/meta.json` pola `files.addr` i `addr: { count, built }`.

Stałe: `prgUrl` = `https://mapy.geoportal.gov.pl/wss/ext/wfs/KrajowaIntegracjaNumeracjiAdresowej?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&TYPENAMES=adresyUlice:A07_Punkty_adresowe&SRSNAME=urn:ogc:def:crs:EPSG::4326&CQL_FILTER=ID_GMINY%3D%273064011%27&COUNT=<count>&STARTINDEX=<startIndex>` (+ `PROPERTYNAME=…` z Task 4, jeśli działało); strona 5000; każde zapytanie: limit 120 s (`AbortSignal.timeout`), 3 próby z przerwą 5 s / 15 s / 45 s; strony kolejno (bez równoległości); kolejność domyślna serwera (stabilna, sprawdzona 19.12), bez `SORTBY`; bez własnego nagłówka User-Agent.

Logika `build-addr.mjs`:
1. Jeśli `<cache>/addr.json` istnieje i `built` młodsze niż `--max-age-days` → użyj go.
2. Inaczej pobierz wszystkie strony, deduplikuj po `uuid`; liczba unikalnych ≠ `matched` → błąd pobierania. Sukces → `packAddr` → `validateAddr` puste → zapisz do cache.
3. Błąd pobierania lub walidacji → użyj cache w dowolnym wieku; brak cache → wypisz ostrzeżenie (`::warning::Adresy niedostępne – publikacja bez adresów`) i zakończ kodem 0 bez zmian w `meta.json`.
4. Wypisz: liczbę adresów, liczbę pominiętych bez ulicy, rozmiar surowy i po gzip.

Workflow (`deploy.yml`, w jobie `build` po kroku rozkładu, przed „Testy”):

```yaml
      - name: Tydzień (klucz pamięci adresów)
        id: week
        run: echo "week=$(date -u +%G-%V)" >> "$GITHUB_OUTPUT"
      - uses: actions/cache@<aktualna główna wersja>
        with:
          path: .cache/addr
          key: addr-${{ steps.week.outputs.week }}
          restore-keys: addr-
      - name: Adresy Poznania (PRG, raz w tygodniu)
        continue-on-error: true
        run: node scripts/build-addr.mjs
```

(Aktualną wersję `actions/cache` sprawdź przed użyciem: `gh api repos/actions/cache/releases/latest --jq .tag_name`.)

- [ ] **Step 1: Failing tests** (dopisz do `tests/addr.test.mjs`): `parsePrgPage` na ręcznie zapisanym fragmencie XML z dwoma `<wfs:member>` (jeden z `NAZWA_ULICY` „Antoniego Kosińskiego”, `NUMER_PORZADKOWY` „24”, `<gml:pos>52.38914039 16.91415935</gml:pos>`, `ID_IIP` `PL.PZGIK.200.PRG_5614820d-e74a-4435-b4c8-69f4deb13070_2026-05-15T08:06:53+02:00`; drugi bez `NAZWA_ULICY`) i `numberMatched="63087"` na `wfs:FeatureCollection` → `matched === 63087`, `points[0]` = `{ uuid: '5614820d-e74a-4435-b4c8-69f4deb13070', street: 'Antoniego Kosińskiego', hn: '24', lat: 52.38914039, lon: 16.91415935 }`, `points[1].street === null`; ten sam fragment ze `srsName="urn:ogc:def:crs:EPSG::2180"` → `assert.throws`. W `tests/data.test.mjs`: test pomijany, gdy `meta.files.addr` brak; inaczej plik dekoduje się, `count` 50 000–90 000, `searchAddr(idx, ['polwiejska'])[0].name === 'Półwiejska'`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Zaimplementuj `prg.mjs`, `build-addr.mjs`, zmiany w workflow.
- [ ] **Step 4:** Lokalnie: `node scripts/build-data.mjs && node scripts/build-addr.mjs` → plik `addr-*.json` (ok. 1,1–1,3 MB, gzip 0,3–0,4 MB), wpis w `meta.json`; drugie uruchomienie używa cache (bez sieci, < 1 s). Run `node --test "tests/*.test.mjs"` → PASS.
- [ ] **Step 5:** Odporność: uruchom z niedziałającym adresem (zmienna `PRG_URL_OVERRIDE=http://127.0.0.1:9/` czytana przez `prgUrl` tylko w tym celu) i pustym cache → kod 0, ostrzeżenie, `meta.json` bez `files.addr`.
- [ ] **Step 6: Commit** `git commit -m "CI: adresy Poznania z PRG raz w tygodniu, z pamięcią i bez blokowania rozkładu"`

### Task 7: Wyszukiwanie z pamięcią – czysta logika

**Files:**
- Create: `app/search.js`
- Test: `tests/search.test.mjs`

**Interfaces:**
- Consumes: `normalize` (engine), `searchAddr` (Task 5).
- Produces: stałe `HIST_HALF_LIFE_DAYS = 7`, `HIST_MAX_USES = 30`, `HIST_MAX_ITEMS = 200`, `HIST_IN_SUGGEST = 5`, `SUGGEST_LIMIT = 12`;
  `HistoryItem = { k: 'stop' | 'place' | 'addr', id, label, lat?, lon?, t: number[] }` (`t` – czasy użyć, najnowszy pierwszy);
  `frecency(item, nowMs) → number` = Σ 0,5^(max(0, nowMs − t) ÷ (7 × 86 400 000)) (czas z przyszłości liczony jak „teraz”);
  `recordUse(history, { k, id, label, lat?, lon? }, nowMs) → History` (nowa tablica; dopisuje czas, przycina do 30 czasów i 200 pozycji – wypadają najniższe `frecency`);
  `forget(history, k, id) → History`; `topHistory(history, nowMs, n) → HistoryItem[]`;
  `suggest(q, { history, places, stopsFor, addr, nowMs, limit = SUGGEST_LIMIT }) → Suggestion[]`,
  `Suggestion = { k: 'stop' | 'place' | 'addr' | 'street', id, label, sub, lat, lon, hist }`.

Konwencje `id`: przystanek = nazwa zespołu, pinezka = `place.id`, adres = `${ulica}|${numer}`, ulica = nazwa. `stopsFor(q, n)` = `TT.searchGroups` (zostaje dzisiejsze dopasowanie – „aponiera” działa). Kolejność: historia pasująca słowami (≤ 5, wg `frecency`; pozycje `place`, których nie ma w `places`, pomijane) → pinezki → przystanki → adresy (`addr` może być `null` – wtedy bez adresów); bez duplikatów `k+id`; puste `q` → `topHistory(…, 5)`. `sub`: „przystanek”, „pinezka”, „adres”, „ulica – wpisz numer”.

- [ ] **Step 1: Failing tests** `tests/search.test.mjs`

```js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timetable } from '../app/engine.js';
import { frecency, recordUse, forget, suggest, HIST_MAX_USES, HIST_MAX_ITEMS } from '../app/search.js';
const DAY = 86400000, now = Date.UTC(2026, 11, 19, 12);
const pw = { k: 'addr', id: 'Półwiejska|42', label: 'Półwiejska 42', lat: 52.4002, lon: 16.9268 };
const pn = { k: 'addr', id: 'Polna|5', label: 'Polna 5', lat: 52.418, lon: 16.893 };
const none = { places: [], stopsFor: () => [], addr: null, nowMs: now };

test('przykład z projektu: 30× dziś > 10× dwa tygodnie temu', () => {
  let h = [];
  for (let i = 0; i < 30; i++) h = recordUse(h, pw, now - i * 60000);
  for (let i = 0; i < 10; i++) h = recordUse(h, pn, now - 14 * DAY - i * 60000);
  assert.ok(Math.abs(frecency(h.find((x) => x.id === pw.id), now) - 30) < 0.1);
  assert.ok(Math.abs(frecency(h.find((x) => x.id === pn.id), now) - 2.5) < 0.01);
  const s = suggest('p', { ...none, history: h });
  assert.equal(s[0].label, 'Półwiejska 42');
  assert.equal(s[0].hist, true);
});
test('limity i brak mutacji', () => {
  const h0 = [];
  let h = recordUse(h0, pw, now);
  assert.equal(h0.length, 0);
  for (let i = 0; i < 40; i++) h = recordUse(h, pw, now + i);
  assert.equal(h[0].t.length, HIST_MAX_USES);
  for (let i = 0; i < 210; i++) h = recordUse(h, { k: 'stop', id: `S${i}`, label: `S${i}` }, now - i * DAY);
  assert.equal(h.length, HIST_MAX_ITEMS);
  assert.ok(h.some((x) => x.id === pw.id));          // najczęstsza zostaje
  assert.equal(forget(h, 'addr', pw.id).some((x) => x.id === pw.id), false);
});
test('bez adresów i z usuniętą pinezką: reszta działa', () => {
  const h = recordUse([], { k: 'place', id: 'gone', label: 'Praca' }, now);
  const groups = [{ name: 'Rondo Kaponiera', key: 'rondo kaponiera', lat: 52.4, lon: 16.9 }];
  const stopsFor = (q, n) => Timetable.prototype.searchGroups.call({ groups }, q, n);
  assert.deepEqual(suggest('praca', { ...none, history: h }), []);
  assert.equal(suggest('aponiera', { ...none, history: [], stopsFor })[0].label, 'Rondo Kaponiera');
});
```

- [ ] **Step 2:** Run → FAIL. **Step 3:** Zaimplementuj. **Step 4:** Run → PASS.
- [ ] **Step 5: Commit** `git commit -m "Wyszukiwanie: historia często+niedawno i scalanie podpowiedzi"`

### Task 8: Stan – historia, punkt-adres, migracja „Ostatnich”

**Files:**
- Modify: `app/state.js`, `app/app.js` (`areaFor`, `epLabel`, `epOptions`, `parseEp`, `viewStop`)
- Test: `tests/state.test.mjs` (rozszerzenie)

**Interfaces:**
- Produces: `validEp` przyjmuje `{ type: 'point', lat, lon, label }` (liczby skończone, `|lat| ≤ 90`, `|lon| ≤ 180`, `label` 1–60 znaków po przycięciu); `normalizeState(raw, nowMs)` zwraca `history: HistoryItem[]` (walidacja kształtu z Task 7, przycięcie 30/200) i **nie** zwraca już `recent`; gdy `raw.history` nie jest tablicą, a `raw.recent` jest – `history = recent.map((name, i) => ({ k: 'stop', id: name, label: name, t: [nowMs - i * 60000] }))`.
- `areaFor` dla `point` liczy jak dla miejsca (punkt = `ep`); `epLabel` → `ep.label`; `epOptions` dla wybranego `point` dodaje opcję `['keep', '📍 ' + label]`, a `parseEp('keep')` oznacza „bez zmiany” (obsłuż w `sectionSheet`). `viewStop` zamiast `S.recent` woła `S = { ...S, history: recordUse(S.history, { k: 'stop', id: name, label: name, lat: g.lat, lon: g.lon }, Date.now()) }`.

- [ ] **Step 1: Failing tests:** stary format `{ recent: ['Rondo Kaponiera', 'Most Teatralny'] }` → `history.length === 2`, `history[0].id === 'Rondo Kaponiera'`, `history[0].t[0] > history[1].t[0]`, `'recent' in s === false`; sekcja z `to: { type: 'point', lat: 52.4, lon: 16.9, label: 'Półwiejska 42' }` zostaje, z `label: ''` – odrzucona; wpis historii `{ k: 'zly', id: 'x', label: 'x', t: [1] }` – odrzucony.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Zaimplementuj. **Step 4:** Run `node --test "tests/*.test.mjs"` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Stan: historia wyszukiwania, cel z adresu, migracja ostatnich przystanków"`

### Task 9: Pole wyszukiwania w aplikacji

**Files:**
- Create: `app/search-ui.js`
- Modify: `app/app.js` (`loadData`, `viewStops`, `viewStop`, `stopPicker` → `pickTarget`, `epOptions`, `placeSheet`, `sectionSheet`, `viewSettings`, `footHtml`, `viewAbout`), `app/sw.js`, `app/index.html` (etykieta zakładki), `app/style.css`

**Interfaces:**
- Consumes: `suggest`, `recordUse`, `forget`, `topHistory` (Task 7), `decodeAddr` (Task 5).
- Produces (`app/search-ui.js`): `mountSearch(input, list, opts) → { refresh(): void, destroy(): void }`, gdzie `opts = { getHistory(), getPlaces(), stopsFor(q, n), getAddr(), addrState(): 'none' | 'loading' | 'ready' | 'error', ensureAddr(): Promise<void>, onPick(s: Suggestion), onForget(k, id) }`.
- Produces (`app/app.js`): `ensureAddr() → Promise<void>` (raz pobiera `data/${ADDR_FILE}`, `decodeAddr` → `ADDR`; błąd → `ADDR_ERR`, ponowna próba przy następnym `focus`), zmienne `ADDR_FILE` (ustawiane z `meta.files?.addr` przy **każdym** udanym pobraniu `meta.json`, także gdy wersja rozkładu się nie zmieniła), `ADDR`, `ADDR_ERR`; `pickTarget(onPick, parentRoot, { title })`.

Zachowanie `mountSearch`: `focus` → `ensureAddr()` i lista; puste pole → nagłówek „Ostatnio” i 5 żetonów z `topHistory` (jak w projekcie; ✕ na żetonie usuwa); wiersz podpowiedzi: ikona (🕘 historia, 🚏 przystanek, kropka w kolorze pinezki, ⌂ adres, ≡ ulica), nazwa, `sub`, przy historii przycisk ✕ (`aria-label="Usuń z historii"` → `onForget`); `addrState` `'loading'` → ostatni wiersz „Wczytuję adresy…”, `'none'`/`'error'` (przy niepustym zapytaniu) → „Adresy chwilowo niedostępne”; Enter wybiera pierwszy wiersz; wybór ulicy → `input.value = name + ' '`, `refresh()`, bez `onPick`; każdy inny wybór → `recordUse` (robi to `onPick` w `app.js`).

Podłączenia (w tym wydaniu, przed mapą): zakładka „Przystanki” → etykieta **„Szukaj”**, placeholder „Przystanek, adres albo pinezka”; wybór: przystanek → `#/stop/<nazwa>`, pinezka → `placeSheet(id)` (Task 12 zmienia na mapę), adres → `placeSheet(null, { name: label, lat, lon })` (Task 12 zmienia na mapę). „Dokąd?” na tablicy przystanku: `stopUi.to` staje się punktem (`{ type: 'stop' | 'place' | 'point', … }`), `q()` i „Zapisz jako sekcję” go używają. `epOptions`: „🚏 Przystanek…” → „🔎 Przystanek lub adres…” (`value="pick"`) → `pickTarget`; wybór → punkt `stop`/`place`/`point`. `placeSheet`: przycisk „🚏 Z przystanku” → „🔎 Szukaj” (ustawia punkt i nazwę, gdy pusta). Ustawienia: sekcja „Historia wyszukiwania” – „N pozycji” + przycisk „Wyczyść historię wyszukiwania” (`confirm`). Stopka i „O aplikacji”: gdy `META.addr` – „Adresy: Państwowy Rejestr Granic – GUGiK”. SW: wzorzec niezmiennych plików i `prune` obejmują `addr-` (`/\/data\/(tt|tripids|addr)-[0-9a-f]+\.json$/`), `search.js`, `search-ui.js`, `addr.js` w `SHELL_FILES`, `SHELL` +1.

- [ ] **Step 1:** Zaimplementuj (logika pokryta testami Task 5 i 7; ten krok to DOM).
- [ ] **Step 2:** Run `node --test "tests/*.test.mjs"` → PASS; `wc -l app/app.js` ≤ 1241.
- [ ] **Step 3:** Playwright (dane z Task 6 lokalnie): „Szukaj” → „pol 4” → „Półwiejska 42” w ≤ 1 s od pierwszego `focus`; wybór 3× „Półwiejska 42” → po wyczyszczeniu pola jest na górze „Ostatnio”, a po wpisaniu „p” – pierwsza z 🕘; ✕ usuwa ją; „aponiera” → Rondo Kaponiera; „3 maja” → wiersz ulicy, stuknięcie wpisuje „3 Maja ”; „Dokąd?” na tablicy „Rondo Kaponiera” z adresem → kursy + wiersz „Pieszo”; tryb offline (`context.setOffline(true)` po pierwszym wczytaniu) → adresy nadal działają; pierwsze uruchomienie offline bez pliku → „Adresy chwilowo niedostępne”, przystanki działają. W zakładce Sieć podczas pisania: zero zapytań. Zrzuty desktop + mobile, zero błędów konsoli.
- [ ] **Step 4: Commit** `git commit -m "Jedno pole wyszukiwania: historia, pinezki, przystanki i adresy"`

### Task 10: Pinezki – kolory i operacje na stanie

**Files:**
- Create: `app/pins.js`
- Modify: `app/state.js`, `app/util.js`
- Test: `tests/pins.test.mjs`

**Interfaces:**
- Produces (`app/util.js`): `PIN_COLORS = [['amber', '#ffb627'], ['red', '#e5484d'], ['green', '#30a46c'], ['blue', '#3e7bfa'], ['violet', '#8e4ec6'], ['pink', '#d6409f'], ['teal', '#12a594'], ['slate', '#6f7a86']]` (odcienie do korekty po zrzutach), `inkFor(hex) → '#141414' | '#ffffff'` (luminancja względna WCAG > 0,4 → ciemny).
- Produces (`app/state.js`): miejsca mają `color` z kluczy `PIN_COLORS`, inaczej `'amber'`.
- Produces (`app/pins.js`, bez DOM): `addPlace(S, place, { withSection, sectionId, radius }) → S'`, `updatePlace(S, id, patch) → S'`, `removePlace(S, id) → S'` (usuwa miejsce, sekcje z nim i wpisy historii `k: 'place'`), `isPinned(S, id) → boolean` (sekcja `from.type === 'gps'` i `to = { type: 'place', id }`), `pinToHome(S, id, sectionId) → S'` (sekcja `{ id: sectionId, name: '→ ' + nazwa, from: { type: 'gps' }, to: { type: 'place', id }, rFrom: S.settings.radius, rTo: S.settings.radius, tram: true, bus: true, hidden: [], sort: 'dep' }`), `unpinFromHome(S, id) → S'` (usuwa tylko sekcje GPS → ta pinezka), `nextColor(places) → klucz` (pierwszy nieużyty w kolejności `PIN_COLORS`, gdy wszystkie użyte – najrzadziej używany), `pinLetter(name) → string` (pierwszy znak po `trim()`, wielka litera; pusty → '•'), `pinName({ nearestAddrLabel, nearestStopName, count }) → string` („Półwiejska 42” / „przy: Rondo Kaponiera” / `Pinezka ${count + 1}`).

- [ ] **Step 1: Failing tests** `tests/pins.test.mjs`: stare miejsce bez koloru → `'amber'`, `color: 'zielony'` → `'amber'`; `removePlace` usuwa sekcję GPS→pinezka **i** sekcję „Rondo Kaponiera → pinezka” oraz wpis historii, oryginał bez zmian; `unpinFromHome` usuwa tylko GPS→pinezka; `isPinned` przed/po; `nextColor([{ color: 'amber' }, { color: 'red' }]) === 'green'`; `pinLetter('  półwiejska') === 'P'`, `pinLetter('<img>') === '<'`, `pinLetter('') === '•'`; `pinName({ nearestAddrLabel: null, nearestStopName: 'Rondo Kaponiera', count: 2 }) === 'przy: Rondo Kaponiera'`, `pinName({ count: 2 }) === 'Pinezka 3'`; `inkFor('#ffb627') === '#141414'`, `inkFor('#3e7bfa') === '#ffffff'`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Zaimplementuj. **Step 4:** Run `node --test "tests/*.test.mjs"` → PASS.
- [ ] **Step 5: Commit** `git commit -m "Pinezki: kolory i niemutujące operacje na miejscach"`

### Task 11: Szkielet zakładki „Mapa” i kolory w istniejących widokach

**Files:**
- Modify: `app/app.js` (`render`, `refreshLive`, `ROUTES`, `placeSheet`, `viewHome`, `viewSettings`), `app/index.html`, `app/style.css`

**Interfaces:**
- Consumes: `PIN_COLORS`, `inkFor`, `pins.js` (Task 10).
- Produces (`app/app.js`): `render()` – jeśli `out.after(view)` zwróci funkcję, zostaje wywołana przed następnym `render()` (sprzątanie mapy); `out.full === true` dodaje klasę `full` do `#view` (mapa na całą wysokość między nagłówkiem a zakładkami); `onRefresh(fn)` – rejestruje funkcję wołaną w `refreshLive()`, lista czyszczona przy `render()`. Trasa `#/map` oraz `#/map/<placeId>` i `#/map?pt=<lat>,<lon>&l=<etykieta>` → `viewMap(ctx, params)` (Task 12), zakładka `map`.
- Zakładki (kolejność): Trasy, **Mapa** (ikona mapy), W pobliżu, **Szukaj**, Ustawienia.
- `placeSheet`: rząd 8 próbek koloru (`role="radiogroup"`, każda `button[role=radio][aria-label=<nazwa koloru po polsku>]`); nowe miejsce domyślnie `nextColor`; zapis przez `addPlace`/`updatePlace`; „Usuń” przez `removePlace`. Strona główna i Ustawienia: kropka w kolorze miejsca przy sekcji z celem-miejscem i na liście miejsc (klasy `.cdot.c-<klucz>`, kolory z `PIN_COLORS` jako zmienne CSS – bez stylów w atrybutach).

- [ ] **Step 1:** Zaimplementuj (widok `#/map` na razie: pusty kontener `.mapfull` i napis „Mapa”).
- [ ] **Step 2:** Run `node --test "tests/*.test.mjs"` → PASS.
- [ ] **Step 3:** Playwright: 5 zakładek mieści się w 390 px bez łamania etykiet; zmiana koloru miejsca → kropka na stronie głównej i w Ustawieniach; przejście Mapa → Trasy → Mapa nie zostawia błędów. Zrzuty, zero błędów konsoli.
- [ ] **Step 4: Commit** `git commit -m "Zakładka Mapa (szkielet), kolory miejsc w widokach"`

### Task 12: Mapa z pinezkami

**Files:**
- Create: `app/map-view.js`
- Modify: `app/app.js` (podanie `ctx`, `onPick` w „Szukaj”), `app/style.css`, `app/sw.js`

**Interfaces:**
- Consumes: `mountSearch` (Task 9), `pins.js` (Task 10), `onRefresh`/sprzątanie z `render` (Task 11), `nearestAddr` (Task 5).
- Produces: `viewMap(ctx, params) → { html, title: 'Mapa', gps: true, full: true, after(root) → cleanup }`, `params = { placeId?: string, pt?: { lat, lon, label } }`;
  `ctx = { getS(), setS(S2), TT(), GPS, startGps, runQuery, resultsHtml, live, onRefresh, refreshLive, epOptions, parseEp, placeSheet, openSheet, closeSheet, loadLeaflet, ensureAddr, getAddr, mountSearch, searchOpts, toast, uid, POZNAN }` (`setS` przypisuje i zapisuje stan; `searchOpts` – te same `opts` co w Task 9 bez `onPick`).

Zachowanie:
- **Start:** `loadLeaflet()`, `L.map(…)` z kafelkami jak w `placeSheet`; widok: zapamiętany w pamięci (zmienna modułu, nie `localStorage`) → inaczej pozycja GPS (zoom 15) → inaczej `POZNAN` (zoom 13); `params.placeId` → środek na pinezce (zoom 16) i okienko pinezki; nieznane `placeId` → mapa bez okienka + `toast('Tej pinezki już nie ma')`; `params.pt` → środek (zoom 17), tymczasowy znacznik i okienko punktu. Po pokazaniu kontenera `map.invalidateSize()` w `requestAnimationFrame`, `ResizeObserver` na kontenerze. Sprzątanie: `map.remove()`, `resizeObserver.disconnect()`.
- **Pinezki:** `L.marker` z `L.divIcon({ className: 'pin c-<color>', html: <nowy element span z textContent = pinLetter(name)>, iconSize: [30, 30], iconAnchor: [15, 15] })` – **nowy element dla każdego znacznika**; stuknięcie → okienko pinezki. Znaczniki nieprzeciągalne.
- **GPS:** kropka + okrąg dokładności, aktualizowane przez `onRefresh`; przycisk „◎” centruje na pozycji (brak zgody → karta zgody jak w sekcjach).
- **Wbijanie:** `map.on('contextmenu', e => newPin(e.latlng))` (przytrzymanie palca; w Safari symulowane przez Leaflet po 600 ms) oraz przycisk „+” → podpowiedź „Stuknij mapę, żeby wbić pinezkę” → następne `click` → `newPin`; „Anuluj”/Esc kończy tryb.
- **`newPin(latlng)`:** `await ctx.ensureAddr()`; nazwa = `pinName({ nearestAddrLabel: nearestAddr(addr, lat, lon, 40)?.label, nearestStopName: TT.nearStops(lat, lon, 300)[0] → nazwa, count })`; okienko „Nowa pinezka”: pole „Nazwa” (podpowiedziana, maks. 60 znaków), 8 próbek (domyślnie `nextColor`), `☐ Pokaż też na ekranie Trasy` (wyłączone), „Anuluj”/„Zapisz” → `addPlace(…, { withSection })` → okienko pinezki.
- **Pole wyszukiwania na mapie** (u góry, nad mapą): `mountSearch`; przystanek → okienko punktu dla zespołu (cel = `{ type: 'stop', name }`) + link „Tablica odjazdów”; pinezka → okienko pinezki; adres → środek + okienko punktu (`{ type: 'point', … }`).
- **Okienko pinezki/punktu** (`openSheet`): nagłówek z kropką koloru i nazwą; „Skąd” (`epOptions(from, { allowNone: false })`, domyślnie „Moja lokalizacja”, wybór trzymany w pamięci); `live('map-routes', …)` z `runQuery({ from, to, rFrom: S.settings.radius, rTo: S.settings.radius, tram: true, bus: true, hidden: [], sort: 'dep' }, now, S.settings.window)` + `resultsHtml` (wiersz „Pieszo” z części 1); przyciski: dla pinezki „Przypnij na Trasy”/„Odepnij” (`pinToHome`/`unpinFromHome`), „Edytuj” (`placeSheet(id)` – zmiana nazwy, koloru i punktu), „Usuń” (`confirm` z listą sekcji jak dziś → `removePlace`); dla punktu „Wbij pinezkę tutaj” (→ `newPin` z nazwą = etykieta). Otwarcie okienka pinezki → `recordUse({ k: 'place', … })`.
- **„Szukaj” (Task 9):** pinezka → `#/map/<id>`, adres → `#/map?pt=<lat>,<lon>&l=<encodeURIComponent(label)>`.
- `map-view.js` w `SHELL_FILES`, `SHELL` +1.

- [ ] **Step 1:** Zaimplementuj.
- [ ] **Step 2:** Run `node --test "tests/*.test.mjs"` → PASS; `wc -l app/app.js app/map-view.js` → odpowiednio ≤ 1241 i ≤ 800.
- [ ] **Step 3:** Playwright (GPS ustawiony): Mapa → prawy klik (= przytrzymanie) koło Półwiejskiej 42 → nazwa podpowiedziana „Półwiejska 42” → kolor czerwony → Zapisz → czerwona pinezka „P” → okienko z kursami i wierszem „Pieszo”; przeładowanie strony → pinezka jest; „+” i stuknięcie → druga pinezka z kolorem zielonym; „Przypnij na Trasy” → sekcja na stronie głównej z czerwoną kropką, „Odepnij” → znika; „Szukaj” → „pol 42” → mapa na adresie z okienkiem i „Wbij pinezkę tutaj”; pinezka o nazwie `<img src=x onerror=alert(1)>` → tekst, brak okna alertu; „Usuń” → znika z mapy, ze strony głównej i z historii; `#/map/nieistnieje` → komunikat, bez błędu. Odmowa GPS (`context.clearPermissions()`) → mapa i pinezki działają, okienko pokazuje kartę zgody, „Skąd: Rondo Kaponiera” daje kursy. Zrzuty desktop + mobile, zero błędów konsoli.
- [ ] **Step 4: Commit** `git commit -m "Mapa z kolorowymi pinezkami i trasami od Ciebie"`

### Task 13: Domknięcie i wydanie 2

**Files:**
- Modify: `app/prywatnosc.html`, `README.md`, `docs/superpowers/specs/2026-12-19-pinezki-wyszukiwarka-design.md` (stan: wdrożony + zmiana „ulica bez numeru”)

- [ ] **Step 1:** Polityka prywatności: historia wyszukiwania tylko w telefonie (z możliwością wyczyszczenia); lista adresów pobierana z naszej strony (źródło PRG GUGiK), wpisywany tekst nigdzie nie wychodzi; kafelki OSM ładują się przy otwarciu zakładki „Mapa” lub mapy miejsca (poprawka obecnego zdania „tylko gdy wybierasz miejsce na mapie”). README: nowe funkcje i krok CI z adresami.
- [ ] **Step 2:** Skill `verification-loop` (ECC) → raport PASS; subagent `code-reviewer` na diffie `main...feat/pinezki` → poprawki krytycznych i ważnych uwag, ponowne testy.
- [ ] **Step 3:** Playwright – pełna ścieżka z Task 9 i 12 jeszcze raz na końcowym kodzie; zrzuty desktop + mobile do raportu dla Maćka.
- [ ] **Step 4:** Raport dla Maćka (co nowego, zrzuty, znane ograniczenia: tylko miasto Poznań, 856 adresów bez ulicy w PRG, nazwy lokali nieobsługiwane). Po jego „tak”: `git checkout main && git merge --ff-only feat/pinezki && git push`; sprawdź run „Rozkład ZTM i publikacja” (`gh run watch`) – krok adresów zielony, w logu liczba adresów; strona na żywo: „Szukaj” → „pol 42” działa.
- [ ] **Step 5:** Linia w dzienniku `scratchbook/narzedzia/radar/ROADMAP.md` + „W toku”, commit i push scratchbooka.
