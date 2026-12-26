import type { Pixels } from "./scan";
import { SHAPES } from "./digit-shapes";

const W = 10, H = 14;
export interface Glyph { x: number; y: number; w: number; h: number; v: Float32Array }
/** Formes claires isolées dans un extrait, de gauche à droite, ramenées à une même taille. */
export function glyphs(p: Pixels, minH: number, maxH: number): Glyph[] {
  const { data: d, width: w, height: h } = p, n = w * h, g = new Float32Array(n), sorted = new Float32Array(n);
  for (let i = 0; i < n; i++) sorted[i] = g[i] = Math.min(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!); sorted.sort();
  const lo = sorted[Math.floor(n * 0.4)]!, hi = sorted[Math.floor(n * 0.985)]!; if (hi - lo < 40) return [];
  const thr = lo + (hi - lo) * 0.45, seen = new Uint8Array(n), out: Glyph[] = [];
  for (let s = 0; s < n; s++) {
    if (seen[s] || g[s]! < thr) continue;
    let x0 = w, x1 = 0, y0 = h, y1 = 0; const stack = [s]; seen[s] = 1;
    while (stack.length) { const i = stack.pop()!, x = i % w, y = (i - x) / w; x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const X = x + dx, Y = y + dy, j = Y * w + X; if (X >= 0 && Y >= 0 && X < w && Y < h && !seen[j] && g[j]! >= thr) { seen[j] = 1; stack.push(j); } } }
    const gw = x1 - x0 + 1, gh = y1 - y0 + 1; if (gh < minH || gh > maxH || gw > gh * 1.05 || x0 === 0 && x1 === w - 1) continue;
    // Le bord des lettres est adouci : on garde les nuances. Un « 1 » reste étroit au lieu d'être étiré.
    const v = new Float32Array(W * H), sx = gh / H, side = Math.max(gw, gh * 0.62), left = (x0 + x1 + 1) / 2 - side / 2;
    for (let Y = 0; Y < H; Y++) for (let X = 0; X < W; X++) {
      const fx = left + ((X + 0.5) * side) / W - 0.5, fy = y0 + (Y + 0.5) * sx - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), a = fx - ix, b = fy - iy, at = (x: number, y: number) => (x < x0 - 1 || x > x1 + 1 || x < 0 || y < 0 || x >= w || y >= h ? 0 : Math.min(1, Math.max(0, (g[y * w + x]! - lo) / (hi - lo))));
      v[Y * W + X] = at(ix, iy) * (1 - a) * (1 - b) + at(ix + 1, iy) * a * (1 - b) + at(ix, iy + 1) * (1 - a) * b + at(ix + 1, iy + 1) * a * b;
    }
    out.push({ x: x0, y: y0, w: gw, h: gh, v: unit(v) });
  }
  return out.sort((a, b) => a.x - b.x);
}
function unit(v: Float32Array): Float32Array { const m = v.reduce((s, x) => s + x, 0) / v.length; let n = 0; for (let i = 0; i < v.length; i++) { v[i]! -= m; n += v[i]! ** 2; } n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i]! /= n; return v; }
const shapes = SHAPES.map(([d, s]) => ({ d, v: unit(Float32Array.from(s, (c) => parseInt(c, 36))) }));
/** Chiffre le plus ressemblant, avec sa ressemblance et l'écart avec le deuxième. */
export function digit(v: Float32Array, list = shapes): { d: number; score: number; gap: number } {
  const best = new Map<number, number>(); for (const t of list) { let s = 0; for (let i = 0; i < v.length; i++) s += v[i]! * t.v[i]!; if (s > (best.get(t.d) ?? -1)) best.set(t.d, s); }
  const r = [...best].sort((a, b) => b[1] - a[1]); return { d: r[0]![0], score: r[0]![1], gap: r[0]![1] - (r[1]?.[1] ?? 0) };
}
/** Nombre écrit dans la pastille d'un trait actif. null si la ressemblance est sous `min`. */
export function pillNumber(p: Pixels, min = 0.72): number | null {
  const k = p.height / 34, all = glyphs(p, 9 * k, 19 * k), mid = p.width / 2;
  if (!all.length) return null;
  // Un ou deux chiffres, au milieu de la pastille.
  const near = all.filter((g) => Math.abs(g.x + g.w / 2 - mid) < 9 * k).slice(0, 2); if (!near.length) return null;
  let n = 0; for (const g of near) { const r = digit(g.v); if (r.score < min || r.gap < 0.02) return null; n = n * 10 + r.d; }
  return n >= 1 && n <= 12 ? n : null;
}
/** Premier chiffre de « 2 / 3 », sous le nom d'un trait grisé. */
export function idleDigit(p: Pixels, min: number | undefined): number | null {
  if (min === 2) return 1;
  const k = p.height / 22, g = glyphs(p, 7 * k, 14 * k)[0]; if (!g || g.x > 16 * k) return null;
  const r = digit(g.v); return r.score >= 0.78 && r.gap >= 0.05 && r.d >= 1 && r.d < (min ?? 6) ? r.d : null;
}
