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

// Kolory pinezek: [klucz, kolor]; klucz zapisuje się w miejscu (`color`), kolor trafia do CSS i na mapę.
export const PIN_COLORS = [['amber', '#ffb627'], ['red', '#e5484d'], ['green', '#30a46c'], ['blue', '#3e7bfa'], ['violet', '#8e4ec6'], ['pink', '#d6409f'], ['teal', '#12a594'], ['slate', '#6f7a86']];
export const DEFAULT_PIN_COLOR = 'amber';
const INK_DARK = '#141414';
const INK_LIGHT = '#ffffff';
const INK_LUMINANCE_THRESHOLD = 0.4;
const srgbToLinear = (c) => { const v = c / 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; };
/**
 * Kolor napisu na pinezce: ciemny na jasnym tle, biały na ciemnym (luminancja względna WCAG > 0,4 → ciemny).
 * @param {string} hex kolor tła, np. '#ffb627'
 * @returns {'#141414'|'#ffffff'}
 */
export function inkFor(hex) {
  const n = parseInt(String(hex).replace('#', ''), 16);
  const lum = 0.2126 * srgbToLinear((n >> 16) & 255) + 0.7152 * srgbToLinear((n >> 8) & 255) + 0.0722 * srgbToLinear(n & 255);
  return lum > INK_LUMINANCE_THRESHOLD ? INK_DARK : INK_LIGHT;
}
