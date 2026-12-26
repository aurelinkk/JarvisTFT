import type { Pixels } from "./scan";
import type { Piece } from "./stars";

/** Icônes de référence : SIDE x SIDE pixels RVB, en base64. */
export const SIDE = 20;
export interface IconFile { set: string; icons: Record<string, string> }
/** Les consommables (démonteur, duplicateur...) sont reconnus pour être ignorés : leur nom commence par ce signe. */
export const IGNORED = "~";
export interface Match { id: string; score: number }
/** Score à partir duquel un objet est reconnu. Sur de vraies captures : 0,77 et plus pour un objet, 0,52 au plus pour le décor. */
const SURE = 0.66;

/** Pixels comparés. `board` : sans le compteur affiché en bas de certains objets. `bench` : sans l'étiquette de quantité en haut à gauche. */
const MASKS = { board: (x: number, y: number) => !(y >= 12 && x > 4 && x < 16), bench: (x: number, y: number) => !(y < 10 && x < 10) };
type Mask = keyof typeof MASKS;
const cells = (m: Mask) => { const out: number[] = []; for (let y = 1; y < SIDE - 1; y++) for (let x = 1; x < SIDE - 1; x++) if (MASKS[m](x, y)) out.push(y * SIDE + x); return out; };
const CELLS = { board: cells("board"), bench: cells("bench") };

/** Vecteur centré couleur par couleur, de longueur 1 : insensible à la luminosité et au contraste. */
function vector(rgb: ArrayLike<number>, list: number[]): Float32Array {
  const n = list.length, v = new Float32Array(n * 3); let norm = 0;
  for (let c = 0; c < 3; c++) { let mean = 0; for (const i of list) mean += rgb[i * 3 + c]!; mean /= n; for (let k = 0; k < n; k++) { const d = rgb[list[k]! * 3 + c]! - mean; v[c * n + k] = d; norm += d * d; } }
  norm = Math.sqrt(norm) || 1; for (let i = 0; i < v.length; i++) v[i]! /= norm;
  return v;
}
/** Réduit un rectangle de l'image à SIDE x SIDE en faisant la moyenne des pixels couverts. */
function shrink(p: Pixels, x: number, y: number, w: number, h: number): Float32Array {
  const out = new Float32Array(SIDE * SIDE * 3), r = p.bgr ? 2 : 0, sx = w / SIDE, sy = h / SIDE;
  for (let j = 0; j < SIDE; j++) for (let i = 0; i < SIDE; i++) {
    const x0 = x + i * sx, y0 = y + j * sy, x1 = x0 + sx, y1 = y0 + sy; let R = 0, G = 0, B = 0, W = 0;
    for (let yy = Math.floor(y0); yy < y1; yy++) { if (yy < 0 || yy >= p.height) continue; const fy = Math.min(yy + 1, y1) - Math.max(yy, y0);
      for (let xx = Math.floor(x0); xx < x1; xx++) { if (xx < 0 || xx >= p.width) continue; const f = fy * (Math.min(xx + 1, x1) - Math.max(xx, x0)), o = (yy * p.width + xx) * 4; R += p.data[o + r]! * f; G += p.data[o + 1]! * f; B += p.data[o + 2 - r]! * f; W += f; } }
    const o = (j * SIDE + i) * 3; W ||= 1; out[o] = R / W; out[o + 1] = G / W; out[o + 2] = B / W;
  }
  return out;
}
const dot = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!; return s; };

export class Icons {
  private refs: { id: string; board: Float32Array; bench: Float32Array }[] = [];
  /** `learned` : icônes nommées par le joueur, comme les emblèmes absents des fichiers publics. */
  constructor(file: IconFile, learned: Record<string, string> = {}) { for (const [id, b] of [...Object.entries(file.icons), ...Object.entries(learned)]) this.add(id, b); }
  add(id: string, b64: string) {
    const rgb = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)); if (rgb.length !== SIDE * SIDE * 3) return;
    this.refs = [...this.refs.filter((r) => r.id !== id || id.startsWith(IGNORED)), { id, board: vector(rgb, CELLS.board), bench: vector(rgb, CELLS.bench) }];
  }
  get known(): Set<string> { return new Set(this.refs.map((r) => r.id)); }
  /** Icône la plus proche du carré de côté `w`, à deux pixels près. */
  best(p: Pixels, x: number, y: number, w: number, mask: Mask): Match {
    const at = (dx: number, dy: number) => vector(shrink(p, x + dx, y + dy, w, w), CELLS[mask]), step = Math.max(1, w / 23);
    const c = at(0, 0), first = this.refs.map((r) => ({ r, s: dot(c, r[mask]) })).sort((a, b) => b.s - a.s).slice(0, 8);
    let id = first[0]?.r.id ?? "", score = first[0]?.s ?? 0;
    if (score < 0.3) return { id, score };
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { if (!dx && !dy) continue; const v = at(dx * step, dy * step); for (const { r } of first) { const s = dot(v, r[mask]); if (s > score) { score = s; id = r.id; } } }
    return { id, score };
  }
}
/** Icône réduite, prête à être apprise ou affichée. */
const thumb = (p: Pixels, x: number, y: number, w: number) => btoa(String.fromCharCode(...Uint8Array.from(shrink(p, x, y, w, w), Math.round)));

