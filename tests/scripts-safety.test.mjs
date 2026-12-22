// Odporność skryptów budujących na wrogą lub uciętą odpowiedź serwera i na przerwany zapis.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parsePrgPage } from '../scripts/lib/prg.mjs';
import { packAddr, validateAddr } from '../scripts/lib/addr-pack.mjs';
import { run, checkAddr, fetchAllPoints } from '../scripts/build-addr.mjs';

const OPEN = '<wfs:FeatureCollection numberMatched="1">';
const QUIET = { log: () => {}, warn: () => {} };
const P = (street, hn) => ({ street, hn, lat: 52.4, lon: 16.9 });
const assertSafe = (message) => {
  assert.doesNotMatch(message, /[\u0000-\u001f\u007f-\u009f\u2028\u2029]/);
  assert.doesNotMatch(message, /::|##\[/);
};
const messageOf = (fn) => {
  try { fn(); } catch (e) { return e.message; }
  return assert.fail('brak błędu');
};
const fast = (fn, pattern) => {
  const t0 = performance.now();
  assert.throws(fn, pattern);
  assert.ok(performance.now() - t0 < 1000, `trwało ${performance.now() - t0} ms`);
};
const megabyte = (piece) => piece.repeat(Math.ceil(1_048_576 / piece.length));

test('parsePrgPage: 1 MB niedomkniętych <wfs:member> odrzucone w < 1 s', () => {
  fast(() => parsePrgPage(OPEN + megabyte('<wfs:member>')), /niedomknięty/i);
});
test('parsePrgPage: niedomknięte pole, punkt i nagłówek też są błędem, bez kwadratowego czasu', () => {
  const member = (body) => `${OPEN}<wfs:member>${body}</wfs:member></wfs:FeatureCollection>`;
  fast(() => parsePrgPage(member('<adresyUlice:ID_IIP>x')), /niedomknięty/i);
  fast(() => parsePrgPage(member('<gml:Point srsName="x">')), /niedomknięty/i);
  fast(() => parsePrgPage(megabyte('<wfs:FeatureCollection ')), /./);
});
test('parsePrgPage: pojedynczy <wfs:member> ma najwyżej 10 KB', () => {
  assert.throws(() => parsePrgPage(`${OPEN}<wfs:member>${'x'.repeat(10_241)}</wfs:member></wfs:FeatureCollection>`), /10 KB/);
});
test('parsePrgPage: puste, samozamykające się pole → null', () => {
  const xml = `${OPEN}<wfs:member><adresyUlice:NAZWA_ULICY xsi:nil="true"/><adresyUlice:NUMER_PORZADKOWY>5</adresyUlice:NUMER_PORZADKOWY></wfs:member></wfs:FeatureCollection>`;
  const [point] = parsePrgPage(xml).points;
  assert.deepEqual([point.street, point.hn], [null, '5']);
});

test('tekst z serwera w błędzie: bez znaków sterujących, „::” i „##[”, najwyżej 200 znaków', () => {
  const report = `<ows:ExceptionText>&#10;::error::x ##[group]:::y&#13;&#x2028;${'z'.repeat(500)}</ows:ExceptionText>`;
  const message = messageOf(() => parsePrgPage(report));
  assertSafe(message);
  assert.match(message, /error/);
  assert.ok(message.length <= 260, String(message.length));
  const point = '<gml:Point srsName="&#10;::error::x\n##[y"><gml:pos>1 2</gml:pos></gml:Point>';
  const srsError = messageOf(() => parsePrgPage(`${OPEN}<wfs:member>${point}</wfs:member></wfs:FeatureCollection>`));
  assertSafe(srsError.replace(/ zamiast urn:\S+$/, '')); // „EPSG::4326” to nasza stała, nie tekst z serwera
});
test('checkAddr: nazwa ulicy z serwera w komunikacie jest oczyszczona', () => {
  const file = packAddr(Array.from({ length: 50_000 }, (_, i) => P('Półwiejska\n::error::x', String(i + 1))), 'x');
  const errors = checkAddr(file);
  assert.equal(errors.length, 1);
  assertSafe(errors[0]);
});
test('logi budowania: powód błędu jest oczyszczony (ponowienia i błąd końcowy)', async () => {
  const lines = [];
  const log = { ...QUIET, warn: (s) => lines.push(s) };
  let time = 0;
  const sleep = async (ms) => { time += ms; };
  const fetchImpl = async () => { throw new Error('x\n::error::y'); };
  await assert.rejects(fetchAllPoints({ fetchImpl, now: () => time, sleep, log }), (e) => { assertSafe(e.message); return true; });
  assert.equal(lines.length, 3);
  lines.forEach((l) => assertSafe(l.trim()));
});

test('fetchAllPoints: strona większa niż 30 MB jest przerywana w trakcie czytania', async () => {
  let sent = 0, cancelled = 0, calls = 0;
  const chunk = new Uint8Array(1_048_576);
  const fetchImpl = async () => {
    calls++;
    let own = 0;
    return new Response(new ReadableStream({
      pull(controller) { sent++; if (++own > 100) controller.close(); else controller.enqueue(chunk); },
      cancel() { cancelled++; },
    }));
  };
  await assert.rejects(fetchAllPoints({ fetchImpl, sleep: async () => {}, log: QUIET }), /30 MB/);
  assert.equal(cancelled, calls);
  assert.ok(sent < 40 * calls, `pobrano ${sent} MB w ${calls} próbach`);
});

test('validateAddr: nazwa ulicy ≤ 100 znaków, numer ≤ 20, plik ≤ 3 MB', () => {
  const range = { min: 1, max: 1_000_000 };
  const check = (points) => validateAddr(packAddr(points, 'x'), range);
  assert.deepEqual(check([P('a'.repeat(100), '1'.repeat(20))]), []);
  assert.match(check([P('a'.repeat(101), '1')]).join(), /100 znaków/);
  assert.match(check([P('a', '1'.repeat(21))]).join(), /20 znaków/);
  assert.match(check(Array.from({ length: 450_000 }, () => P('a', '1'))).join(), /3 MB/);
});

// ---------- zapis atomowy ----------
const BIG = packAddr([...Array.from({ length: 50_000 }, (_, i) => P('Ulica', String(i + 1))), P('Półwiejska', '42')], '2026-11-01T00:00:00Z');
const POINTS = [...Array.from({ length: 50_000 }, (_, i) => P('Ulica', String(i + 1))), P('Półwiejska', '42')];

function sandbox(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'build-addr-atomic-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const out = path.join(dir, 'data'), cache = path.join(dir, 'cache');
  fs.mkdirSync(out);
  fs.mkdirSync(cache);
  fs.writeFileSync(path.join(out, 'meta.json'), '{"files":{}}');
  fs.writeFileSync(path.join(cache, 'addr.json'), JSON.stringify(BIG));
  return { out, cache, maxAgeDays: 7 };
}

// przerwanie tuż przed podmianą pliku o podanej nazwie
function breakRename(t, name) {
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from, to) => {
    if (path.basename(to) !== name) return rename(from, to);
    assert.equal(path.dirname(from), path.dirname(to));
    assert.ok(from.endsWith('.tmp'));
    throw new Error('przerwane');
  });
}
const deps = { fetchAll: async () => POINTS, log: QUIET, githubOutput: null };

test('build-addr: przerwany zapis kopii zostawia starą kopię i nie zostawia pliku .tmp', async (t) => {
  const opt = sandbox(t);
  breakRename(t, 'addr.json');
  const res = await run(opt, deps);
  assert.equal(res.fresh, false);
  assert.deepEqual(fs.readdirSync(opt.cache), ['addr.json']);
  assert.equal(JSON.parse(fs.readFileSync(path.join(opt.cache, 'addr.json'), 'utf8')).built, BIG.built);
});
test('build-addr: przerwany zapis meta.json zostawia poprzedni i nie zostawia pliku .tmp', async (t) => {
  const opt = sandbox(t);
  breakRename(t, 'meta.json');
  await assert.rejects(run(opt, deps), /przerwane/);
  assert.equal(fs.readFileSync(path.join(opt.out, 'meta.json'), 'utf8'), '{"files":{}}');
  assert.deepEqual(fs.readdirSync(opt.out).filter((f) => f.endsWith('.tmp')), []);
});
