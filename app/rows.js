// Odjazdy Poznań – szablony wierszy wyników (odjazd, połączenie, przesiadka, rozwinięcie kursu) i karta zgody na lokalizację.
// Bez stanu globalnego: rozkład (tt), dane na żywo (rt = RT.data albo null) i rozwinięcie (open) przychodzą w parametrach.
import { fmtHM } from './engine.js';
import { esc, fmtDist, postOf, badge, plural } from './util.js';

export const rowKey = (r) => (r.walkOnly ? 'walk' : `${r.k}|${r.D}|${r.pos}${r.leg2 ? `|x${r.leg2.k}` : ''}`);

// ---------- karta zgody na lokalizację (zamiast wierszy, dopóki nie ma zgody) ----------
// Obietnica prywatności zależy od widoku: mapa wczytuje kafelki okolicy, więc serwer OSM widzi IP i fragment mapy.
// Te zdania muszą mówić to samo co prywatnosc.html.
const FIND_STOPS = 'żeby znaleźć przystanki w pobliżu i policzyć czas dojścia';
const MAP_PRIVACY = 'Dokładna pozycja zostaje w telefonie. Serwer OpenStreetMap widzi Twój adres IP i to, jaki fragment mapy się wczytuje.';
/** @typedef {{key: 'gpsOk'|'mapGpsOk', who: string, purpose: string, privacy: string, hint: string}} Consent która zgoda, kto pyta, po co, co z danymi, co zamiast zgody */
/** @type {Consent} */
export const SECTION_CONSENT = {
  key: 'gpsOk', who: 'Ta sekcja', purpose: FIND_STOPS, privacy: 'Lokalizacja zostaje w telefonie – aplikacja nigdzie jej nie wysyła ani nie zapisuje.',
  hint: 'Wolisz bez lokalizacji? Edytuj sekcję i wybierz zapisane miejsce albo przystanek.',
};
/** @type {Consent} trasy w okienku pinezki */
export const ROUTES_CONSENT = {
  key: 'mapGpsOk', who: 'Mapa', purpose: FIND_STOPS, privacy: MAP_PRIVACY,
  hint: 'Wolisz bez lokalizacji? W polu „Skąd” wybierz zapisane miejsce albo przystanek.',
};
/** @type {Consent} przycisk „◎” na mapie */
export const LOCATE_CONSENT = {
  key: 'mapGpsOk', who: 'Mapa', purpose: 'żeby pokazać, gdzie jesteś', privacy: MAP_PRIVACY, hint: 'Mapa i pinezki działają też bez lokalizacji.',
};
/**
 * Karta zgody na lokalizację; przycisk niesie w data-ok nazwę zgody, którą zapisze (osobna dla sekcji i dla mapy).
 * @param {Consent} consent jeden ze stałych tekstów powyżej (bez danych użytkownika, więc bez esc)
 * @returns {string} HTML
 */
export const consentHtml = ({ key, who, purpose, privacy, hint }) => `<div class="empty"><p><b>${who} używa Twojej lokalizacji</b>, ${purpose}. ${privacy}</p>
      <div class="btns"><button class="btn primary" data-act="gps-allow" data-ok="${key}">Użyj lokalizacji</button>
      <a class="btn" href="prywatnosc.html">Prywatność</a></div>
      <p class="hint" style="margin-top:10px">${hint}</p></div>`;

/**
 * Zdanie nad wynikami, gdy w promieniu z ustawień nie było przystanku i szukaliśmy dalej.
 * @param {number} radius promień z ustawień (m)
 * @param {number} used promień, w którym naprawdę szukaliśmy (m)
 * @returns {string} zwykły tekst; pusty, gdy nie trzeba było poszerzać
 */
export const widenNote = (radius, used) => (used > radius
  ? `Najbliższy przystanek jest dalej niż ${fmtDist(radius)} – szukamy do ${fmtDist(used)}.` : '');

// ---------- wiersz „Pieszo” (r z addWalkRow: dist, sec, door) ----------
const WALK_ICON = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'
  + '<circle cx="13.5" cy="4.5" r="2"/><path d="M12.5 8.5 11 14.5l3 3 1 3.5M11 14.5 8 21M7 12.5l2.5-3.5 3-.5 2.5 3 3 1"/></svg>';
const fmtNum = (x) => String(+(+x).toFixed(2)).replace('.', ',');
export function walkRowHtml(r, now, { open = false, speed, detour } = {}) {
  const min = Math.round(r.sec / 60);
  const dist = esc(fmtDist(r.dist));
  const best = r.best ? '<span class="tag best">najszybciej</span>' : '';
  const detail = open
    ? `<div class="detail" data-act="noop"><div class="meta">Liczymy: ${dist} w linii prostej × krętość ulic ${esc(fmtNum(detour))} ÷ tempo ${esc(fmtNum(speed))} m/min ≈ ${min} min. Przy rzece lub torach droga bywa dłuższa.</div></div>`
    : '';
  return `<li class="row walk" data-act="toggle" data-key="${rowKey(r)}">
    <span class="badge walk" title="Pieszo">${WALK_ICON}</span>
    <div class="main"><div class="l1"><span class="hs">Pieszo · <span class="nw">ok. ${dist}</span></span>${best}</div></div>
    <div class="when"><div class="mins"><small class="approx">ok. </small>${min}<small>min</small></div><div class="hm"><span class="lbl">na miejscu</span> ${fmtHM(r.door)}</div><div class="leave go">teraz</div></div>
    ${detail}
  </li>`;
}