export interface Bar { x: number; y: number; w: number }
const lum = (p: Pixels, x: number, y: number) => { x = Math.round(x); y = Math.round(y); if (x < 0 || y < 0 || x >= p.width || y >= p.height) return 255; const o = (y * p.width + x) * 4; return Math.max(p.data[o]!, p.data[o + 1]!, p.data[o + 2]!); };
/** Barres de vie : quatre lignes de vert vif (rouge pour l'adversaire) dans un cadre sombre, sur 62 pixels quand la vie est pleine. `k` : échelle de l'interface. */
export function healthBars(p: Pixels, k: number, enemy = false): Bar[] {
  const { width: W, height: H, data: d } = p, open: (Bar & { last: number; rows: number })[] = [];
  const c = enemy ? (p.bgr ? 2 : 0) : 1, a1 = enemy ? 1 : 0, a2 = enemy ? 2 - c : 2, on = (o: number) => d[o + c]! > 140 && d[o + c]! - Math.max(d[o + a1]!, d[o + a2]!) > 90;
  const min = (enemy ? 30 : 8) * k, gap = Math.ceil(3 * k), hop = Math.max(2, Math.floor(4 * k));
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x += hop) {
    if (!on((y * W + x) * 4)) continue;
    let a = x, b = x, miss = 0;
    // Les graduations de la barre coupent le vert : on les enjambe des deux côtés.
    for (let q = x - 1, m = 0; q >= 0 && m <= gap; q--) if (on((y * W + q) * 4)) { a = q; m = 0; } else m++;
    for (let q = x + 1; q < W && miss <= gap; q++) if (on((y * W + q) * 4)) { b = q; miss = 0; } else miss++;
    const w = b - a + 1; x = b + 1;
    if (w < min) continue;
    const old = open.find((o) => y - o.last <= 2 && Math.abs(o.x - a) <= 2);
    if (old) { old.last = y; old.rows++; old.w = Math.max(old.w, w); } else open.push({ x: a, y, w, last: y, rows: 1 });
  }
  const dark = (o: Bar, y: number) => { let n = 0; for (let i = 0; i < 10; i++) if (lum(p, o.x + (3 + 6 * i) * k, y) < (o.w < 57 * k ? 55 : 75)) n++; return n >= 9; };
  // La vie perdue laisse une bande noire : sans elle, c'est un effet vert du décor.
  const rest = (o: Bar) => { for (let x = o.w + 3 * k; x < 59 * k; x += 4 * k) if (lum(p, o.x + x, o.y + 2 * k) > 60) return false; return true; };
  return open.filter((o) => o.rows >= 2.5 * k && o.rows <= 6 * k + 1 && o.w <= 66 * k && rest(o) && [1, 2, 3].some((i) => dark(o, o.y - i)) && [1, 2, 3].some((i) => dark(o, o.last + i))).map(({ x, y, w }) => ({ x, y, w }));
}
/** Une case d'objet a un cadre noir sur ses quatre côtés. */
function framed(p: Pixels, x: number, y: number, w: number): boolean {
  const side = (f: (t: number, d: number) => number) => [-2, -1, 0, 1, 2].some((d) => { let n = 0; for (let i = 1; i <= 8; i++) if (f((i / 9) * w, d) < 50) n++; return n >= 7; });
  return side((t, d) => lum(p, x + t, y + d)) && side((t, d) => lum(p, x + d, y + t)) && side((t, d) => lum(p, x + w + d, y + t));
}

