import type { Meta } from "./types";
import { matchUnit } from "./names";

/** Rectangle en fractions de l'écran, pour rester valable quelle que soit la résolution. */
export interface Zone { x: number; y: number; w: number; h: number }
export interface Zones { round: Zone; level: Zone; gold: Zone; shop: Zone[] }
const px = (x: number, y: number, w: number, h: number): Zone => ({ x: x / 1920, y: y / 1080, w: w / 1920, h: h / 1080 });
/** Point de départ 16:9, à ajuster par la calibration. */
export const DEFAULT_ZONES: Zones = {
  round: px(765, 8, 100, 30), level: px(312, 880, 70, 28), gold: px(868, 880, 52, 32),
  shop: [0, 1, 2, 3, 4].map((i) => px(481 + 201 * i, 1039, 132, 28)),
};
export const zoneList = (z: Zones): { key: string; label: string; zone: Zone }[] => [
  { key: "round", label: "Round (ex. 2-1)", zone: z.round }, { key: "level", label: "Niveau", zone: z.level }, { key: "gold", label: "Or", zone: z.gold },
  ...z.shop.map((zone, i) => ({ key: `shop${i}`, label: `Nom, case ${i + 1}`, zone })),
];

export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

/** Écart entre pixels clairs et sombres : une case vide est presque uniforme. */
export function contrast(p: Pixels): number {
  const h = new Array<number>(256).fill(0), n = p.width * p.height;
  for (let i = 0; i < n; i++) h[Math.max(p.data[i * 4]!, p.data[i * 4 + 1]!, p.data[i * 4 + 2]!)]!++;
  const at = (q: number) => { let s = 0; for (let v = 0; v < 256; v++) { s += h[v]!; if (s >= q * n) return v; } return 255; };
  return at(0.99) - at(0.3);
}

/** Prépare un extrait pour l'OCR : agrandi 3 fois, texte noir sur fond blanc, en BMP 8 bits. */
export function toOcrImage(p: Pixels, scale = 3, pad = 12): Uint8Array {
  const { width: w, height: h, data } = p, gray = new Float32Array(w * h), hist = new Array<number>(256).fill(0);
  for (let i = 0; i < w * h; i++) { const v = Math.max(data[i * 4]!, data[i * 4 + 1]!, data[i * 4 + 2]!); gray[i] = v; hist[v]!++; }
  // Seuil d'Otsu : sépare au mieux le texte clair du fond sombre.
  let sum = 0; for (let v = 0; v < 256; v++) sum += v * hist[v]!;
  let wb = 0, sb = 0, best = -1, thr = 128;
  for (let v = 0; v < 256; v++) {
    wb += hist[v]!; if (!wb) continue;
    const wf = w * h - wb; if (!wf) break;
    sb += v * hist[v]!;
    const d = sb / wb - (sum - sb) / wf, s = wb * wf * d * d;
    if (s > best) { best = s; thr = v; }
  }
  const W = w * scale + 2 * pad, H = h * scale + 2 * pad, row = (W + 3) & ~3, off = 54 + 1024, out = new Uint8Array(off + row * H), dv = new DataView(out.buffer);
  out[0] = 0x42; out[1] = 0x4d; dv.setUint32(2, out.length, true); dv.setUint32(10, off, true); dv.setUint32(14, 40, true);
  dv.setInt32(18, W, true); dv.setInt32(22, H, true); dv.setUint16(26, 1, true); dv.setUint16(28, 8, true); dv.setUint32(34, row * H, true); dv.setInt32(38, 11811, true); dv.setInt32(42, 11811, true); dv.setUint32(46, 256, true);
  for (let i = 0; i < 256; i++) { const o = 54 + i * 4; out[o] = out[o + 1] = out[o + 2] = i; }
  out.fill(255, off);
  const soft = 28;
  for (let Y = 0; Y < h * scale; Y++) for (let X = 0; X < w * scale; X++) {
    const x = Math.min(w - 1.001, Math.max(0, (X + 0.5) / scale - 0.5)), y = Math.min(h - 1.001, Math.max(0, (Y + 0.5) / scale - 0.5));
    const x0 = Math.floor(x), y0 = Math.floor(y), fx = x - x0, fy = y - y0, i = y0 * w + x0;
    const v = gray[i]! * (1 - fx) * (1 - fy) + (gray[i + 1] ?? 0) * fx * (1 - fy) + (gray[i + w] ?? 0) * (1 - fx) * fy + (gray[i + w + 1] ?? 0) * fx * fy;
    const ink = Math.min(1, Math.max(0, (v - thr + soft) / (2 * soft)));
    out[off + (H - 1 - (Y + pad)) * row + X + pad] = Math.round(255 * (1 - ink));
  }
  return out;
}

export function parseRound(t: string): string | null {
  const m = /([1-9])\s*[-–—.]\s*([1-9])(?!\d)/.exec(t);
  return m ? `${m[1]}-${m[2]}` : null;
}
export function parseNumber(t: string, max: number): number | null {
  const d = t.replace(/[oO]/g, "0").replace(/[lI|]/g, "1").replace(/\D/g, "");
  return d && d.length <= 3 && Number(d) <= max ? Number(d) : null;
}
/** Niveau : accepte « Niv. 7 », « Lvl 7 » ou « 7 ». */
export function parseLevel(t: string): number | null {
  const m = /(\d{1,2})(?!.*\d)/.exec(t);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 10 ? n : null;
}
export const parseSlot = (t: string, meta: Meta): string => matchUnit(t, meta) ?? "?";
