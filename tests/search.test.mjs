import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timetable } from '../app/engine.js';
import { frecency, recordUse, forget, suggest, topHistory, trimHistory, HIST_MAX_USES, HIST_MAX_ITEMS } from '../app/search.js';
import { decodeAddr } from '../app/addr.js';
import { packAddr } from '../scripts/lib/addr-pack.mjs';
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
  assert.ok(h.some((x) => x.id === pw.id));
  assert.equal(forget(h, 'addr', pw.id).some((x) => x.id === pw.id), false);
});
test('bez adresów i z usuniętą pinezką: reszta działa', () => {
  const h = recordUse([], { k: 'place', id: 'gone', label: 'Praca' }, now);
  const groups = [{ name: 'Rondo Kaponiera', key: 'rondo kaponiera', lat: 52.4, lon: 16.9 }];
  const stopsFor = (q, n) => Timetable.prototype.searchGroups.call({ groups }, q, n);
  assert.deepEqual(suggest('praca', { ...none, history: h }), []);
  assert.equal(suggest('aponiera', { ...none, history: [], stopsFor })[0].label, 'Rondo Kaponiera');
});
test('pinezka z historii bierze aktualną nazwę i położenie; duplikaty ukryte; puste q = top historii', () => {
  const places = [{ id: 'p1', name: 'Dom babci', lat: 1, lon: 2, color: 'teal' }];
  const h = recordUse([], { k: 'place', id: 'p1', label: 'Stara nazwa', lat: 9, lon: 9 }, now);
  const s = suggest('dom', { ...none, places, history: h });
  assert.equal(s.length, 1);
  assert.deepEqual(s[0], { k: 'place', id: 'p1', label: 'Dom babci', sub: 'pinezka', lat: 1, lon: 2, color: 'teal', hist: true });
  // kolor pinezki idzie z podpowiedzią także poza historią (kropka na liście)
  assert.deepEqual(suggest('dom', { ...none, places, history: [] })[0], { k: 'place', id: 'p1', label: 'Dom babci', sub: 'pinezka', lat: 1, lon: 2, color: 'teal', hist: false });
  assert.equal(suggest('stara', { ...none, places, history: h }).length, 0);
  assert.equal(suggest('', { ...none, places, history: h })[0].label, 'Dom babci');
  assert.equal(topHistory(h, now, 5).length, 1);
});
test('przystanek z historii nie dubluje się w przystankach; limit', () => {
  const groups = Array.from({ length: 20 }, (_, i) => ({ name: `Rondo ${i}`, key: `rondo ${i}`, lat: 1, lon: 2 }));
  const stopsFor = (q, n) => Timetable.prototype.searchGroups.call({ groups }, q, n);
  const h = recordUse([], { k: 'stop', id: 'Rondo 1', label: 'Rondo 1', lat: 1, lon: 2 }, now);
  const s = suggest('rondo', { ...none, history: h, stopsFor, limit: 6 });
  assert.equal(s.length, 6);
  assert.equal(s.filter((x) => x.id === 'Rondo 1').length, 1);
  assert.equal(s[0].hist, true);
});
test('czas z przyszłości liczy się jak „teraz” (1, nie więcej)', () => {
  assert.equal(frecency({ t: [now + DAY] }, now), 1);
  assert.equal(frecency({ t: [now + 3 * DAY, now] }, now), 2);
});
test('trimHistory zostawia 30 najnowszych użyć także przy kolejności od najstarszego', () => {
  const t = Array.from({ length: 40 }, (_, i) => now + i * 1000); // od najstarszego
  const input = [{ k: 'stop', id: 'A', label: 'A', t }];
  const [a] = trimHistory(input, now);
  assert.equal(a.t.length, HIST_MAX_USES);
  assert.deepEqual(a.t, t.slice(10).reverse());
  assert.equal(input[0].t[0], now); // wejście bez zmian
});
test('recordUse z cofniętym zegarem: czasy od najnowszego, zostaje 30 najnowszych', () => {
  let h = recordUse([], pw, now);
  h = recordUse(h, pw, now - DAY);
  assert.deepEqual(h[0].t, [now, now - DAY]);
  for (let i = 1; i <= 30; i++) h = recordUse(h, pw, now + i);
  h = recordUse(h, pw, now - 2 * DAY);
  assert.equal(h[0].t.length, HIST_MAX_USES);
  assert.equal(h[0].t[0], now + 30);
  assert.equal(h[0].t.includes(now - 2 * DAY), false);
});
test('recordUse bez współrzędnych zachowuje zapisane wcześniej', () => {
  let h = recordUse([], { k: 'stop', id: 'Rondo Kaponiera', label: 'Rondo Kaponiera', lat: 52.4, lon: 16.9 }, now);
  h = recordUse(h, { k: 'stop', id: 'Rondo Kaponiera', label: 'Rondo Kaponiera' }, now + 1);
  assert.equal(h[0].lat, 52.4);
  assert.equal(h[0].lon, 16.9);
  assert.deepEqual(h[0].t, [now + 1, now]);
});
test('właśnie zapisana pozycja nie wypada przy przycinaniu do 200', () => {
  const full = Array.from({ length: HIST_MAX_ITEMS }, (_, i) => ({ k: 'stop', id: `S${i}`, label: `S${i}`, t: [now, now] }));
  const h = recordUse(full, pw, now);
  assert.equal(h.length, HIST_MAX_ITEMS);
  assert.equal(h[0].id, pw.id);
  assert.equal(full.length, HIST_MAX_ITEMS); // wejście bez zmian
});

