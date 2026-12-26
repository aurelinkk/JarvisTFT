import type { Comp, GameState, Meta } from "./types";
import { roundIndex } from "./rules";

export interface Ranked {
  comp: Comp;
  score: number;
  /** Champions de la compo que tu possèdes, et ceux présents en boutique. */
  have: string[];
  inShop: string[];
  missing: string[];
  /** Objets clés faisables tout de suite avec tes composants, ou déjà faits. */
  itemsReady: { unit: string; item: string }[];
  itemsTotal: number;
  augments: string[];
}
export interface Weights { units: number; items: number; augments: number; meta: number; traits: number }
export const WEIGHTS: Weights = { units: 1, items: 0.6, augments: 0.7, meta: 3, traits: 0.6 };

/** Fréquence de chaque champion dans une compo : début de partie d'un côté, board final de l'autre. */
export interface Model { early: Map<string, Map<string, number>>; late: Map<string, Map<string, number>>; earlyAll: Map<string, number>; lateAll: Map<string, number>; traitAll: Map<string, number> }
export function buildModel(comps: Comp[]): Model {
  const early: Model["early"] = new Map(), late: Model["late"] = new Map();
  const earlyAll = new Map<string, number>(), lateAll = new Map<string, number>();
  const total = comps.reduce((s, c) => s + c.count, 0) || 1;
  const traitAll = new Map<string, number>();
  for (const c of comps) for (const t of new Set(c.traits.map((x) => x.id))) traitAll.set(t, (traitAll.get(t) ?? 0) + c.count / total);
  for (const c of comps) {
    const e = new Map<string, number>(), l = new Map<string, number>();
    let n = 0;
    for (const [lvl, boards] of Object.entries(c.early)) {
      if (Number(lvl) > 6) continue;
      for (const b of boards) { n += b.count; for (const u of b.units) e.set(u, (e.get(u) ?? 0) + b.count); }
    }
    for (const [u, k] of e) e.set(u, k / (n || 1));
    for (const u of c.units) l.set(u.id, u.presence);
    early.set(c.id, e); late.set(c.id, l);
    for (const [u, p] of e) earlyAll.set(u, (earlyAll.get(u) ?? 0) + (p * c.count) / total);
    for (const [u, p] of l) lateAll.set(u, (lateAll.get(u) ?? 0) + (p * c.count) / total);
  }
  return { early, late, earlyAll, lateAll, traitAll };
}

/** Poids du board final face au board de début : 0 en stage 1-2, 1 à partir du 4-5. */
export const lateness = (round: string) => Math.min(1, Math.max(0, (roundIndex(round) - 21) / 24));
const EPS = 0.03;
const lift = (p: number, all: number) => Math.max(-1.5, Math.min(3, Math.log((p + EPS) / (all + EPS))));

/** Objets clés d'une compo : le build le plus joué de chaque porteur, porteur principal d'abord. */
export function keyItems(comp: Comp): { unit: string; item: string }[] {
  const seen = new Set<string>(), out: { unit: string; item: string }[] = [];
  for (const u of comp.units.filter((u) => u.carry >= 0.4)) {
    const b = comp.builds.find((b) => b.unit === u.id);
    if (!b || seen.has(u.id)) continue;
    seen.add(u.id);
    for (const item of b.items) out.push({ unit: u.id, item });
    if (seen.size === 3) break;
  }
  return out;
}
export function readyItems(comp: Comp, st: GameState, meta: Meta): { unit: string; item: string }[] {
  // Un objet radieux remplit le même rôle que sa version normale.
  const done = st.items.map((i) => (meta.items[i.replace(/_?Radiant$/, "")] ? i.replace(/_?Radiant$/, "") : i)), parts = [...st.components], out: { unit: string; item: string }[] = [];
  const take = (a: string[], x: string) => { const i = a.indexOf(x); if (i < 0) return false; a.splice(i, 1); return true; };
  for (const k of keyItems(comp)) {
    if (take(done, k.item)) { out.push(k); continue; }
    const r = meta.items[k.item]?.recipe ?? [];
    if (r.length !== 2) continue;
    if (!take(parts, r[0]!)) continue;
    if (take(parts, r[1]!)) out.push(k); else parts.push(r[0]!);
  }
  return out;
}

export function rankComps(st: GameState, meta: Meta, model: Model, w: Weights = WEIGHTS): Ranked[] {
  const t = lateness(st.round), shop = new Map<string, number>();
  for (const u of st.shop) if (u) shop.set(u, (shop.get(u) ?? 0) + 1);
  const seen = [...new Set([...Object.keys(st.owned).filter((u) => st.owned[u]! > 0), ...shop.keys()])];
  const ranked = meta.comps.map((comp): Ranked => {
    const e = model.early.get(comp.id)!, l = model.late.get(comp.id)!;
    let units = 0;
    for (const u of seen) {
      const owned = st.owned[u] ?? 0, copies = owned + 0.6 * (shop.get(u) ?? 0);
      const strength = Math.min(2.2, 0.55 + 0.25 * copies);
      units += strength * ((1 - t) * lift(e.get(u) ?? 0, model.earlyAll.get(u) ?? 0) + (0.35 + 0.65 * t) * lift(l.get(u) ?? 0, model.lateAll.get(u) ?? 0));
      // Plusieurs exemplaires d'un porteur que la compo monte 3 étoiles : vrai signal d'engagement.
      const cu = comp.units.find((x) => x.id === u);
      if (cu && cu.star >= 3) units += 1.2 * cu.carry * Math.min(1, copies / 6);
    }
    const ready = readyItems(comp, st, meta), total = keyItems(comp).length;
    const traits = new Set(comp.traits.map((x) => x.id));
    // Traits actifs lus à l'écran : moins utiles à mesure que les champions sont connus un par un.
    let read = 0;
    for (const [id, n] of Object.entries(st.traits)) read += Math.min(n, 5) / 2 * Math.log(((traits.has(id) ? 0.85 : 0.12)) / ((model.traitAll.get(id) ?? 0) + 0.08));
    read /= 1 + Object.keys(st.owned).length / 6;
    const augments = st.augments.filter((a) => meta.augments[a]?.traits.some((x) => traits.has(x)));
    const avg = (comp.avg * comp.count + 4.5 * 5000) / (comp.count + 5000);
    return {
      comp, score: w.units * units + w.traits * read + w.items * ready.length + w.augments * augments.length + w.meta * (4.5 - avg),
      have: comp.units.filter((u) => (st.owned[u.id] ?? 0) > 0).map((u) => u.id),
      inShop: comp.units.filter((u) => shop.has(u.id)).map((u) => u.id),
      missing: comp.units.filter((u) => !(st.owned[u.id] ?? 0)).map((u) => u.id),
      itemsReady: ready, itemsTotal: total, augments,
    };
  });
  return ranked.sort((a, b) => b.score - a.score);
}
