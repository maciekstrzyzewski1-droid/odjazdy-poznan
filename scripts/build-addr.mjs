#!/usr/bin/env node
// Buduje plik adresów Poznania (PRG GUGiK) dla wyszukiwarki w app/ i dopisuje go do meta.json.
//
// Użycie (zawsze po scripts/build-data.mjs – ten zapisuje meta.json od nowa, bez adresów):
//   node scripts/build-addr.mjs [--out app/data] [--cache .cache/addr] [--max-age-days 7]
//
// Kopia w <cache>/addr.json młodsza niż --max-age-days → bez pobierania. Inaczej pobiera wszystkie strony z WFS GUGiK.
// Błąd pobierania lub kontroli danych → ostatnia dobra kopia w dowolnym wieku; bez kopii ostrzeżenie, kod 0
// i meta.json bez adresów – rozkład publikuje się dalej. PRG_URL_OVERRIDE=<adres> podmienia adres usługi (próba odporności).

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { prgUrl, parsePrgPage } from './lib/prg.mjs';
import { packAddr, validateAddr } from './lib/addr-pack.mjs';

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

async function buildFresh() {
  const t0 = Date.now();
  console.log('Pobieram punkty adresowe Poznania z PRG (WFS GUGiK)…');
  const points = await fetchAllPoints();
  const file = packAddr(points, new Date().toISOString());
  const errors = validateAddr(file);
  if (errors.length) throw new Error(`kontrola danych: ${errors.join('; ')}`);
  const noStreet = points.filter((p) => p.street == null).length;
  const noCoords = points.filter((p) => !Number.isFinite(p.lat) || !Number.isFinite(p.lon)).length;
  console.log(`Pobrano ${points.length} punktów w ${secondsSince(t0)} s; pominięte bez nazwy ulicy: ${noStreet}`
    + (noCoords ? `, bez współrzędnych: ${noCoords}` : ''));
  return file;
}

// ---------- pamięć (cache) ----------
function readCache(cachePath) {
  if (!fs.existsSync(cachePath)) return null;
  try {
    const file = JSON.parse(fs.readFileSync(cachePath, 'utf8'));
    const errors = validateAddr(file);
    if (!errors.length) return file;
    console.warn(`Kopia ${cachePath} odrzucona: ${errors.join('; ')}`);
  } catch (e) {
    console.warn(`Kopia ${cachePath} nieczytelna: ${e.message}`);
  }
  return null;
}

function writeCache(cachePath, file) {
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true });
    fs.writeFileSync(cachePath, JSON.stringify(file));
  } catch (e) {
    console.warn(`Nie zapisano kopii ${cachePath}: ${e.message}`);
  }
}

// plik adresów do publikacji: świeża kopia z pamięci, nowo pobrany albo ostatnia dobra kopia; null = brak adresów
async function obtainAddr(cachePath, maxAgeDays) {
  const cached = readCache(cachePath);
  const ageDays = cached ? (Date.now() - Date.parse(cached.built)) / DAY_MS : Infinity;
  if (ageDays < maxAgeDays) {
    console.log(`Adresy z pamięci (zbudowane ${cached.built}, ${ageDays.toFixed(1)} dni temu)`);
    return cached;
  }
  let fresh;
  try {
    fresh = await buildFresh();
  } catch (e) {
    console.warn(`Nie udało się zbudować adresów: ${e.message}`);
    if (cached) console.log(`::warning::Adresy z ostatniej dobrej kopii (zbudowane ${cached.built}) – PRG niedostępny lub dane odrzucone`);
    return cached;
  }
  writeCache(cachePath, fresh);
  return fresh;
}

// ---------- publikacja ----------
function publish(file, outDir, metaPath) {
  const json = JSON.stringify(file);
  const name = `addr-${crypto.createHash('sha256').update(json).digest('hex').slice(0, 12)}.json`;
  for (const f of fs.readdirSync(outDir)) {
    if (/^addr-[0-9a-f]+\.json$/.test(f) && f !== name) fs.unlinkSync(path.join(outDir, f));
  }
  fs.writeFileSync(path.join(outDir, name), json);
  const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
  const next = { ...meta, files: { ...meta.files, addr: name }, addr: { count: file.count, built: file.built } };
  fs.writeFileSync(metaPath, JSON.stringify(next, null, 2));
  console.log(`\nGotowe: ${file.count} adresów, ${file.streets.length} ulic`);
  console.log(`  ${name}: ${mb(Buffer.byteLength(json))} MB (gzip ${mb(gzipSync(json, { level: 9 }).length)} MB)`);
}

async function main() {
  const opt = parseArgs(process.argv.slice(2));
  const metaPath = path.join(opt.out, 'meta.json');
  if (!fs.existsSync(metaPath)) throw new Error(`brak ${metaPath} – najpierw uruchom scripts/build-data.mjs`);
  const file = await obtainAddr(path.join(opt.cache, 'addr.json'), opt.maxAgeDays);
  if (!file) {
    console.log(NO_ADDR_WARNING);
    return;
  }
  publish(file, opt.out, metaPath);
}

main().catch((e) => { console.error('BŁĄD:', e.message); process.exit(1); });
