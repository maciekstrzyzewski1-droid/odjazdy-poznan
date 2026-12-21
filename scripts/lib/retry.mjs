// Ponawianie pobrań w skryptach budujących dane: chwilowa awaria sieci nie zatrzymuje odświeżenia.

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Komunikat błędu z przyczyną, np. „fetch failed (ECONNRESET)”. */
export const reasonOf = (e) => (e.cause ? `${e.message} (${e.cause.code || e.cause.message})` : e.message);

/** Błąd odpowiedzi HTTP z polem status (dla shouldRetryHttp). */
export const httpError = (status, url) => Object.assign(new Error(`HTTP ${status} dla ${url}`), { status });

/** Czy ponawiać: HTTP 4xx (poza 408 i 429) się nie zmieni; reszta (sieć, limit czasu, 5xx, zła treść) może. */
export const shouldRetryHttp = (e) => !(e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429);

/**
 * Woła fn(), po błędzie czeka delays[i] ms i ponawia.
 * @param {() => Promise<*>} fn
 * @param {{delays: number[], label: string, sleep?: (ms: number) => Promise<void>, log?: {warn: Function},
 *   shouldRetry?: (e: Error) => boolean, deadline?: number, now?: () => number}} opt
 *   deadline – czas wg now(), po którym nie zaczyna się już żadna próba
 * @returns {Promise<*>} wynik fn()
 * @throws {Error} „etykieta: przyczyna” – po ostatniej próbie, przy błędzie nie do ponowienia albo przez deadline
 */
export async function withRetry(fn, {
  delays, label, sleep = defaultSleep, log = console, shouldRetry = () => true, deadline = Infinity, now = Date.now,
}) {
  for (let attempt = 0; ; attempt++) {
    if (now() >= deadline) throw new Error(`${label}: przekroczony łączny limit czasu`);
    try {
      return await fn();
    } catch (e) {
      const wait = delays[attempt];
      if (wait === undefined || !shouldRetry(e) || now() + wait >= deadline) throw new Error(`${label}: ${reasonOf(e)}`);
      log.warn(`  ${label}: ${reasonOf(e)} – ponawiam za ${wait / 1000} s`);
      await sleep(wait);
    }
  }
}
