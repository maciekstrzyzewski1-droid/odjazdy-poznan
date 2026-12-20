#!/usr/bin/env node
// Buduje plik adresów Poznania (PRG GUGiK) dla wyszukiwarki w app/ i dopisuje go do meta.json.
//
// Użycie (zawsze po scripts/build-data.mjs – ten zapisuje meta.json od nowa, bez adresów):
//   node scripts/build-addr.mjs [--out app/data] [--cache .cache/addr] [--max-age-days 7]
//
// Kopia w <cache>/addr.json młodsza niż --max-age-days → bez pobierania. Inaczej pobiera wszystkie strony z WFS GUGiK.
// Błąd pobierania lub kontroli danych → ostatnia dobra kopia w dowolnym wieku; bez kopii ostrzeżenie, kod 0
// i meta.json bez adresów – rozkład publikuje się dalej. PRG_URL_OVERRIDE=<adres> podmienia adres usługi (próba odporności).
// W GitHub Actions dopisuje do $GITHUB_OUTPUT fresh=true (nowa kopia pobrana, sprawdzona i zapisana – do zapisania
// w pamięci Actions) albo fresh=false.

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { prgUrl, parsePrgPage } from './lib/prg.mjs';
import { packAddr, validateAddr, countSkipped } from './lib/addr-pack.mjs';
import { decodeAddr, searchAddr } from '../app/addr.js';

const PAGE_SIZE = 5000;
const TIMEOUT_MS = 120_000;
const RETRY_DELAYS_MS = [5_000, 15_000, 45_000];
const DAY_MS = 86_400_000;
const NO_ADDR_WARNING = '::warning::Adresy niedostępne – publikacja bez adresów';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const mb = (bytes) => (bytes / 1048576).toFixed(2);
const secondsSince = (t0) => ((Date.now() - t0) / 1000).toFixed(0);
const reasonOf = (e) => (e.cause ? `${e.message} (${e.cause.code || e.cause.message})` : e.message);

function parseArgs(args) {
  const opt = { out: 'app/data', cache: '.cache/addr', maxAgeDays: 7 };
  const names = { '--out': 'out', '--cache': 'cache', '--max-age-days': 'maxAgeDays' };
  for (let i = 0; i < args.length; i += 2) {
    const key = Object.hasOwn(names, args[i]) ? names[args[i]] : null;
    if (!key || args[i + 1] === undefined) { console.error(`Nieznany argument lub brak wartości: ${args[i]}`); process.exit(2); }
    opt[key] = key === 'maxAgeDays' ? Number(args[i + 1]) : args[i + 1];
  }
  if (!(opt.maxAgeDays >= 0)) { console.error('--max-age-days musi być liczbą ≥ 0'); process.exit(2); }
  return opt;
}

// ---------- pobieranie ----------
// jedna strona: limit czasu na całe zapytanie, ponowienia po 5 s / 15 s / 45 s (też po odpowiedzi z wyjątkiem WFS)
async function fetchPage(startIndex) {
  const url = prgUrl(startIndex, PAGE_SIZE);
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return parsePrgPage(await res.text());
    } catch (e) {
      if (attempt >= RETRY_DELAYS_MS.length) throw new Error(`strona od ${startIndex}: ${reasonOf(e)}`);
      const wait = RETRY_DELAYS_MS[attempt];
      console.warn(`  strona od ${startIndex}: ${reasonOf(e)} – ponawiam za ${wait / 1000} s`);
      await sleep(wait);
    }
  }
}

// wszystkie strony po kolei; liczba różnych punktów musi się zgadzać z numberMatched
async function fetchAllPoints() {
  const byUuid = new Map();
  let matched = null, pageCount = 1; // liczbę stron znamy dopiero z pierwszej strony
  for (let i = 0; i < pageCount; i++) {
    const t0 = Date.now();
    const page = await fetchPage(i * PAGE_SIZE);
    if (i === 0) {
      if (page.matched == null) throw new Error('serwer nie podał liczby punktów (numberMatched)');
      matched = page.matched;
      pageCount = Math.ceil(matched / PAGE_SIZE);
    }
    for (const p of page.points) byUuid.set(p.uuid, p);
    console.log(`  strona ${i + 1}/${pageCount}: ${page.points.length} punktów (${secondsSince(t0)} s)`);
  }
  if (byUuid.size !== matched) throw new Error(`pobrano ${byUuid.size} różnych punktów, a serwer podaje ${matched}`);
  return [...byUuid.values()];
}

/**
 * Kontrola pliku przed publikacją – dokładnie to, co sprawdza tests/data.test.mjs (krok „Testy” w CI):
 * validateAddr bez błędów i „polwiejska” daje najpierw ulicę Półwiejską. Plik, który ją przejdzie, nie zatrzyma publikacji.
 * @param {object} file AddrFile
 * @returns {string[]} błędy (pusta = plik przyjęty)
 */
export function checkAddr(file) {
  const errors = validateAddr(file);
  if (errors.length) return errors;
  const first = searchAddr(decodeAddr(file), ['polwiejska'])[0];
  return first?.name === 'Półwiejska' ? [] : [`„polwiejska” nie znajduje ulicy Półwiejska (pierwszy wynik: ${first?.name ?? 'brak'})`];
}

