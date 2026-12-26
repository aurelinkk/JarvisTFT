import { SHOP_ODDS } from "./rules";
import type { Model } from "./score";
import type { Meta } from "./types";

/** Équipe déduite. `p` : part de vraisemblance des équipes possibles qui contiennent ce champion. */
export interface Deduced { /** Équipes qui donnent exactement les traits lus. */ exact: number; units: { id: string; p: number }[]; /** Équipe la plus vraisemblable. */ best: string[]; /** Sa part de vraisemblance. */ p: number }
export interface Clues {
  /** Traits lus, avec leur nombre exact, actifs ou non. */
  traits: Record<string, number>;
  /** Champions comptés sur le terrain, null si inconnu. */
  size: number | null;
  /** Lignes de trait présentes mais illisibles, null ou absent si on ne sait pas. */
  hidden?: number | null;
  level: number;
  /** Champions que l'on sait posséder : achats, saisies. */
  owned?: Record<string, number>;
  /** Ce que le joueur a dit lui-même : ce champion est là, ou n'y est pas. */
  said?: Record<string, boolean>;
  /** Vraisemblance des étoiles et des objets vus sur les barres si l'équipe est celle-là. Départage les champions aux mêmes traits. */
  fit?: (team: string[]) => number | null;
  /** Traits apportés par des emblèmes possédés. */
  emblems?: string[];
}
const NODES = 60000, KEEP = 4000;

/**
 * Trouve les équipes dont les traits donnent exactement ceux du panneau. Chaque champion compte pour tous ses traits, donc
 * peu d'équipes conviennent. Une erreur est toujours envisagée, à moindre poids : sans la ligne « Manager », grisée et
 * parfois mal lue, Leona a exactement les traits de Lillia.
 * Les équipes possibles sont départagées par ce qui se joue vraiment et par les achats déjà vus.
 */
