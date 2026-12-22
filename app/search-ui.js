// Odjazdy Poznań – pole wyszukiwania (DOM): żetony „Ostatnio” i lista podpowiedzi.
// Dopasowanie i kolejność liczy search.js; dane (historia, pinezki, przystanki, adresy) przychodzą przez opts.
import { esc } from './util.js';
import { suggest } from './search.js';

const KIND_ICON = { stop: '🚏', addr: '⌂', street: '≡' };
const HIST_ICON = '🕘';
const ADDR_STATUS = { loading: 'Wczytuję adresy…', none: 'Adresy chwilowo niedostępne', error: 'Adresy chwilowo niedostępne' };

const kindIcon = (s) => (s.k === 'place'
  ? `<span class="sg-dot c-${esc(s.color)}" aria-hidden="true"></span>`
  : `<span aria-hidden="true">${KIND_ICON[s.k]}</span>`);
// w wierszach historia ma zegar, ale pinezka zawsze swoją kropkę w kolorze (✕ obok i tak mówi, że to historia)
const rowIcon = (s) => (s.hist && s.k !== 'place' ? `<span aria-hidden="true">${HIST_ICON}</span>` : kindIcon(s));
const forgetBtn = (i) => `<button type="button" class="sg-x" data-x="${i}" aria-label="Usuń z historii">✕</button>`;

// puste pole: do 5 pozycji z historii jako żetony
function chipsHtml(items) {
  if (!items.length) return '';
  const chips = items.map((s, i) => `<span class="chip sg-chip"><button type="button" class="sg-pick" data-i="${i}">${kindIcon(s)}<span class="sg-l">${esc(s.label)}</span></button>${forgetBtn(i)}</span>`);
  return `<div class="sg-h">Ostatnio</div><div class="sg-chips">${chips.join('')}</div>`;
}

// wpisany tekst: wiersze podpowiedzi + na końcu stan adresów, gdy jeszcze ich nie ma
function rowsHtml(items, status) {
  const rows = items.map((s, i) => `<li class="sg-row"><button type="button" class="sg-pick" data-i="${i}">
    <span class="sg-ic">${rowIcon(s)}</span>
    <span class="grow"><span class="name">${esc(s.label)}</span><span class="sub">${esc(s.sub)}</span></span></button>${s.hist ? forgetBtn(i) : ''}</li>`);
  if (status) rows.push(`<li class="hint sg-status">${esc(status)}</li>`);
  if (!rows.length) rows.push('<li class="hint">Nic nie znaleziono</li>');
  return `<ul class="list sg-rows">${rows.join('')}</ul>`;
}

/**
 * Podłącza pole wyszukiwania do listy podpowiedzi. Adresy wczytują się przy pierwszym wejściu w pole (focus).
 * Wybór ulicy wpisuje jej nazwę i czeka na numer; każdy inny wybór idzie do opts.onPick (tam zapis w historii).
 * @param {HTMLInputElement} input
 * @param {HTMLElement} list kontener na żetony / wiersze (ukrywany, gdy pusty)
 * @param {{getHistory: () => object[], getPlaces: () => object[], stopsFor: (q: string, n: number) => object[],
 *   getAddr: () => ?object, addrState: () => 'none'|'loading'|'ready'|'error', ensureAddr: () => Promise<void>,
 *   onPick: (s: object) => void, onForget: (k: string, id: string) => void}} opts
 * @returns {{refresh: () => void, destroy: () => void}}
 */
export function mountSearch(input, list, opts) {
  const ac = new AbortController();
  const on = (el, type, fn) => el.addEventListener(type, fn, { signal: ac.signal });
  let items = [];

  function refresh() {
    if (ac.signal.aborted) return;
    const q = input.value;
    items = suggest(q, {
      history: opts.getHistory(), places: opts.getPlaces(), stopsFor: opts.stopsFor, addr: opts.getAddr(), nowMs: Date.now(),
    });
    const state = opts.addrState();
    const html = q.trim() ? rowsHtml(items, state === 'ready' ? '' : ADDR_STATUS[state]) : chipsHtml(items);
    list.innerHTML = html;
    list.hidden = !html;
  }
  function pick(s) {
    if (!s) return;
    if (s.k === 'street') { input.value = `${s.label} `; input.focus(); refresh(); return; }
    opts.onPick(s);
  }

  // Adresy mogą doczytać się już po wyborze: wtedy lista jest ukryta (albo pole bez fokusu) i nie otwieramy jej ponownie.
  const refreshLate = () => { if (document.activeElement === input && !list.hidden) refresh(); };
  on(input, 'focus', () => { refresh(); opts.ensureAddr().then(refreshLate); });
  on(input, 'input', refresh);
  on(input, 'keydown', (e) => {
    if (e.key !== 'Enter' || e.isComposing || !input.value.trim()) return;
    e.preventDefault();
    pick(items[0]);
  });
  on(list, 'click', (e) => {
    const x = e.target.closest('[data-x]');
    if (x) {
      const s = items[+x.dataset.x];
      if (s) { opts.onForget(s.k, s.id); refresh(); }
      return;
    }
    const btn = e.target.closest('[data-i]');
    if (btn) pick(items[+btn.dataset.i]);
  });
  return { refresh, destroy: () => { ac.abort(); list.innerHTML = ''; list.hidden = true; } };
}
