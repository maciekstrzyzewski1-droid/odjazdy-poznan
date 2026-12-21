// Pobieranie w scripts/build-data.mjs: co jest ponawiane, a co nie (sieć i czekanie podstawione).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { getFeedBuffer, listRemoteFeeds, obtainFeeds } from '../scripts/build-data.mjs';

const NAME = '20261220_20261231.zip';
const WAITS = [5_000, 15_000, 45_000, 120_000];
const ZIP = Buffer.concat([Buffer.from([0x50, 0x4b, 0x03, 0x04]), Buffer.alloc(2_000)]);
const ERROR_PAGE = '<html><body>Przerwa techniczna</body></html>'; // strona błędu z kodem 200
const LIST_PAGE = `<table><tr><td><a href="?file=${NAME}">${NAME}</a></td><td>6,1 MB</td><td>19.12.2026, 10:15:00</td></tr></table>`;
const ok = (body, headers) => () => new Response(body, { headers });
const status = (code) => () => new Response('', { status: code });

// responses: odpowiedzi na kolejne zapytania; ostatnia powtarza się bez końca
function net(...responses) {
  const urls = [], waits = [], warnings = [];
  const deps = {
    fetchImpl: async (url) => { urls.push(url); return responses[Math.min(urls.length, responses.length) - 1](); },
    sleep: async (ms) => { waits.push(ms); },
    log: { log: () => {}, warn: (s) => warnings.push(s) },
  };
  return { deps, urls, waits, warnings };
}
function cacheDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-data-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('getFeedBuffer: strona błędu z kodem 200 zamiast ZIP jest ponawiana, do pamięci trafia dopiero ZIP', async (t) => {
  const dir = cacheDir(t);
  const n = net(ok(ERROR_PAGE), ok(ERROR_PAGE), ok(ZIP));
  assert.deepEqual(await getFeedBuffer(NAME, dir, n.deps), ZIP);
  assert.deepEqual(n.waits, [5_000, 15_000]);
  assert.match(n.warnings[0], /odpowiedź nie jest plikiem ZIP – ponawiam za 5 s/);
  assert.deepEqual(fs.readFileSync(path.join(dir, NAME)), ZIP);
  assert.deepEqual(await getFeedBuffer(NAME, dir, n.deps), ZIP); // drugi raz z pamięci
  assert.equal(n.urls.length, 3);
});
test('getFeedBuffer: HTTP 404 → jedno zapytanie, bez czekania i bez pliku w pamięci', async (t) => {
  const dir = cacheDir(t);
  const n = net(status(404));
  await assert.rejects(getFeedBuffer(NAME, dir, n.deps), /20261220_20261231\.zip: HTTP 404/);
  assert.deepEqual([n.urls.length, n.waits, fs.readdirSync(dir)], [1, [], []]);
});
test('getFeedBuffer: HTTP 503 bez końca → pięć prób, ostatnie czekanie 120 s', async (t) => {
  const n = net(status(503));
  await assert.rejects(getFeedBuffer(NAME, cacheDir(t), n.deps), /HTTP 503/);
  assert.deepEqual([n.urls.length, n.waits], [5, WAITS]);
});
test('listRemoteFeeds: strona bez nazw plików jest ponawiana', async () => {
  const n = net(ok(ERROR_PAGE), ok(LIST_PAGE));
  assert.deepEqual(await listRemoteFeeds(n.deps), [{ name: NAME, start: '20261220', end: '20261231', published: '20261219101500' }]);
  assert.deepEqual(n.waits, [5_000]);
});
test('listRemoteFeeds: nazwy bez rozpoznanej tabeli → nazwy z linków z ostrzeżeniem, bez ponawiania', async () => {
  const n = net(ok(`<a href="?file=${NAME}">pobierz</a>`));
  assert.deepEqual(await listRemoteFeeds(n.deps), [{ name: NAME, start: '20261220', end: '20261231', published: '20261220000000' }]);
  assert.deepEqual(n.waits, []);
  assert.match(n.warnings[0], /nie rozpoznano tabeli/);
});
test('obtainFeeds: lista bez nazw plików po wszystkich ponowieniach → najnowszy plik', async () => {
  const bad = Array.from({ length: WAITS.length + 1 }, () => ok(ERROR_PAGE));
  const n = net(...bad, ok(ZIP, { 'content-disposition': `attachment; filename="${NAME}"` }));
  const feeds = await obtainFeeds(n.deps);
  assert.deepEqual(n.waits, WAITS);
  assert.equal(n.urls.length, WAITS.length + 2);
  assert.deepEqual(feeds.map(({ buf, ...f }) => ({ ...f, zip: buf.equals(ZIP) })),
    [{ name: NAME, start: '20261220', end: '20261231', published: '99999999999999', zip: true }]);
});
