import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RETRY_DELAYS_MS as DELAYS, reasonOf, withRetry, httpError, shouldRetryHttp } from '../scripts/lib/retry.mjs';

// próba z udawanym czekaniem, zegarem i logiem: errors to błędy kolejnych prób, potem sukces
function attempt(errors, extra = {}) {
  const waits = [], warnings = [];
  let calls = 0, time = 0;
  const fn = async () => {
    const e = errors[calls++];
    if (e) throw e;
    return 'ok';
  };
  const result = withRetry(fn, {
    delays: DELAYS, label: 'plik.zip', now: () => time, log: { warn: (s) => warnings.push(s) },
    sleep: async (ms) => { waits.push(ms); time += ms; }, ...extra,
  });
  return { result, waits, warnings, calls: () => calls };
}
const failed = () => new TypeError('fetch failed', { cause: { code: 'ECONNRESET' } });

test('withRetry: sukces za pierwszym razem → bez czekania', async () => {
  const run = attempt([]);
  assert.equal(await run.result, 'ok');
  assert.deepEqual(run.waits, []);
  assert.deepEqual(run.warnings, []);
});
test('withRetry: dwa błędy i sukces → czekania 5 s i 15 s, każde z ostrzeżeniem', async () => {
  const run = attempt([failed(), failed()]);
  assert.equal(await run.result, 'ok');
  assert.deepEqual(run.waits, [5_000, 15_000]);
  assert.equal(run.warnings.length, 2);
  assert.match(run.warnings[0], /plik\.zip: fetch failed \(ECONNRESET\) – ponawiam za 5 s/);
});
test('withRetry: same błędy → 4 próby i błąd z etykietą oraz przyczyną', async () => {
  assert.deepEqual(DELAYS, [5_000, 15_000, 45_000]);
  const run = attempt(Array.from({ length: 9 }, failed));
  await assert.rejects(run.result, { message: 'plik.zip: fetch failed (ECONNRESET)' });
  assert.equal(run.calls(), DELAYS.length + 1);
  assert.deepEqual(run.waits, DELAYS);
});
test('withRetry: shouldRetry false → jedna próba', async () => {
  const run = attempt([httpError(404, 'http://x/a')], { shouldRetry: shouldRetryHttp });
  await assert.rejects(run.result, { message: 'plik.zip: HTTP 404 dla http://x/a' });
  assert.equal(run.calls(), 1);
  assert.deepEqual(run.waits, []);
});
test('withRetry: czekanie, które przekroczyłoby limit → brak kolejnej próby i dopisek w komunikacie', async () => {
  const run = attempt([failed(), failed(), failed()], { deadline: 12_000 });
  await assert.rejects(run.result, { message: 'plik.zip: fetch failed (ECONNRESET) (łączny limit czasu)' });
  assert.equal(run.calls(), 2);
  assert.deepEqual(run.waits, [5_000]);
});
test('withRetry: limit czasu nie jest przyczyną końca → bez dopisku', async () => {
  const notRetried = attempt([httpError(404, 'http://x/a')], { shouldRetry: shouldRetryHttp, deadline: 1 });
  await assert.rejects(notRetried.result, { message: 'plik.zip: HTTP 404 dla http://x/a' });
  const usedUp = attempt([failed()], { delays: [], deadline: 1 });
  await assert.rejects(usedUp.result, { message: 'plik.zip: fetch failed (ECONNRESET)' });
});
test('withRetry: limit już minął → ani jednej próby', async () => {
  const run = attempt([], { deadline: 0 });
  await assert.rejects(run.result, { message: 'plik.zip: przekroczony łączny limit czasu' });
  assert.equal(run.calls(), 0);
});
test('reasonOf: z kodem przyczyny, z komunikatem przyczyny i bez przyczyny', () => {
  assert.equal(reasonOf(failed()), 'fetch failed (ECONNRESET)');
  assert.equal(reasonOf(new Error('fetch failed', { cause: new Error('other side closed') })), 'fetch failed (other side closed)');
  assert.equal(reasonOf(new Error('HTTP 500')), 'HTTP 500');
});
test('shouldRetryHttp: 4xx nie, poza 408 i 429; 5xx i błędy sieci tak', () => {
  for (const status of [400, 403, 404]) assert.equal(shouldRetryHttp(httpError(status, 'u')), false, `${status}`);
  for (const status of [408, 429, 500, 503]) assert.equal(shouldRetryHttp(httpError(status, 'u')), true, `${status}`);
  assert.equal(shouldRetryHttp(failed()), true);
});
