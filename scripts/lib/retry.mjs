// Ponawianie pobrań w skryptach budujących dane: chwilowa awaria sieci nie zatrzymuje odświeżenia.
import { safeText } from './safe-text.mjs';

/** Czekania między próbami (ms), wspólne dla obu skryptów; build-data dokłada do nich jedno dłuższe. */
export const RETRY_DELAYS_MS = [5_000, 15_000, 45_000];

const defaultSleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Komunikat błędu z przyczyną, np. „fetch failed (ECONNRESET)”.
 * @param {Error} e błąd; przyczyna (e.cause) z kodem albo z samym komunikatem
 * @returns {string}
 */
export const reasonOf = (e) => (e.cause ? `${e.message} (${e.cause.code || e.cause.message})` : e.message);

/**
 * Błąd odpowiedzi HTTP z polem status (dla shouldRetryHttp).
 * @param {number} status kod odpowiedzi
 * @param {string} url adres zapytania
 * @returns {Error & {status: number}}
 */
export const httpError = (status, url) => Object.assign(new Error(`HTTP ${status} dla ${url}`), { status });

/**
 * Czy ponawiać: HTTP 4xx (poza 408 i 429) się nie zmieni; reszta (sieć, limit czasu, 5xx, zła treść) może.
 * @param {Error & {status?: number}} e błąd próby; status ma tylko błąd z httpError
 * @returns {boolean}
 */
export const shouldRetryHttp = (e) => !(e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429);

/**
 * Woła fn(), po błędzie czeka delays[i] ms i ponawia.
 * @template T
 * @param {() => Promise<T>} fn jedna próba
 * @param {object} opt
 * @param {number[]} opt.delays czekania między próbami (ms); prób jest najwyżej o jedną więcej
 * @param {string} opt.label nazwa pobieranej rzeczy – początek komunikatów
 * @param {(ms: number) => Promise<void>} [opt.sleep] czekanie (testy podstawiają swoje)
 * @param {{warn: (msg: string) => void}} [opt.log] ostrzeżenie przed każdym ponowieniem
 * @param {(e: Error) => boolean} [opt.shouldRetry] czy ten błąd ponawiać; domyślnie każdy
 * @param {number} [opt.deadline] czas wg now(), po którym nie zaczyna się już żadna próba; domyślnie bez limitu
 * @param {() => number} [opt.now] zegar (ms)
 * @returns {Promise<T>} wynik fn()
 * @throws {Error} „etykieta: przyczyna” – po ostatniej próbie albo przy błędzie nie do ponowienia; z dopiskiem
 *   „(łączny limit czasu)”, gdy kolejnej próby nie ma tylko przez deadline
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
      const message = `${label}: ${safeText(reasonOf(e))}`;
      if (wait === undefined || !shouldRetry(e)) throw new Error(message);
      if (now() + wait >= deadline) throw new Error(`${message} (łączny limit czasu)`);
      log.warn(`  ${message} – ponawiam za ${wait / 1000} s`);
      await sleep(wait);
    }
  }
}
