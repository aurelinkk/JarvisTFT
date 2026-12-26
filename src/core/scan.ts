import type { Meta } from "./types";
import { matchName, matchUnit } from "./names";

/** Rectangle en fractions de l'écran. */
export interface Zone { x: number; y: number; w: number; h: number }
export interface Zones { round: Zone; level: Zone; gold: Zone; shop: Zone[]; traits: TraitRow[][];
  /** Terrain et banc des champions, puis les dix cases d'objets à gauche. `k` : échelle de l'interface. */
  board: Zone; bench: Zone[]; k: number }
/** Une ligne du panneau de traits. Un trait inactif n'a pas de pastille : son nom commence plus à gauche, son nombre est dessous. */
export interface TraitRow { count: Zone; name: Zone; wide: Zone; under: Zone; /** Icône hexagonale, présente même si le texte est grisé. */ hex: Zone }

/**
 * Place les zones d'après la disposition de l'interface du Set 19, relevée sur une vraie capture (1920 x 1080 avec
 * barre de titre). La boutique est ancrée en bas au centre, le round en haut au centre, les traits à gauche.
 * `top` est la hauteur de la barre de titre de la fenêtre, 0 en plein écran.
 */
export function autoZones(W: number, H: number, top = 0, bottom = 0): Zones {
  const k = (H - top - bottom) / 1050, end = H - bottom, z = (x: number, y: number, w: number, h: number): Zone => ({ x: x / W, y: y / H, w: w / W, h: h / H });
  const low = (dx: number, up: number, w: number, h: number) => z(W / 2 + dx * k, end - up * k, w * k, h * k);
  const mid = top + (end - top) / 2;
  const rows = (first: number) => Array.from({ length: 11 }, (_, i) => { const y = mid + (first + 52.2 * i) * k; return { count: z(106 * k, y + 2 * k, 27 * k, 34 * k), name: z(133 * k, y + 1 * k, 150 * k, 28 * k), wide: z(110 * k, y + 1 * k, 173 * k, 28 * k), under: z(110 * k, y + 25 * k, 40 * k, 22 * k), hex: z(53.5 * k, y - 0.5 * k, 56 * k, 56 * k) }; });
  return {
    round: z(W / 2 - 199 * k, top + 4 * k, 58 * k, 26 * k),
    level: low(-670, 186, 82, 27), gold: low(-38, 186, 76, 29),
    shop: [0, 1, 2, 3, 4].map((i) => low(-464 + 198 * i, 26, 146, 25)),
    // Selon le nombre de traits, les lignes peuvent être décalées d'une demi-hauteur : on prévoit les deux cas.
    traits: [rows(-326.2), rows(-300.1)],
    board: z(W / 2 - 620 * k, top + 30 * k, 1220 * k, 830 * k), k,
    bench: Array.from({ length: 10 }, (_, i) => z(14 * k, mid + (-265 + 52.6 * i) * k, 37.5 * k, 37.5 * k)),
  };
}
/** Place du jeu dans la capture : pixels occupés au-dessus (barre de titre) et en dessous (barre des tâches). */
export interface Place { top: number; bottom: number }
/** Places possibles, de la plus probable à la moins probable. La bonne est celle où round, niveau et or se lisent tous. */
export function places(H: number, band: number, last?: Place | null): Place[] {
  const out: Place[] = last ? [last] : [];
  for (const bottom of [0, 48, 40, 60, 72]) for (const top of [band, 0, 30, 38, 46, 23]) if (top + bottom < H / 4 && !out.some((p) => p.top === top && p.bottom === bottom)) out.push({ top, bottom });
  return out;
}
/** Essaie les places dans l'ordre. `probe` compte les valeurs lisibles, de 0 à 3 ; à défaut de 3, la meilleure à partir de 2. */
export async function findPlace(list: Place[], probe: (p: Place) => Promise<number>): Promise<Place | null> {
  let best: Place | null = null, top = 1;
  for (const p of list) { const n = await probe(p); if (n === 3) return p; if (n > top) { best = p; top = n; } }
  return best;
}
export const zoneList = (z: Zones): { key: string; label: string; zone: Zone }[] => [
  { key: "round", label: "Round", zone: z.round }, { key: "level", label: "Niveau", zone: z.level }, { key: "gold", label: "Or", zone: z.gold },
  ...z.shop.map((zone, i) => ({ key: `shop${i}`, label: `Nom, case ${i + 1}`, zone })),
];

