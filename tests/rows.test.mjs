// Szablony z app/rows.js: rozwinięcie kursu na żywo i karta zgody na lokalizację.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timetable, serviceBase } from '../app/engine.js';
import { rowHtml, consentHtml, SECTION_CONSENT, ROUTES_CONSENT, LOCATE_CONSENT } from '../app/rows.js';

const text = (html) => html.replace(/<[^>]+>/g, '').replace(/\s+/g, ' ');

// jeden kurs przez 30 przystanków, co minutę od 8:00
const N = 30;
const tt = new Timetable({
  v: 1, dates: ['20261117'],
  stops: Array.from({ length: N }, (_, i) => [`S${i}`, `Przystanek ${i}`, `PRZY${i}`, 52.4 + i / 1000, 16.9, 'A']),
  routes: [['R1', '148', 3, '', '', 'MPK', {}]], headsigns: ['Pętla'], services: [[0]],
  patterns: { s: [Array.from({ length: N }, (_, i) => i)], d: [Array.from({ length: N }, (_, i) => i * 60)], a: [null], f: [null], sq: [null], start: [0, 1] },
  trips: { r: [0], h: [0], s: [0], t: [28800], n: [''], w: [0], q: [0] },
}, {});
test('rozwinięcie kursu: odmiana „N przystanków przed Tobą”', () => {
  const pos = 25, D = '20261117', dep = serviceBase(D) + (28800 + pos * 60) * 1000;
  const row = { k: 0, D, p: 0, pos, stop: pos, dep, pDep: dep, live: true, delay: 0, walk: 0 };
  const detail = (away) => text(rowHtml(row, dep - 60000, { tt, rt: { byTrip: new Map([[0, { seq: pos - away }]]) }, open: true }));
  for (const [away, word] of [[1, 'przystanek'], [2, 'przystanki'], [4, 'przystanki'], [5, 'przystanków'], [12, 'przystanków'], [22, 'przystanki'], [25, 'przystanków']]) {
    assert.match(detail(away), new RegExp(` · ${away} ${word} przed Tobą`), String(away));
  }
});

// Teksty zgody są częścią obietnicy prywatności: muszą mówić to samo co app/prywatnosc.html.
const FIND_STOPS = 'żeby znaleźć przystanki w pobliżu i policzyć czas dojścia.';
const OSM_SEES = 'Dokładna pozycja zostaje w telefonie. Serwer OpenStreetMap widzi Twój adres IP i to, jaki fragment mapy się wczytuje.';
test('karta zgody: przycisk mówi, której zgody dotyczy – sekcje i mapa mają osobne', () => {
  assert.match(consentHtml(SECTION_CONSENT), /data-act="gps-allow" data-ok="gpsOk"/);
  for (const c of [LOCATE_CONSENT, ROUTES_CONSENT]) assert.match(consentHtml(c), /data-act="gps-allow" data-ok="mapGpsOk"/);
});
test('karta zgody: sekcja – lokalizacja nie wychodzi z telefonu', () => {
  const t = text(consentHtml(SECTION_CONSENT));
  assert.ok(t.startsWith(`Ta sekcja używa Twojej lokalizacji, ${FIND_STOPS} Lokalizacja zostaje w telefonie – aplikacja nigdzie jej nie wysyła ani nie zapisuje. `), t);
  assert.match(t, /Wolisz bez lokalizacji\? Edytuj sekcję i wybierz zapisane miejsce albo przystanek\.$/);
});
test('karta zgody: na mapie mówi, co widzi serwer OpenStreetMap', () => {
  assert.ok(consentHtml(LOCATE_CONSENT).includes(`<b>Mapa używa Twojej lokalizacji</b>, żeby pokazać, gdzie jesteś. ${OSM_SEES}</p>`));
  assert.ok(consentHtml(ROUTES_CONSENT).includes(`<b>Mapa używa Twojej lokalizacji</b>, ${FIND_STOPS} ${OSM_SEES}</p>`));
  for (const c of [LOCATE_CONSENT, ROUTES_CONSENT]) {
    assert.doesNotMatch(consentHtml(c), /nie wysyła/);
    assert.match(consentHtml(c), /data-act="gps-allow"/);
  }
});
