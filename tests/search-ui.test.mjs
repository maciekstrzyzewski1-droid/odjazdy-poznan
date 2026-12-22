// Pole wyszukiwania na podstawionych elementach (EventTarget): późne wczytanie adresów.
import { test, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { mountSearch } from '../app/search-ui.js';

const element = () => Object.assign(new EventTarget(), { value: '', innerHTML: '', hidden: true });
afterEach(() => { delete globalThis.document; });

function setup() {
  const input = element(), list = element();
  let ready = false, loaded = null;
  const wait = new Promise((resolve) => { loaded = () => { ready = true; resolve(); }; });
  mountSearch(input, list, {
    getHistory: () => [], getPlaces: () => [], getAddr: () => null, stopsFor: () => [{ name: 'Rondo Rataje', lat: 52.39, lon: 16.95 }],
    addrState: () => (ready ? 'ready' : 'loading'), ensureAddr: () => wait, onForget: () => {},
    onPick: (s) => { input.value = s.label; list.hidden = true; }, // jak „Dokąd?” na tablicy przystanku
  });
  globalThis.document = { activeElement: input };
  input.dispatchEvent(new Event('focus'));
  input.value = 'rondo';
  input.dispatchEvent(new Event('input'));
  assert.match(list.innerHTML, /Wczytuję adresy…/);
  return { input, list, loadAddr: async () => { loaded(); await wait; await null; } };
}
const enter = () => Object.assign(new Event('keydown'), { key: 'Enter' });

test('adresy wczytane, gdy pole ma fokus → lista się odświeża', async () => {
  const { list, loadAddr } = setup();
  await loadAddr();
  assert.equal(list.hidden, false);
  assert.doesNotMatch(list.innerHTML, /Wczytuję adresy…/);
});
test('adresy wczytane po wyborze → lista zostaje zamknięta, także gdy pole wciąż ma fokus', async () => {
  for (const keepsFocus of [false, true]) {
    const { input, list, loadAddr } = setup();
    input.dispatchEvent(enter());
    if (!keepsFocus) globalThis.document = { activeElement: null };
    await loadAddr();
    assert.deepEqual([input.value, list.hidden], ['Rondo Rataje', true], `fokus: ${keepsFocus}`);
  }
});