async function buildFresh(fetchAll, now, log) {
  const t0 = Date.now();
  log.log('Pobieram punkty adresowe Poznania z PRG (WFS GUGiK)…');
  const points = await fetchAll();
  const file = packAddr(points, new Date(now()).toISOString());
  const errors = checkAddr(file);
  if (errors.length) throw new Error(`kontrola danych: ${errors.join('; ')}`);
  const { noStreet, noNumber, noCoords } = countSkipped(points);
  log.log(`Pobrano ${points.length} punktów w ${secondsSince(t0)} s; pominięte bez nazwy ulicy: ${noStreet}, bez numeru: ${noNumber}`
    + (noCoords ? `, bez współrzędnych: ${noCoords}` : ''));
  return file;
}

// ---------- pamięć (cache) ----------
function readCache(cachePath, log) {
  if (!fs.existsSync(cachePath)) return null;
  try {
    const file = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const errors = checkAddr(file);
    if (!errors.length) return file;
    log.warn(`Kopia ${cachePath} odrzucona: ${errors.join('; ')}`);
  } catch (e) {
    log.warn(`Kopia ${cachePath} nieczytelna: ${e.message}`);
  }
  return null;
}

// true, gdy kopia zapisana
function writeCache(cachePath, file, log) {
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(file));
    return true;
  } catch (e) {
    log.warn(`Nie zapisano kopii ${cachePath}: ${e.message}`);
    return false;
  }
}

/**
 * Plik adresów do publikacji: świeża kopia z pamięci, nowo pobrany albo ostatnia dobra kopia.
 * @param {{cachePath: string, maxAgeDays: number}} opt
 * @param {{fetchAll?: () => Promise<object[]>, now?: () => number, log?: {log: Function, warn: Function}}} [deps]
 *   pobieranie wszystkich punktów, zegar i log (testy podmieniają sieć, czas i wyjście)
 * @returns {Promise<{file: ?object, fresh: boolean}>} file null = brak adresów; fresh – nowo pobrany i zapisany w pamięci
 */
export async function obtainAddr({ cachePath, maxAgeDays }, { fetchAll = fetchAllPoints, now = Date.now, log = console } = {}) {
  const cached = readCache(cachePath, log);
  const ageDays = cached ? (now() - Date.parse(cached.built)) / DAY_MS : Infinity;
  if (ageDays < maxAgeDays) {
    log.log(`Adresy z pamięci (zbudowane ${cached.built}, ${ageDays.toFixed(1)} dni temu)`);
    return { file: cached, fresh: false };
  }
  let built;
  try {
    built = await buildFresh(fetchAll, now, log);
  } catch (e) {
    log.warn(`Nie udało się zbudować adresów: ${e.message}`);
    if (cached) log.log(`::warning::Adresy z ostatniej dobrej kopii (zbudowane ${cached.built}) – PRG niedostępny lub dane odrzucone`);
    return { file: cached, fresh: false };
  }
  return { file: built, fresh: writeCache(cachePath, built, log) };
}

// ---------- publikacja ----------
function publish(file, outDir, metaPath, log) {
  const json = JSON.stringify(file);
  const name = `addr-${crypto.createHash('sha256').update(json).digest('hex').slice(0, 12)}.json`;
  for (const f of fs.readdirSync(outDir)) {
    if (/^addr-[0-9a-f]+\.json$/.test(f) && f !== name) fs.unlinkSync(path.join(outDir, f));
  }
  fs.writeFileSync(path.join(outDir, name), json);
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const next = { ...meta, files: { ...meta.files, addr: name }, addr: { count: file.count, built: file.built } };
  fs.writeFileSync(metaPath, JSON.stringify(next, null, 2));
  log.log(`\nGotowe: ${file.count} adresów, ${file.streets.length} ulic`);
  log.log(`  ${name}: ${mb(Buffer.byteLength(json))} MB (gzip ${mb(gzipSync(json, { level: 9 }).length)} MB)`);
  return name;
}

/**
 * Cały przebieg bez wychodzenia z procesu: plik adresów → <out>/addr-<hash>.json + meta.json; fresh=… do $GITHUB_OUTPUT.
 * Kończy się bez wyjątku także wtedy, gdy adresów nie ma (meta.json zostaje bez zmian) – CLI wychodzi wtedy z kodem 0.
 * @param {{out: string, cache: string, maxAgeDays: number}} opt
 * @param {{fetchAll?: Function, now?: () => number, log?: {log: Function, warn: Function}, githubOutput?: string}} [deps]
 *   jak w obtainAddr, plus plik wyjść kroku Actions (domyślnie $GITHUB_OUTPUT; brak = nic nie zapisuje)
 * @returns {Promise<{published: ?string, fresh: boolean}>} nazwa opublikowanego pliku albo null
 */
export async function run(opt, deps = {}) {
  const { log = console, githubOutput = process.env.GITHUB_OUTPUT } = deps;
  const metaPath = path.join(opt.out, 'meta.json');
  if (!fs.existsSync(metaPath)) throw new Error(`brak ${metaPath} – najpierw uruchom scripts/build-data.mjs`);
  const { file, fresh } = await obtainAddr({ cachePath: path.join(opt.cache, 'addr.json'), maxAgeDays: opt.maxAgeDays }, deps);
  if (githubOutput) fs.appendFileSync(githubOutput, `fresh=${fresh}\n`);
  if (!file) {
    log.log(NO_ADDR_WARNING);
    return { published: null, fresh };
  }
  return { published: publish(file, opt.out, metaPath, log), fresh };
}

// uruchomione jako skrypt (a nie zaimportowane przez testy)
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  run(parseArgs(process.argv.slice(2))).catch((e) => { console.error('BŁĄD:', e.message); process.exit(1); });
}