/** Une case lue. `id` null : objet présent mais inconnu, dont `rgb` est l'icône. */
export interface Slot { id: string | null; score: number; rgb?: string }
/** Objets d'un champion, ou d'une case du banc, avec leur place en pixels dans l'extrait lu. */
export interface Strip { x: number; y: number; w: number; h: number; slots: Slot[] }
/** `partial` : des champions ont pu échapper à la lecture, une absence ne prouve rien. */
export interface BoardRead { strips: Strip[]; partial: boolean; /** Champions posés, puis nombre de champions au banc. */ pieces: Piece[]; bench: number }
/** Étoiles, d'après la couleur du repère à gauche de la barre : bronze, argent ou or. */
export function starColor(p: Pixels, b: Bar, k: number): number {
  const px: number[][] = [], r = p.bgr ? 2 : 0;
  for (let y = Math.round(b.y); y < b.y + 4 * k; y++) for (let x = Math.round(b.x - 7 * k); x < b.x - 3 * k; x++) { if (x < 0 || y >= p.height) continue; const o = (y * p.width + x) * 4; px.push([p.data[o + r]!, p.data[o + 1]!, p.data[o + 2 - r]!]); }
  const top = px.sort((a, c) => c[0]! + c[1]! + c[2]! - a[0]! - a[1]! - a[2]!).slice(0, Math.max(3, Math.round(px.length / 3))), m = [0, 1, 2].map((c) => top.reduce((s, q) => s + q[c]!, 0) / (top.length || 1));
  return m[2]! > m[0]! ? 2 : m[1]! / (m[0]! || 1) > 0.88 ? 3 : 1;
}
/** Hauteur, dans l'extrait du terrain, sous laquelle une barre est celle d'un champion au banc. */
const BENCH_Y = 598;

/** Objets portés. null pendant un combat : des champions morts donneraient un inventaire incomplet. */
export function readBoard(p: Pixels, k: number, icons: Icons): BoardRead | null {
  const bars = healthBars(p, k), hurt = bars.filter((b) => b.w < 57 * k).length, strips: Strip[] = [], pieces: Piece[] = []; let bench = 0;
  if (!bars.length || hurt >= 2) return null;
  for (const b of bars) {
    const slots: Slot[] = [], w = 23 * k, y = b.y + 12 * k;
    for (let i = 0; i < 3; i++) {
      const x = b.x + (-9.5 + 25.4 * i) * k, m = icons.best(p, x, y, w, "board");
      if (m.score >= SURE) slots.push(m); else if (framed(p, x, y, w)) slots.push({ id: null, score: m.score, rgb: thumb(p, x, y, w) }); else break;
    }
    if (b.y > BENCH_Y * k) bench++; else pieces.push({ star: starColor(p, b, k), items: slots.map((s) => s.id ?? "?") });
    if (slots.length) strips.push({ x: b.x - 11 * k, y: y - 2 * k, w: 79 * k, h: 27 * k, slots });
  }
  return { strips, pieces, bench, partial: hurt > 0 || healthBars(p, k, true).length > 0 };
}
/** Une case du banc d'objets. null si elle est vide. */
export function readBench(p: Pixels, icons: Icons): Slot | null {
  let sum = 0, n = 0; for (let j = 3; j <= 7; j++) for (let i = 3; i <= 7; i++) { sum += lum(p, (i / 10) * p.width, (j / 10) * p.height); n++; }
  if (sum / n < 22) return null;
  const m = icons.best(p, 0, 0, p.width, "bench");
  return m.score >= SURE ? m : { id: null, score: m.score, rgb: thumb(p, 0, 0, p.width) };
}

/** Ce que le joueur possède d'après l'écran. `unknown` : icônes à nommer. */
export interface Inventory { items: string[]; parts: string[]; unknown: string[]; partial: boolean }
export function inventory(board: BoardRead, bench: (Slot | null)[]): Inventory {
  const out: Inventory = { items: [], parts: [], unknown: [], partial: board.partial };
  const add = (s: Slot) => { if (!s.id) out.unknown.push(s.rgb!); else if (!s.id.startsWith(IGNORED)) (s.id.startsWith("DA_Component_") ? out.parts : out.items).push(s.id); };
  // Les Gants du voleur ajoutent deux objets au hasard, qui ne t'appartiennent pas.
  for (const { slots } of board.strips) (slots.some((s) => s.id?.startsWith("DA_ThiefsGloves")) ? slots.slice(0, 1) : slots).forEach(add);
  for (const s of bench) if (s) add(s);
  return out;
}