function minsHtml(ms, now) {
  const diff = ms - now;
  if (diff < 45000) return '<div class="mins now">teraz</div>';
  const m = Math.round(diff / 60000);
  if (m < 60) return `<div class="mins">${m}<small>min</small></div>`;
  return `<div class="mins">${fmtHM(ms)}</div>`;
}
function delayHtml(r) {
  if (!r.live) return '';
  const m = Math.round(r.delay / 60);
  if (m === 0) return '<span class="delay ok" title="na czas wg danych na żywo">●</span>';
  return m > 0 ? `<span class="delay late">+${m}</span>` : `<span class="delay early">${m}</span>`;
}
function leaveHtml(r, now) {
  if (!r.walk) return '';
  const d = r.leave - now;
  if (d >= 60000) return `<div class="leave">wyjdź za ${Math.floor(d / 60000)} min</div>`;
  if (d >= 0) return '<div class="leave go">wyjdź teraz</div>';
  if (d >= -90000) return '<div class="leave run">biegiem!</div>';
  return '<div class="leave no">nie zdążysz pieszo</div>';
}
export function rowHtml(r, now, { tt, rt = null, open = false, compact = false } = {}) {
  const inf = tt.tripInfo(r.k);
  const st = tt.stops[r.stop];
  const key = rowKey(r);
  const miss = r.walk && r.leave < now - 90000;
  const nz = tt.pickup(r.p, r.pos) === 3;
  const tags = [];
  if (r.best) tags.push('<span class="tag best">najszybciej</span>');
  if (r.worse && !r.best) tags.push('<span class="tag worse">wolniej</span>');
  const depot = inf.notes.find((n) => /zjazd|zajezdni/i.test(n.text));
  if (depot) tags.push('<span class="tag note">do zajezdni</span>');
  if (r.leg2) tags.push(r.xfer.risky ? '<span class="tag note">przesiadka zagrożona</span>' : '<span class="tag worse">przesiadka</span>');
  if (r.atStop) tags.push('<span class="tag best">na przystanku</span>');
  const timeLine = r.live && fmtHM(r.dep) !== fmtHM(r.pDep)
    ? `<s>${fmtHM(r.dep)}</s>${fmtHM(r.pDep)}${delayHtml(r)}`
    : `${fmtHM(r.pDep)}${r.live ? delayHtml(r) : ''}`;
  let l2 = `z <b>${esc(st.name)}</b><span class="post" title="słupek ${esc(st.code)}">${esc(postOf(st.code))}</span>`;
  if (r.dist) l2 += ` · ${fmtDist(r.dist)} (${Math.max(1, Math.round(r.walk / 60))}′)`;
  if (nz) l2 += ' · <abbr title="przystanek na żądanie – daj znak kierowcy">nż</abbr>';
  let l3 = '';
  if (r.leg2) {
    const xs = tt.stops[r.xfer.stop], ys = tt.stops[r.leg2.stop];
    const r2 = tt.routes[tt.tR[r.leg2.k]];
    const wait = Math.max(0, Math.round((r.leg2.pDep - r.xfer.pArr) / 60000));
    l3 += `<div class="l3">przesiadka: <b>${esc(xs.name)}</b> ${fmtHM(r.xfer.pArr)}${ys.name !== xs.name ? ` → pieszo ${fmtDist(r.xfer.dist)} do <b>${esc(ys.name)}</b>` : ''} → ${badge(r2, true)} ${fmtHM(r.leg2.pDep)}${r.leg2.live ? delayHtml(r.leg2) : ''} (${wait} min)</div>`;
  }
  if (r.arrStop != null) {
    const as = tt.stops[r.arrStop];
    const ride = Math.round((r.pArr - r.pDep) / 60000);
    l3 += `<div class="l3">→ <b>${esc(as.name)}</b> ${fmtHM(r.pArr)} · ${ride} min ${r.leg2 ? 'w drodze' : 'jazdy'}`
      + (r.arrWalk ? ` · na miejscu <b>${fmtHM(r.door)}</b>` : '') + '</div>';
    if (r.worse && !r.best && !compact) {
      const ai = tt.tripInfo(r.worse.k);
      l3 += `<div class="l3">lepiej: ${esc(ai.route.short)} o ${fmtHM(r.worse.pDep)} – na miejscu ${fmtHM(r.worse.door)}</div>`;
    }
  }
  const badges = r.leg2
    ? `<div class="badges">${badge(inf.route)}<span class="via" aria-label="przesiadka">↓</span>${badge(tt.routes[tt.tR[r.leg2.k]], true)}</div>`
    : badge(inf.route);
  return `<li class="row${miss ? ' miss' : ''}${(r.worse && !r.best) ? ' dim' : ''}" data-act="toggle" data-key="${key}">
    ${badges}
    <div class="main">
      <div class="l1"><span class="hs">${esc(inf.headsign)}</span>${tags.join('')}</div>
      <div class="l2">${l2}</div>${l3}
    </div>
    <div class="when">${minsHtml(r.pDep, now)}<div class="hm">${timeLine}</div>${leaveHtml(r, now)}</div>
    ${open ? detailHtml(r, inf, tt, rt) : ''}
  </li>`;
}
function vehPosOf(r, tt, rt) {
  if (!r.live || !rt) return -1;
  const upd = rt.byTrip.get(r.k);
  return upd ? tt.seqToPos(r.k, upd.seq) : -1;
}
function stopListHtml(tt, k, D, from, to, delayMs, vehPos) {
  const stops = tt.tripStops(k, D);
  const items = [];
  for (let j = from; j <= to; j++) {
    const s = stops[j];
    const t = (j === from ? s.dep : s.arr) + (j >= vehPos ? delayMs : 0);
    const cls = [j === from || j === to ? 'on' : '', j === vehPos ? 'veh' : ''].join(' ').trim();
    items.push(`<li class="${cls}"><span>${esc(s.stop.name)} <span class="post">${esc(postOf(s.stop.code))}</span>${s.pickup === 3 ? ' <abbr title="na żądanie">nż</abbr>' : ''}</span><span class="hm">${fmtHM(t)}</span></li>`);
  }
  return `<ol>${items.join('')}</ol>`;
}
function detailHtml(r, inf, tt, rt) {
  const stops = tt.tripStops(r.k, r.D);
  const end = r.leg2 ? r.xfer.pos : r.arrPos != null ? r.arrPos : stops.length - 1;
  const d = r.live ? r.delay * 1000 : 0;
  const vehPos = vehPosOf(r, tt, rt);
  const meta = [];
  meta.push(`${esc(inf.route.agency || 'Przewoźnik')} · linia ${esc(inf.route.short)} → ${esc(inf.headsign)}`);
  if (r.live) {
    const upd = rt?.byTrip.get(r.k);
    const away = vehPos >= 0 && vehPos <= r.pos ? r.pos - vehPos : -1;
    const awayTxt = away === 0 ? ' · dojeżdża do Twojego przystanku' : away > 0 ? ` · ${away} ${plural(away, 'przystanek', 'przystanki', 'przystanków')} przed Tobą` : '';
    meta.push(`<span class="live-dot"></span>na żywo${r.near ? ` · zbliża się do: ${esc(r.near)}` : ''}${awayTxt}${upd?.label ? ` · pojazd ${esc(upd.label)}` : ''}`);
    if (r.atStop) meta.push('GPS: pojazd stoi przy Twoim przystanku');
    else if (r.vpDist != null) meta.push(`GPS: pojazd ok. ${fmtDist(r.vpDist)} od Twojego przystanku (w linii prostej)`);
  } else meta.push('wg rozkładu (brak danych na żywo dla tego kursu)');
  if (inf.wheelchair) meta.push('♿ pojazd przystosowany');
  for (const n of inf.notes) meta.push(`<b>${esc(n.code)}</b> – ${esc(n.text)}`);
  let html = `<div class="meta">${meta.join('<br>')}</div>${stopListHtml(tt, r.k, r.D, r.pos, end, d, vehPos)}`;
  if (r.leg2) {
    const l2 = r.leg2, i2 = tt.tripInfo(l2.k);
    const wait = Math.max(0, Math.round((l2.pDep - r.xfer.pArr) / 60000));
    const walkTxt = l2.stop !== r.xfer.stop ? `przejdź ${fmtDist(r.xfer.dist)} (ok. ${Math.max(1, Math.round(r.xfer.walk / 60))} min) na ${esc(tt.stops[l2.stop].name)} ${esc(postOf(tt.stops[l2.stop].code))}, ` : '';
    html += `<div class="meta more">⇄ Przesiadka: ${walkTxt}czekasz ok. ${wait} min${r.xfer.risky ? ' – <b>przy obecnym opóźnieniu możesz nie zdążyć</b>' : ''}<br>${esc(i2.route.agency || '')} · linia ${esc(i2.route.short)} → ${esc(i2.headsign)}${l2.live ? ' · <span class="live-dot"></span>na żywo' : ''}</div>`;
    html += stopListHtml(tt, l2.k, l2.D, l2.pos, l2.arrPos, l2.live ? l2.delay * 1000 : 0, vehPosOf(l2, tt, rt));
  }
  return `<div class="detail" data-act="noop">${html}</div>`;
}