const P = (street, hn, lat, lon) => ({ street, hn, lat, lon });
const addr = decodeAddr(packAddr([P('Półwiejska', '2', 52.4031, 16.9301), P('Półwiejska', '42', 52.4002, 16.9268),
  P('Półwiejska', '44', 52.4000, 16.9266), P('Polna', '5', 52.418, 16.893)], '2026-12-19T00:00:00Z'));
test('adresy z indeksu: ulica czeka na numer, adres ma id „ulica|numer”, historia ukrywa ten sam adres niżej', () => {
  const street = suggest('polw', { ...none, history: [], addr });
  assert.deepEqual(street.map((s) => [s.k, s.id, s.sub]), [['street', 'Półwiejska', 'ulica – wpisz numer']]);
  const rows = suggest('polwiejska 4', { ...none, history: [], addr });
  assert.deepEqual(rows.map((s) => [s.k, s.id, s.label, s.sub, s.hist]),
    [['addr', 'Półwiejska|42', 'Półwiejska 42', 'adres', false], ['addr', 'Półwiejska|44', 'Półwiejska 44', 'adres', false]]);
  const h = recordUse([], pw, now);
  const withHist = suggest('polwiejska 4', { ...none, history: h, addr });
  assert.deepEqual(withHist.map((s) => [s.id, s.hist]), [['Półwiejska|42', true], ['Półwiejska|44', false]]);
});
test('kolejność: historia → pinezki → przystanki → adresy', () => {
  const places = [{ id: 'p1', name: 'Pole golfowe', lat: 52.41, lon: 16.95 }];
  const groups = [{ name: 'Polanka', key: 'polanka', lat: 52.4, lon: 16.96 }];
  const stopsFor = (q, n) => Timetable.prototype.searchGroups.call({ groups }, q, n);
  const history = recordUse([], pn, now);
  const s = suggest('pol', { ...none, history, places, stopsFor, addr });
  assert.deepEqual(s.map((x) => [x.k, x.id, x.hist]), [
    ['addr', 'Polna|5', true], ['place', 'p1', false], ['stop', 'Polanka', false],
    ['street', 'Polna', false], ['street', 'Półwiejska', false]]);
});
test('historia: „ul.”/„os.” na początku i „Poznań” na końcu pomijane, gdy z nimi nic nie pasuje', () => {
  const history = recordUse(recordUse([], pw, now), { k: 'stop', id: 'Os. Lecha', label: 'Os. Lecha' }, now);
  const ids = (q) => suggest(q, { ...none, history }).map((s) => s.id);
  assert.deepEqual(ids('ul. półwiejska 42'), [pw.id]);
  assert.deepEqual(ids('półwiejska 42, poznań'), [pw.id]);
  assert.deepEqual(ids('os. lecha'), ['Os. Lecha']);
  assert.deepEqual(ids('ul. nieznana'), []);
  assert.deepEqual(ids('os'), ['Os. Lecha']); // samo „os” to początek słowa, a nie „wszystko”
});