/** Bas de la barre de titre Windows : première bande unie sur toute la largeur, même si une ou deux lignes la précèdent. 0 s'il n'y en a pas. */
export function titleBar(p: Pixels): number {
  let from = 0;
  for (let y = 0; y < p.height; y++) {
    const lo = [255, 255, 255], hi = [0, 0, 0];
    for (let i = 0; i < 60; i++) { const o = (y * p.width + Math.floor(p.width * (0.15 + 0.012 * i))) * 4; for (let c = 0; c < 3; c++) { const v = p.data[o + c]!; if (v < lo[c]!) lo[c] = v; if (v > hi[c]!) hi[c] = v; } }
    if (hi.some((h, c) => h - lo[c]! > 24)) { if (y - from >= 18) return y; from = y + 1; if (from > 12) return 0; }
  }
  return 0;
}

/** Clarté du texte d'une zone : celle des 3 % de pixels les plus clairs. */
export function clarity(p: Pixels): number { const a = Array.from({ length: p.width * p.height }, (_, i) => ink(p.data, i)).sort((x, y) => x - y); return a[Math.floor(a.length * 0.97)] ?? 0; }

/** Efface la pièce dorée à côté de l'or : elle ressemble à un 9. Les chiffres sont presque blancs, elle est nettement colorée. */
export function dropCoin(p: Pixels): Pixels {
  const { width: w, height: h } = p, data = new Uint8Array(p.data), tint = (i: number) => Math.max(data[i]!, data[i + 1]!, data[i + 2]!) - Math.min(data[i]!, data[i + 1]!, data[i + 2]!);
  let last = -1;
  for (let x = 0; x < w; x++) { let n = 0; for (let y = 0; y < h; y++) { const i = (y * w + x) * 4; if (Math.max(data[i]!, data[i + 1]!, data[i + 2]!) > 130 && tint(i) > 48) n++; } if (n >= 3 && (last < 0 || x - last <= 4)) last = x; }
  // La pièce est à gauche des chiffres : on noircit tout jusqu'à son bord droit.
  if (last >= 0) for (let y = 0; y < h; y++) for (let x = 0; x <= Math.min(w - 1, last + 1); x++) { const i = (y * w + x) * 4; data[i] = data[i + 1] = data[i + 2] = 20; }
  return { data, width: w, height: h };
}

/** `bgr` : octets rangés bleu, vert, rouge, comme dans les captures d'Electron. */
export interface Pixels { data: Uint8Array | Uint8ClampedArray; width: number; height: number; bgr?: boolean }

/** Le texte du jeu est presque blanc, les fonds sont colorés : la plus faible des trois couleurs les sépare le mieux. */
const ink = (d: Pixels["data"], i: number) => Math.min(d[i * 4]!, d[i * 4 + 1]!, d[i * 4 + 2]!);

/** Écart entre pixels clairs et sombres : une case vide est presque uniforme. */
export function contrast(p: Pixels): number {
  const h = new Array<number>(256).fill(0), n = p.width * p.height;
  for (let i = 0; i < n; i++) h[ink(p.data, i)]!++;
  const at = (q: number) => { let s = 0; for (let v = 0; v < 256; v++) { s += h[v]!; if (s >= q * n) return v; } return 255; };
  return at(0.99) - at(0.3);
}

/**
 * Ne garde que les traits fins plus clairs que ce qui les entoure : les lettres. Le panneau de traits est transparent et
 * certaines arènes sont très claires, donc un seuil unique pour tout l'extrait ne sépare pas le texte gris du décor.
 */
