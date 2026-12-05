// Prints the circle colours for backend/src/web/shared/circle-layout.js (CIRCLE_COLORS).
//   node backend/scripts/circle-colors.mjs
// Rule: OKLCH lightness 0.72 (every hue equally readable on the black display), chroma as high as
// sRGB allows up to 0.19, hue in steps of 15°, hues within 25° of teal (own message, 165.5°) and
// amber (announcement, 70.8°) left out. Each colour is rounded to what the GC9A01 shows (RGB565),
// so the page shows exactly the colour of the pager. Plus white. The list is kept as fixed values,
// so backend, pages and firmware never compute differently.
const L = 0.72, C_MAX = 0.19, STEP = 15;
const BLOCKED = [[165.5, 25], [70.8, 25]];
const NAMES = {
  0: 'Himbeere', 15: 'Koralle', 30: 'Rot', 45: 'Orange', 105: 'Senf', 120: 'Limette', 135: 'Grün',
  195: 'Türkis', 210: 'Cyan', 225: 'Himmelblau', 240: 'Blau', 255: 'Kornblume', 270: 'Lavendel',
  285: 'Flieder', 300: 'Violett', 315: 'Orchidee', 330: 'Magenta', 345: 'Pink',
};

function oklchToLinear(l, c, h) {
  const a = c * Math.cos((h * Math.PI) / 180), b = c * Math.sin((h * Math.PI) / 180);
  const l_ = l + 0.3963377774 * a + 0.2158037573 * b;
  const m_ = l - 0.1055613458 * a - 0.0638541728 * b;
  const s_ = l - 0.0894841775 * a - 1.291485548 * b;
  const [L3, M3, S3] = [l_ ** 3, m_ ** 3, s_ ** 3];
  return [
    4.0767416621 * L3 - 3.3077115913 * M3 + 0.2309699292 * S3,
    -1.2684380046 * L3 + 2.6097574011 * M3 - 0.3413193965 * S3,
    -0.0041960863 * L3 - 0.7034186147 * M3 + 1.707614701 * S3,
  ];
}
const inGamut = (rgb) => rgb.every((v) => v >= -1e-4 && v <= 1 + 1e-4);
const gamma = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
const hex2 = (n) => n.toString(16).toUpperCase().padStart(2, '0');
// RGB565 and back to 8 bits per channel, the way the display expands them
function to565Hex(lin) {
  const [r, g, b] = lin.map((v) => Math.min(1, Math.max(0, gamma(Math.max(0, v)))));
  const R = Math.round(r * 31), G = Math.round(g * 63), B = Math.round(b * 31);
  return '#' + hex2((R << 3) | (R >> 2)) + hex2((G << 2) | (G >> 4)) + hex2((B << 3) | (B >> 2));
}
const blocked = (h) => BLOCKED.some(([c, w]) => Math.min(Math.abs(h - c), 360 - Math.abs(h - c)) <= w);

const list = [];
for (let h = 0; h < 360; h += STEP) {
  if (blocked(h)) continue;
  let lo = 0, hi = C_MAX;
  for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (inGamut(oklchToLinear(L, mid, h))) lo = mid; else hi = mid; }
  list.push({ hue: h, color: to565Hex(oklchToLinear(L, lo, h)), name: NAMES[h] ?? `${h}°` });
}
list.push({ hue: null, color: to565Hex(oklchToLinear(0.95, 0, 0)), name: 'Weiß' });
for (const c of list) console.log(`    { hue: ${c.hue}, color: '${c.color}', name: '${c.name}' },`);