export function deduce(c: Clues, meta: Meta, model: Model, late: number): Deduced | null {
  const listed = Object.entries(c.traits).filter(([, n]) => n > 0); if (!listed.length) return null;
  const idx = new Map(listed.map(([t], i) => [t, i])), units = Object.values(meta.units).filter((u) => u.traits.length && u.traits.some((t) => idx.has(t)));
  const cand = units.map((u) => ({ id: u.id, cost: u.cost, has: u.traits.filter((t) => idx.has(t)).map((t) => idx.get(t)!), extra: u.traits.filter((t) => !idx.has(t)) }));
  // Champions dont aucun trait n'a été lu : possibles seulement si des lignes manquent.
  const loners = c.hidden ? Object.values(meta.units).filter((u) => u.traits.length && u.traits.length <= c.hidden! && !u.traits.some((t) => idx.has(t))).map((u) => ({ id: u.id, cost: u.cost, has: [] as number[], extra: u.traits })) : [];
  type C = (typeof cand)[number];
  const found = new Map<string, { ids: string[]; w: number; exact: boolean }>(), odds = SHOP_ODDS[Math.min(10, c.level + 1)]!; let nodes = 0;
  // Vraisemblance d'une équipe : mélange des compos connues, chances d'avoir vu ce coût à ce niveau, achats.
  const comps = meta.comps.map((x) => { const e = model.early.get(x.id)!, l = model.late.get(x.id)!; return { w: Math.sqrt(x.count), p: (u: string) => 0.02 + 0.98 * ((1 - late) * (e.get(u) ?? 0) + late * (l.get(u) ?? 0)) }; });
  const weigh = (t: C[], base: number) => {
    let mix = 0; for (const k of comps) { let p = k.w; for (const u of t) p *= k.p(u.id); mix += p; }
    let w = base * mix; for (const u of t) w *= (0.02 + (odds[u.cost - 1] ?? 1) / 100) * (c.owned?.[u.id] ? 12 : 1) * (c.said?.[u.id] === undefined ? 1 : c.said[u.id] ? 1e4 : 1e-4);
    const off = c.size !== null ? Math.abs(t.length - c.size) : 0, room = Math.max(0, t.length - c.level - 1);
    return w * 0.04 ** off * 0.1 ** room;
  };
  /** Poids d'un emblème inconnu, puis des traits absents du panneau : si on a compté les lignes, il doit en manquer juste ce nombre. */
  const EMBLEM = 0.01, missed = (n: number) => (c.hidden === null || c.hidden === undefined ? 0.05 ** n : 0.01 ** Math.abs(n - c.hidden));
  const search = (start: number[], slack: number, base: number) => {
    const rem = [...start];
    const go = (av: C[], team: C[], left: number, fault: number, alien: string[]) => {
      if (++nodes > NODES || found.size >= KEEP) return;
      let t = -1, few = Infinity;
      for (let i = 0; i < rem.length; i++) if (rem[i]! > 0) { let n = 0; for (const u of av) if (u.has.includes(i)) n++; n -= rem[i]!; if (n < few) { few = n; t = i; } }
      if (t < 0) {
        const add = (team: C[], alien: string[]) => { const ids = team.map((u) => u.id).sort(), key = ids.join(), w = weigh(team, base * fault * missed(alien.length)), old = found.get(key); if (!old || old.w < w) found.set(key, { ids, w, exact: fault === 1 && !alien.length }); };
        add(team, alien); if (alien.length < (c.hidden ?? 0)) for (const u of loners) if (u.extra.length <= left) add([...team, u], [...alien, ...u.extra]);
        return;
      }
      if (few < -left) return;
      const use = av.filter((u) => u.has.includes(t)), rest = av.filter((u) => !u.has.includes(t));
      for (const [i, u] of use.entries()) {
        const odd = u.extra.filter((x) => !alien.includes(x)); if (odd.length > left || u.has.some((x) => rem[x]! <= 0)) continue;
        for (const x of u.has) rem[x]!--;
        go([...use.slice(i + 1), ...rest], [...team, u], left - odd.length, fault, odd.length ? [...alien, ...odd] : alien);
        for (const x of u.has) rem[x]!++;
      }
      if (left > 0) { rem[t]!--; go(av, team, left - 1, fault * EMBLEM, alien); rem[t]!++; }
    };
    go(cand, [], slack, 1, []);
  };
  const counts = listed.map(([, n]) => n), emb = (c.emblems ?? []).filter((t) => idx.has(t));
  const worn = emb.reduce((a, t) => { a[idx.get(t)!]!--; return a; }, [...counts]);
  // D'abord sans aucune erreur, puis avec une : les équipes exactes sont ainsi toujours toutes examinées.
  search(counts, 0, 1); if (emb.length && worn.every((n) => n >= 0)) search(worn, 0, 1);
  nodes = 0; search(emb.length && worn.every((n) => n >= 0) ? worn : counts, Math.min(2, Math.max(1, c.hidden ?? 1)), 1);
  if (!found.size) return null;
  const all = [...found.values()].sort((a, b) => b.w - a.w);
  if (c.fit) {
    const top = all.slice(0, 60), f = top.map((x) => c.fit!(x.ids)), max = Math.max(0, ...f.map((x) => x ?? 0));
    // Équipe d'une autre taille que le nombre de barres : on ne peut pas comparer, elle garde un poids moyen.
    if (max > 0) { top.forEach((x, i) => { x.w *= f[i] === null ? 0.2 : f[i]! / max; }); all.length = top.length; all.sort((a, b) => b.w - a.w); }
  }
  const sum = all.reduce((s, x) => s + x.w, 0) || 1, by = new Map<string, number>();
  for (const x of all) for (const u of x.ids) by.set(u, (by.get(u) ?? 0) + x.w / sum);
  return { units: [...by].map(([id, p]) => ({ id, p })).sort((a, b) => b.p - a.p), best: all[0]!.ids, p: all[0]!.w / sum, exact: all.filter((x) => x.exact).length };
}
