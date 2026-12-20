import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Timetable } from '../app/engine.js';
import { frecency, recordUse, forget, suggest, topHistory, HIST_MAX_USES, HIST_MAX_ITEMS } from '../app/search.js';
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
  const places = [{ id: 'p1', name: 'Dom babci', lat: 1, lon: 2 }];
  const h = recordUse([], { k: 'place', id: 'p1', label: 'Stara nazwa', lat: 9, lon: 9 }, now);
  const s = suggest('dom', { ...none, places, history: h });
  assert.equal(s.length, 1);
  assert.deepEqual(s[0], { k: 'place', id: 'p1', label: 'Dom babci', sub: 'pinezka', lat: 1, lon: 2, hist: true });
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
