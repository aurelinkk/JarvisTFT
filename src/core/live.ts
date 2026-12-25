import type { Comp, GameState, Meta } from "./types";
import { hitChance, interest, roundIndex, starOf } from "./rules";
import { type Model, type Ranked, rankComps } from "./score";

export interface ShopCard {
  slot: number; id: string; name: string; cost: number;
  owned: number; inShop: number;
  /** Étoiles atteintes si tu prends tous les exemplaires de la boutique. */
  makesStar: 2 | 3 | null;
  /** Compos parmi les mieux placées pour toi qui jouent ce champion. */
  topComps: string[];
  comps: number;
}
export interface Signal { level: "fort" | "utile"; text: string }
export interface PlanView {
  compId: string; name: string; style: string;
  usualLevel: number | null; nextLevel: { level: number; round: string } | null;
  mainRoll: { level: number; share: number }[];
  board: string[]; boardLevel: number | null;
  targets: { id: string; name: string; owned: number; goal: number; chance: number | null }[];
}
/** `known` : faux tant que ni tes champions ni tes traits ne sont connus. Le classement repose alors sur la boutique et la méta. */
export interface Live { known: boolean; ranked: Ranked[]; shop: ShopCard[]; signals: Signal[]; plan: PlanView | null; econ: { interest: number; toNext: number | null; rolls: number } }

const pct = (x: number) => `${Math.round(x * 100)} %`;
const num = (x: number) => x.toFixed(2).replace(".", ",");

/** Niveau habituel des joueurs de cette compo à ce round. */
export function usualLevel(comp: Comp, round: string): number | null {
  const now = roundIndex(round);
  let lvl: number | null = null;
  for (const l of comp.levels) if (roundIndex(l.round) <= now) lvl = Math.max(lvl ?? 0, l.level);
  return lvl;
}

export function planFor(comp: Comp, st: GameState, meta: Meta): PlanView {
  const now = roundIndex(st.round);
  const next = comp.levels.filter((l) => roundIndex(l.round) > now && l.level > st.level).sort((a, b) => a.level - b.level)[0] ?? null;
  const source = st.level <= 6 ? { ...comp.boards, ...comp.early } : { ...comp.early, ...comp.boards };
  const lvls = Object.keys(source).map(Number).sort((a, b) => a - b);
  const lvl = lvls.filter((l) => l <= Math.max(4, st.level)).pop() ?? lvls[0] ?? null;
  // Parmi les boards joués à ce niveau, celui qui reprend le plus de tes champions.
  const mine = (b: { units: string[] }) => b.units.filter((u) => (st.owned[u] ?? 0) > 0).length;
  const board = lvl === null ? [] : ([...source[lvl]!].sort((a, b) => mine(b) - mine(a) || b.count - a.count)[0]?.units ?? []);
  return {
    compId: comp.id, name: comp.name, style: comp.style, usualLevel: usualLevel(comp, st.round), nextLevel: next,
    mainRoll: Object.entries(comp.rolls).map(([l, share]) => ({ level: Number(l), share })).filter((r) => r.share >= 0.15).sort((a, b) => b.share - a.share),
    board, boardLevel: lvl,
    targets: comp.units.filter((u) => u.carry >= 0.4 || u.star >= 3).slice(0, 4).map((u) => {
      const unit = meta.units[u.id]!, owned = st.owned[u.id] ?? 0, goal = u.star >= 3 ? 9 : u.star >= 2 ? 3 : 1;
      return { id: u.id, name: unit.name, owned, goal, chance: owned >= goal ? null : hitChance(unit, st.level, st.gold, 1, owned, meta.units) };
    }),
  };
}

/** Tout ce que l'overlay affiche. Des faits et des options chiffrées : la décision reste au joueur. */
export function computeLive(st: GameState, meta: Meta, model: Model): Live {
  const ranked = rankComps(st, meta, model), top = ranked.slice(0, 5);
  const count = new Map<string, number>();
  for (const u of st.shop) if (u) count.set(u, (count.get(u) ?? 0) + 1);
  const shop: ShopCard[] = [];
  st.shop.forEach((id, slot) => {
    const u = id ? meta.units[id] : undefined;
    if (!u) return;
    const owned = st.owned[u.id] ?? 0, inShop = count.get(u.id)!;
    const before = starOf(owned), after = starOf(owned + inShop);
    shop.push({
      slot, id: u.id, name: u.name, cost: u.cost, owned, inShop,
      makesStar: after > before && after >= 2 ? (after as 2 | 3) : null,
      topComps: top.filter((r) => r.comp.units.some((x) => x.id === u.id)).map((r) => r.comp.name),
      comps: meta.comps.filter((c) => c.units.some((x) => x.id === u.id)).length,
    });
  });

  const signals: Signal[] = [], done = new Set<string>();
  for (const c of shop) {
    if (done.has(c.id)) continue;
    done.add(c.id);
    const price = c.cost * c.inShop, best = meta.comps.find((x) => x.units.some((u) => u.id === c.id && (u.carry >= 0.4 || u.star >= 3)));
    if (c.makesStar) {
      const role = best ? ` Champion clé de ${best.name} (moyenne ${num(best.avg)}).` : c.comps ? ` Présent dans ${c.comps} compos.` : "";
      signals.push({ level: "fort", text: `${c.name} ${c.makesStar}★ possible : ${c.inShop} en boutique${c.owned ? `, ${c.owned} chez toi` : ""}, ${price} or${st.gold < price ? ` (tu as ${st.gold})` : ""}.${role}` });
    } else if (c.owned + c.inShop >= 2 && c.topComps.length) {
      signals.push({ level: "utile", text: `Paire de ${c.name} avec cette boutique, utile dans ${c.topComps.length} de tes 5 premières compos.` });
    }
  }
  const ready = new Map<string, Set<string>>();
  for (const r of top.slice(0, 3)) for (const k of r.itemsReady) if (!st.items.includes(k.item)) ready.set(k.item, (ready.get(k.item) ?? new Set()).add(meta.units[k.unit]!.name));
  for (const [item, users] of ready) signals.push({ level: "utile", text: `${meta.items[item]?.name} faisable, objet clé de ${[...users].join(", ")}.` });
  const pinned = st.pinned ? ranked.find((r) => r.comp.id === st.pinned) : undefined;
  const target = (pinned ?? ranked[0])?.comp;
  const plan = target ? planFor(target, st, meta) : null;
  if (plan?.usualLevel && st.level && plan.usualLevel !== st.level && roundIndex(st.round) >= 21) {
    const d = st.level - plan.usualLevel;
    signals.push({ level: "utile", text: `${plan.name} : niveau ${plan.usualLevel} atteint d'habitude au ${st.round}, tu es ${d > 0 ? "en avance" : "en retard"} de ${Math.abs(d)}.` });
  }
  const main = plan?.mainRoll[0];
  if (main && main.level === st.level) signals.push({ level: "utile", text: `${pct(main.share)} des rolls de ${plan!.name} se font à ton niveau actuel.` });
  const i = interest(st.gold);
  return { known: Object.keys(st.traits).length > 0 || Object.values(st.owned).some((n) => n > 0), ranked, shop, signals: signals.sort((a, b) => Number(b.level === "fort") - Number(a.level === "fort")).slice(0, 6), plan, econ: { interest: i, toNext: i < 5 ? (i + 1) * 10 - st.gold : null, rolls: Math.floor(st.gold / 2) } };
}