export function strokes(p: Pixels, k = 1): Pixels {
  const { width: W, height: H, data: d } = p, r = Math.max(2, Math.round(3 * k)), g = new Float32Array(W * H), out = new Uint8Array(W * H * 4);
  for (let i = 0; i < W * H; i++) g[i] = (ink(d, i) + (d[i * 4]! + 2 * d[i * 4 + 1]! + d[i * 4 + 2]!) / 4) / 2;
  const pass = (a: Float32Array, dx: number, dy: number, low: boolean) => {
    const o = new Float32Array(W * H);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { let v = a[y * W + x]!; for (let j = -r; j <= r; j++) { const q = a[Math.min(H - 1, Math.max(0, y + j * dy)) * W + Math.min(W - 1, Math.max(0, x + j * dx))]!; if (low ? q < v : q > v) v = q; } o[y * W + x] = v; }
    return o;
  };
  const back = pass(pass(pass(pass(g, 1, 0, true), 0, 1, true), 1, 0, false), 0, 1, false);
  for (let i = 0; i < W * H; i++) { out[i * 4] = out[i * 4 + 1] = out[i * 4 + 2] = Math.min(255, Math.max(0, (g[i]! - back[i]!) * 2.5)); out[i * 4 + 3] = 255; }
  return { data: out, width: W, height: H };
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

const HEX = Array.from({ length: 6 }, (_, i) => [Math.cos(Math.PI / 2 + (Math.PI / 3) * i), -Math.sin(Math.PI / 2 + (Math.PI / 3) * i)] as const);
const EDGE = HEX.flatMap((a, i) => { const b = HEX[(i + 1) % 6]!; return Array.from({ length: 7 }, (_, j) => { const t = 0.12 + (0.76 * j) / 6; return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t] as const; }); });
/** Clarté en un point quelconque de l'extrait. */
const lum = (p: Pixels) => {
  const { data: d, width: W, height: H } = p, r = p.bgr ? 2 : 0;
  const at = (x: number, y: number) => { const o = (Math.min(H - 1, Math.max(0, y)) * W + Math.min(W - 1, Math.max(0, x))) * 4; return d[o + r]! * 0.299 + d[o + 1]! * 0.587 + d[o + 2 - r]! * 0.114; };
  return (x: number, y: number) => { const i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j; return at(i, j) * (1 - a) * (1 - b) + at(i + 1, j) * a * (1 - b) + at(i, j + 1) * (1 - a) * b + at(i + 1, j + 1) * a * b; };
};
/** Présence d'un hexagone au centre de l'extrait, de 0 à 1 : un bord clair entouré d'un contour noir, sur tout le tour. */
export function hexagon(p: Pixels): number {
  const k = p.width / 56, L = lum(p); let best = 0;
  for (let dx = -2; dx <= 2; dx++) for (let dy = -2; dy <= 2; dy++) for (const R of [16, 17, 18]) {
    const cx = p.width / 2 + dx * k, cy = p.height / 2 + dy * k; let n = 0;
    for (const [ex, ey] of EDGE) { const inn = L(cx + ex * R * k, cy + ey * R * k), out = L(cx + ex * (R + 4) * k, cy + ey * (R + 4) * k); if (out < 45 && inn > out * 1.25 + 8) n++; }
    best = Math.max(best, n / EDGE.length); if (best === 1) return 1;
  }
  return best;
}

const SPAN = Array.from({ length: 20 }, (_, i) => (i - 9.5) * 1.15), INNER = SPAN.flatMap((y) => SPAN.map((x) => [x, y] as const)).filter(([x, y]) => Math.abs(x) <= 12 && Math.abs(y) + Math.abs(x) * 0.55 <= 13.5);
/** Dessin de l'icône d'un trait. Son fond est opaque : clair si le trait est actif, presque noir sinon, quelle que soit l'arène. */
export function traitIcon(p: Pixels): { active: boolean; v: Float32Array } {
  const k = p.width / 56, L = lum(p), cx = p.width / 2, cy = p.height / 2, v = Float32Array.from(INNER, ([x, y]) => L(cx + x * k, cy + y * k));
  const ring = Array.from({ length: 24 }, (_, i) => L(cx + 14.5 * k * Math.cos((i * Math.PI) / 12), cy + 14.5 * k * Math.sin((i * Math.PI) / 12))).sort((a, b) => a - b);
  const m = v.reduce((s, x) => s + x, 0) / v.length; let n = 0; for (let i = 0; i < v.length; i++) { v[i]! -= m; n += v[i]! ** 2; }
  n = Math.sqrt(n) || 1; for (let i = 0; i < v.length; i++) v[i]! /= n;
  return { active: ring[12]! > 62, v };
}
/** Ressemblance de deux icônes : 1 si identiques. */
export const alike = (a: Float32Array, b: Float32Array): number => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; };
/**
 * Nombre d'un trait grisé, écrit « 1 / 3 ». Les chiffres sont minuscules, mais sous le premier palier il y a peu de choix :
 * toujours 1 si le palier est à 2. null si on ne peut pas trancher.
 */
export function idleCount(t: string, min: number | undefined): number | null {
  if (min === 2) return 1;
  const c = /^[^0-9lI|\[!]*([0-9lI|\[!])/.exec(t)?.[1], n = c === undefined ? NaN : /[lI|\[!]/.test(c) ? 1 : Number(c);
  return n >= 1 && n < (min ?? 6) ? n : null;
}
/** « 2+ » sous la dernière ligne : autant de traits que le panneau n'a pas la place de montrer. */
export const parseMore = (t: string): number => { const n = Number(/([1-9])\s*[+t]/.exec(t.replace(/^[lI|]/, "1"))?.[1] ?? 0); return n; };
