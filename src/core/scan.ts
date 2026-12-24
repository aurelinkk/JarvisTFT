import type { Meta } from "./types";
import { matchName, matchUnit } from "./names";

/** Rectangle en fractions de l'écran. */
export interface Zone { x: number; y: number; w: number; h: number }
export interface Zones { round: Zone; level: Zone; gold: Zone; shop: Zone[]; traits: { count: Zone; name: Zone }[] }

/**
 * Place les zones d'après la disposition de l'interface du Set 19, relevée sur une vraie capture (1920 x 1080 avec
 * barre de titre). La boutique est ancrée en bas au centre, le round en haut au centre, les traits à gauche.
 * `top` est la hauteur de la barre de titre de la fenêtre, 0 en plein écran.
 */
export function autoZones(W: number, H: number, top = 0): Zones {
  const k = (H - top) / 1050, z = (x: number, y: number, w: number, h: number): Zone => ({ x: x / W, y: y / H, w: w / W, h: h / H });
  const low = (dx: number, up: number, w: number, h: number) => z(W / 2 + dx * k, H - up * k, w * k, h * k);
  const mid = top + (H - top) / 2;
  return {
    round: z(W / 2 - 199 * k, top + 4 * k, 58 * k, 26 * k),
    level: low(-670, 186, 82, 27), gold: low(-38, 186, 76, 29),
    shop: [0, 1, 2, 3, 4].map((i) => low(-464 + 198 * i, 26, 146, 25)),
    traits: Array.from({ length: 10 }, (_, i) => { const y = mid + (-274 + 52.2 * i) * k; return { count: z(106 * k, y + 2 * k, 27 * k, 34 * k), name: z(133 * k, y + 1 * k, 150 * k, 28 * k) }; }),
  };
}
export const zoneList = (z: Zones): { key: string; label: string; zone: Zone }[] => [
  { key: "round", label: "Round", zone: z.round }, { key: "level", label: "Niveau", zone: z.level }, { key: "gold", label: "Or", zone: z.gold },
  ...z.shop.map((zone, i) => ({ key: `shop${i}`, label: `Nom, case ${i + 1}`, zone })),
];

/** Hauteur de la barre de titre Windows : premières lignes unies sur toute la largeur. 0 s'il n'y en a pas. */
export function titleBar(p: Pixels): number {
  let y = 0;
  for (; y < p.height; y++) {
    const lo = [255, 255, 255], hi = [0, 0, 0];
    for (let i = 0; i < 60; i++) { const o = (y * p.width + Math.floor(p.width * (0.15 + 0.012 * i))) * 4; for (let c = 0; c < 3; c++) { const v = p.data[o + c]!; if (v < lo[c]!) lo[c] = v; if (v > hi[c]!) hi[c] = v; } }
    if (hi.some((h, c) => h - lo[c]! > 24)) break;
  }
  return y >= 18 && y < p.height ? y : 0;
}

export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number }

/** Le texte du jeu est presque blanc, les fonds sont colorés : la plus faible des trois couleurs les sépare le mieux. */
const ink = (d: Pixels["data"], i: number) => Math.min(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!);

/** Écart entre pixels clairs et sombres : une case vide est presque uniforme. */
export function contrast(p: Pixels): number {
  const h = new Array<number>(256).fill(0), n = p.width * p.height;
  for (let i = 0; i < n; i++) h[ink(p.data, i)]!++;
  const at = (q: number) => { let s = 0; for (let v = 0; v < 256; v++) { s += h[v]!; if (s >= q * n) return v; } return 255; };
  return at(0.99) - at(0.3);
}

/** Prépare un extrait pour l'OCR : agrandi 3 fois, texte noir sur fond blanc, en BMP 8 bits. */
export function toOcrImage(p: Pixels, scale = 3, pad = 12): Uint8Array {
  const { width: w, height: h, data } = p, gray = new Float32Array(w * h), hist = new Array<number>(256).fill(0);
  for (let i = 0; i < w * h; i++) { const v = ink(data, i); gray[i] = v; hist[v]!++; }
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
    const dark = Math.min(1, Math.max(0, (v - thr + soft) / (2 * soft)));
    out[off + (H - 1 - (Y + pad)) * row + X + pad] = Math.round(255 * (1 - dark));
  }
  return out;
}

export function parseRound(t: string): string | null {
  const m = /([1-9])\s*[-–—.]\s*([1-9])(?!\d)/.exec(t);
  return m ? `${m[1]}-${m[2]}` : null;
}
export function parseNumber(t: string, max: number): number | null {
  const d = t.replace(/[oOQ]/g, "0").replace(/[lI|]/g, "1").replace(/\D/g, "");
  return d && d.length <= 3 && Number(d) <= max ? Number(d) : null;
}
/** Niveau : accepte « Niv. 7 », « Lvl 7 » ou « 7 ». */
export function parseLevel(t: string): number | null {
  const m = /(\d{1,2})(?!.*\d)/.exec(t);
  const n = m ? Number(m[1]) : NaN;
  return n >= 1 && n <= 10 ? n : null;
}
export const parseSlot = (t: string, meta: Meta): string => matchUnit(t, meta) ?? "?";
export const parseTrait = (t: string, meta: Meta): string | null => {
  // Le numéro de palier ou un reste d'icône peut coller au nom : on essaie aussi sans le premier et le dernier mot.
  const w = t.split(/\s+/).filter(Boolean), all = Object.values(meta.traits);
  for (const x of [w, w.slice(0, -1), w.slice(1), w.slice(1, -1)]) { const m = x.length ? matchName(x.join(" "), all, true) : null; if (m) return m; }
  return null;
};
