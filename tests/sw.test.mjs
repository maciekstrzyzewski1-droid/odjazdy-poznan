// Service worker uruchomiony w Node z podstawioną pamięcią (caches) i siecią – bez prawdziwych zapytań.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const SRC = fs.readFileSync(new URL('../app/sw.js', import.meta.url), 'utf8');
const ORIGIN = 'https://app.test';
const OLD = '/data/addr-aaaaaaaaaaaa.json', NEW = '/data/addr-bbbbbbbbbbbb.json';

const urlOf = (req) => (typeof req === 'string' ? req : req.url);
function fakeCache(files) {
  const map = new Map(Object.entries(files).map(([path, body]) => [ORIGIN + path, new Response(body)]));
  return {
    paths: () => [...map.keys()].map((u) => new URL(u).pathname),
    keys: async () => [...map.keys()].map((url) => ({ url })),
    match: async (req) => map.get(urlOf(req))?.clone(),
    delete: async (req) => map.delete(urlOf(req)),
    put: async (req, res) => { const body = await res.arrayBuffer(); map.set(urlOf(req), new Response(body)); },
    addAll: async () => {}, // pliki aplikacji – poza tym testem
  };
}
function startSw(files, fetchImpl) {
  const cache = fakeCache(files);
  const on = {};
  let skipped = 0;
  vm.runInNewContext(SRC, {
    self: { addEventListener: (type, fn) => { on[type] = fn; }, location: { origin: ORIGIN, href: ORIGIN + '/sw.js' }, skipWaiting: async () => { skipped++; } },
    caches: { open: async () => cache }, fetch: fetchImpl, URL, Request, Response, Headers,
  });
  const install = async () => { let done = null; on.install({ waitUntil: (p) => { done = p; } }); await done; return skipped; };
  const get = (path) => {
    let answer = null;
    on.fetch({ request: { method: 'GET', url: ORIGIN + path, mode: 'cors' }, respondWith: (p) => { answer = p; } });
    return answer;
  };
  return { cache, get, install };
}
const offline = async () => { throw new TypeError('Failed to fetch'); };
const brokenBody = async () => new Response(new ReadableStream({ start(c) { c.error(new TypeError('przerwane')); } }));

test('adresy: brak sieci, błąd serwera albo przerwane pobieranie → starsza kopia, która zostaje w pamięci', async () => {
  for (const [name, net] of [['offline', offline], ['404', async () => new Response('', { status: 404 })], ['przerwane', brokenBody]]) {
    const { cache, get } = startSw({ [OLD]: 'stare' }, net);
    const res = await get(NEW);
    assert.deepEqual([res.status, await res.text(), res.headers.get('X-SW-Fallback')], [200, 'stare', '1'], name);
    assert.deepEqual(cache.paths(), [OLD], name);
  }
});
test('adresy: nowy plik zastępuje stary dopiero po pobraniu', async () => {
  let old = null;
  const sw = startSw({ [OLD]: 'stare' }, async () => { old = sw.cache.paths(); return new Response('nowe'); });
  assert.equal(await (await sw.get(NEW)).text(), 'nowe');
  assert.deepEqual(old, [OLD]);
  assert.deepEqual(sw.cache.paths(), [NEW]);
});
test('adresy: bez starszej kopii błąd zostaje błędem', async () => {
  await assert.rejects(startSw({}, offline).get(NEW), /Failed to fetch/);
  assert.equal((await startSw({}, async () => new Response('', { status: 404 })).get(NEW)).status, 404);
});
test('rozkład i kursy: nigdy starsza kopia – pliki muszą do siebie pasować', async () => {
  for (const kind of ['tt', 'tripids']) {
    const files = { [`/data/${kind}-aaaaaaaaaaaa.json`]: 'stare', [OLD]: 'adresy' };
    await assert.rejects(startSw(files, offline).get(`/data/${kind}-bbbbbbbbbbbb.json`), /Failed to fetch/, kind);
    assert.equal((await startSw(files, async () => new Response('', { status: 503 })).get(`/data/${kind}-bbbbbbbbbbbb.json`)).status, 503, kind);
  }
});
// pierwsze wejście: strona pobiera rozkład, zanim service worker zacznie działać, więc musi go pobrać sam
const TT = '/data/tt-cccccccccccc.json';
const dataNet = async (req) => {
  const path = new URL(urlOf(req)).pathname;
  if (path === '/data/meta.json') return new Response(JSON.stringify({ files: { timetable: TT.split('/').pop() } }));
  if (path === TT) return new Response('rozkład');
  return new Response('', { status: 404 });
};
test('instalacja: rozkład trafia do pamięci od razu, przy pierwszym wejściu', async () => {
  const sw = startSw({}, dataNet);
  assert.equal(await sw.install(), 1);
  assert.deepEqual(sw.cache.paths().sort(), ['/data/meta.json', TT]);
});
test('instalacja: bez rozkładu (brak sieci, 404) service worker i tak się instaluje', async () => {
  for (const [name, net] of [['offline', offline], ['404', async () => new Response('', { status: 404 })]]) {
    const sw = startSw({}, net);
    assert.equal(await sw.install(), 1, name);
    assert.deepEqual(sw.cache.paths(), [], name);
  }
});
