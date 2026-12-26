import type { Meta } from "./types";

/** Une barre de vie du terrain : étoiles lues à gauche de la barre, objets en dessous. */
export interface Piece { star: number; items: string[] }
/** Probabilité de 1, 2 et 3 étoiles selon le coût, au début puis à la fin de la partie. */
const EARLY = [[0.45, 0.54, 0.01], [0.65, 0.34, 0.01], [0.85, 0.14, 0.01], [0.97, 0.02, 0.01], [0.98, 0.01, 0.01]];
const LATE = [[0.15, 0.5, 0.35], [0.15, 0.55, 0.3], [0.2, 0.65, 0.15], [0.45, 0.53, 0.02], [0.75, 0.24, 0.01]];

/** Ce qu'on sait de chaque champion dans les compos proches : étoiles visées, objets portés. */
export interface Habits { star: Map<string, number[]>; carry: Map<string, number>; items: Map<string, Map<string, number>> }
/** `near` : poids de chaque compo, plus fort si elle ressemble à la partie. */
export function habits(meta: Meta, near: (comp: string) => number): Habits {
  const h: Habits = { star: new Map(), carry: new Map(), items: new Map() }, seen = new Map<string, number>();
  for (const c of meta.comps) {
    const w = near(c.id) * Math.sqrt(c.count); if (!w) continue;
    for (const u of c.units) {
      const k = w * u.presence, s = h.star.get(u.id) ?? [0, 0, 0]; s[Math.min(3, Math.max(1, u.star)) - 1]! += k; h.star.set(u.id, s);
      seen.set(u.id, (seen.get(u.id) ?? 0) + k); h.carry.set(u.id, (h.carry.get(u.id) ?? 0) + k * u.carry);
    }
    for (const b of c.builds) { const m = h.items.get(b.unit) ?? new Map<string, number>(), k = (w * b.count) / c.count; m.set("", (m.get("") ?? 0) + k); for (const i of new Set(b.items)) m.set(i, (m.get(i) ?? 0) + k); h.items.set(b.unit, m); }
  }
  for (const [u, n] of seen) { h.carry.set(u, h.carry.get(u)! / n); h.star.set(u, h.star.get(u)!.map((x) => x / n)); }
  return h;
}

/** Vraisemblance qu'une barre soit ce champion. */
function likely(p: Piece, id: string, meta: Meta, h: Habits, late: number, owned: number): number {
  const cost = Math.min(5, meta.units[id]!.cost) - 1, s = Math.min(3, p.star) - 1, goal = h.star.get(id);
  let w = (1 - late) * EARLY[cost]![s]! + late * LATE[cost]![s]!;
  if (goal) w *= 1 + 3 * late * goal[s]!;
  // Achats déjà vus : ils donnent un nombre d'étoiles au moins probable.
  if (owned) w *= p.star === (owned >= 9 ? 3 : owned >= 3 ? 2 : 1) ? 6 : 1;
  const carry = Math.min(0.95, Math.max(0.05, h.carry.get(id) ?? 0.15)), f = h.items.get(id), all = f?.get("") ?? 0;
  if (!p.items.length) return w * (1 - 0.8 * carry);
  w *= carry; for (const i of new Set(p.items.map((x) => x.replace(/_?Radiant$/, "")))) w *= 0.05 + (all ? (f!.get(i) ?? 0) / all : 0);
  return w;
}

/** Vraisemblance de ces barres pour cette équipe, toutes répartitions confondues. null si les tailles diffèrent. */
export function fitTeam(pieces: Piece[], team: string[], meta: Meta, h: Habits, late: number, owned: Record<string, number> = {}): number | null {
  const n = team.length; if (pieces.length !== n || n > 11) return null;
  let cur = new Map<number, number>([[0, 1]]);
  for (const p of pieces) { const w = team.map((u) => likely(p, u, meta, h, late, owned[u] ?? 0)), next = new Map<number, number>(); for (const [m, v] of cur) for (let u = 0; u < n; u++) if (!(m & (1 << u))) next.set(m | (1 << u), (next.get(m | (1 << u)) ?? 0) + v * w[u]!); cur = next; }
  return cur.get((1 << n) - 1) ?? 0;
}

/**
 * Répartit les barres entre les champions du terrain : chacun a exactement une barre. Renvoie, pour chaque champion, la
 * probabilité de chaque nombre d'étoiles, en tenant compte de toutes les répartitions possibles.
 */
export function assignStars(pieces: Piece[], team: string[], meta: Meta, h: Habits, late: number, owned: Record<string, number> = {}): Map<string, number[]> | null {
  const n = team.length; if (pieces.length !== n || n > 12) return null;
  const W = pieces.map((p) => team.map((u) => likely(p, u, meta, h, late, owned[u] ?? 0))), full = 1 << n;
  // Somme sur toutes les répartitions, par sous-ensembles : `fwd` pour les premières barres, `bwd` pour les dernières.
  const fwd = new Float64Array(full), bwd = new Float64Array(full), bits = (m: number) => { let c = 0; while (m) { m &= m - 1; c++; } return c; };
  fwd[0] = 1; for (let m = 0; m < full; m++) { const i = bits(m); if (fwd[m] && i < n) for (let u = 0; u < n; u++) if (!(m & (1 << u))) fwd[m | (1 << u)]! += fwd[m]! * W[i]![u]!; }
  bwd[full - 1] = 1; for (let m = full - 2; m >= 0; m--) { const i = bits(m); let s = 0; for (let u = 0; u < n; u++) if (!(m & (1 << u))) s += W[i]![u]! * bwd[m | (1 << u)]!; bwd[m] = s; }
  const total = bwd[0]!; if (!total) return null;
  const out = new Map(team.map((u) => [u, [0, 0, 0]]));
  for (let m = 0; m < full; m++) { const i = bits(m); if (i >= n || !fwd[m]) continue; for (let u = 0; u < n; u++) if (!(m & (1 << u))) out.get(team[u]!)![Math.min(3, pieces[i]!.star) - 1]! += (fwd[m]! * W[i]![u]! * bwd[m | (1 << u)]!) / total; }
  return out;
}
