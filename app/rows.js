// Odjazdy Poznań – szablony wierszy wyników (odjazd, połączenie, przesiadka, rozwinięcie kursu).
// Bez stanu globalnego: rozkład (tt), dane na żywo (rt = RT.data albo null) i rozwinięcie (open) przychodzą w parametrach.
import { fmtHM } from './engine.js';
import { esc, fmtDist, postOf, badge } from './util.js';

export const rowKey = (r) => `${r.k}|${r.D}|${r.pos}${r.leg2 ? `|x${r.leg2.k}` : ''}`;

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
    const awayTxt = away === 0 ? ' · dojeżdża do Twojego przystanku' : away > 0 ? ` · ${away} ${away === 1 ? 'przystanek' : away < 5 ? 'przystanki' : 'przystanków'} przed Tobą` : '';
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
