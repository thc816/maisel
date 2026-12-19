// Tile artwork: symbol shapes, symbol colors and board color themes.
// Shapes are drawn in a 100×100 box; used for SVG (hand, home page) and canvas (3D board).
import { tileColor, tileShape } from './rules.js';

// Red and orange, and blue and purple, are pushed far apart in hue and lightness.
export const SYMBOL_COLORS = ['#e0182d', '#ff9416', '#ffd91a', '#1faf4d', '#1a8cff', '#9a3be0'];

function starPoints(n, ro, ri, rotDeg) {
  const pts = [];
  for (let i = 0; i < n * 2; i++) {
    const r = i % 2 ? ri : ro;
    const a = (rotDeg + (i * 180) / n) * Math.PI / 180;
    pts.push([50 + r * Math.cos(a), 50 + r * Math.sin(a)]);
  }
  return 'M' + pts.map(p => p[0].toFixed(2) + ' ' + p[1].toFixed(2)).join('L') + 'Z';
}
const circ = (cx, cy, r) => `M${cx - r} ${cy}a${r} ${r} 0 1 0 ${2 * r} 0a${r} ${r} 0 1 0 ${-2 * r} 0Z`;

export const SHAPE_PATHS = [
  circ(50, 50, 33),                                   // circle
  starPoints(4, 45, 13, 45),                          // cross star (X)
  'M50 9L88 50L50 91L12 50Z',                         // diamond
  'M20 20H80V80H20Z',                                 // square
  starPoints(8, 44, 21, -90),                         // starburst
  circ(50, 29, 17) + circ(71, 50, 17) + circ(50, 71, 17) + circ(29, 50, 17) + circ(50, 50, 19), // clover
];

export const THEMES = [
  { id: 'classic', name: 'Classic', tile: '#19191c', table: '#e8e1d2' },
  { id: 'felt', name: 'Card table', tile: '#19191c', table: '#1d5c44' },
  { id: 'walnut', name: 'Walnut', tile: '#19191c', table: '#5b3a22' },
  { id: 'night', name: 'Night', tile: '#24262c', table: '#12304d' },
  { id: 'ivory', name: 'Ivory', tile: '#f3ecdc', table: '#29323c' },
  { id: 'maple', name: 'Maple', tile: '#d9b17c', table: '#2b2824' },
];

export function luminance(hex) {
  const n = parseInt(hex.slice(1), 16);
  const c = [n >> 16, (n >> 8) & 255, n & 255].map(v => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}

// On light tiles, symbols get a dark outline so yellow etc. stay readable.
export const outlineFor = tileHex => luminance(tileHex) > 0.18 ? 'rgba(20,20,24,.85)' : 'rgba(0,0,0,.35)';

export function tileSVG(id, tileHex = '#19191c') {
  const path = SHAPE_PATHS[tileShape(id)];
  const col = SYMBOL_COLORS[tileColor(id)];
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="${path}" fill="none" stroke="${outlineFor(tileHex)}" stroke-width="7" stroke-linejoin="round"/><path d="${path}" fill="${col}"/></svg>`;
}

export function shapeSVG(shape, color) {
  return `<svg viewBox="0 0 100 100" aria-hidden="true"><path d="${SHAPE_PATHS[shape]}" fill="${color}"/></svg>`;
}

// Draw a symbol onto a transparent canvas for the 3D tile tops
export function symbolCanvas(id, tileHex, size = 256) {
  const cv = document.createElement('canvas');
  cv.width = cv.height = size;
  const g = cv.getContext('2d');
  g.scale(size / 100, size / 100);
  const p = new Path2D(SHAPE_PATHS[tileShape(id)]);
  g.lineJoin = 'round';
  g.strokeStyle = outlineFor(tileHex);
  g.lineWidth = 6;
  g.stroke(p);
  g.fillStyle = SYMBOL_COLORS[tileColor(id)];
  g.fill(p);
  return cv;
}
