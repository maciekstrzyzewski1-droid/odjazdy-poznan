// Odjazdy Poznań – drobne narzędzia bez DOM i bez stanu (używane przez widoki i logikę stanu).

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
export const fmtDist = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
export const postOf = (code) => { const m = /(\d{1,3})$/.exec(code || ''); return m ? m[1] : (code || ''); };
export function kindOf(route) {
  if (route.type === 0 || (route.type >= 900 && route.type < 1000)) return 'tram';
  if (/^2\d\d$/.test(route.short)) return 'night';
  const n = parseInt(route.short, 10);
  if (!/^\d+$/.test(route.short) || n >= 300) return 'sub';
  return 'bus';
}
export const isTram = (route) => kindOf(route) === 'tram';
export const badge = (route, sm = false) => `<span class="badge ${kindOf(route)}${sm ? ' sm' : ''}" title="${esc(route.agency)}">${esc(route.short)}</span>`;
export function clamp(x, a, b) { x = +x; if (!Number.isFinite(x)) return a; return Math.min(b, Math.max(a, x)); }
