import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { viewMap } from '../app/map-view.js';

const APP = new URL('../app/', import.meta.url);

test('viewMap: pełny ekran, GPS zostaje włączony, sprzątanie przez after', () => {
  const out = viewMap({}, {});
  assert.deepEqual([out.title, out.gps, out.full, typeof out.after], ['Mapa', true, true, 'function']);
  assert.match(out.html, /<input type="search" id="map-q"/);
});

// Moduł spoza SHELL_FILES = aplikacja nie uruchomi się bez internetu.
test('sw.js: każdy plik .js i .css z app/ jest w SHELL_FILES', () => {
  const sw = fs.readFileSync(new URL('sw.js', APP), 'utf8');
  const list = [.../SHELL_FILES = \[([^\]]*)\]/.exec(sw)[1].matchAll(/'([^']+)'/g)].map((m) => m[1]);
  const files = fs.readdirSync(APP).filter((f) => /\.(js|css)$/.test(f) && f !== 'sw.js');
  assert.deepEqual(files.filter((f) => !list.includes(f)), []);
  assert.deepEqual(list.filter((f) => f !== './' && !fs.existsSync(new URL(f, APP))), []);
});
