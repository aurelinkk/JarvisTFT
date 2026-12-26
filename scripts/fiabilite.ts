/**
 * Mesure du classement sur de vraies fréquences MetaTFT.
 * Pour chaque compo, on connaît les boards de début les plus joués et le nombre de parties qui ont fini
 * sur cette compo. On cache un cinquième des boards, on apprend sur le reste, puis on demande au moteur
 * de retrouver la compo finale à partir du board caché (complet, puis amputé de champions).
 */
import { readFileSync } from "node:fs";
import type { Comp, Meta } from "../src/core/types";
import { emptyState } from "../src/core/types";
import { buildModel, rankComps, WEIGHTS } from "../src/core/score";
const meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8"));
const FOLDS = 5;
const traitsOf = (units: string[]) => { const n: Record<string, number> = {}; for (const u of units) for (const t of meta.units[u]?.traits ?? []) n[t] = (n[t] ?? 0) + 1; return n; };
const run = (level: string, round: string, keep: number, w = WEIGHTS, onlyTraits = false, both = false) => {
  const hit = { 1: 0, 3: 0, 5: 0, 10: 0 } as Record<number, number>; let n = 0, tests = 0;
  const pop = [...meta.comps].sort((a, b) => b.count - a.count).map((c) => c.id), base = { 1: 0, 5: 0 } as Record<number, number>;
  // Un même board peut mener à plusieurs compos : le cacher partout, sinon le test triche.
  const foldOf = (units: string[]) => [...units.join("&")].reduce((h, ch) => (h * 31 + ch.charCodeAt(0)) >>> 0, 7) % FOLDS;
  for (let f = 0; f < FOLDS; f++) {
    const train: Comp[] = meta.comps.map((c) => ({ ...c, early: Object.fromEntries(Object.entries(c.early).map(([l, b]) => [l, b.filter((x) => foldOf(x.units) !== f)])) }));
    const model = buildModel(train), m = { ...meta, comps: train };
    for (const c of meta.comps) for (const b of (c.early[level] ?? []).filter((x) => foldOf(x.units) === f)) {
      const st = { ...emptyState(), round, level: Number(level), owned: onlyTraits ? {} : Object.fromEntries(b.units.slice(0, keep).map((u) => [u, 1])), traits: onlyTraits || both ? traitsOf(b.units) : {} };
      const pos = rankComps(st, m, model, w).findIndex((r) => r.comp.id === c.id) + 1;
      n += b.count; tests++;
      for (const k of [1, 3, 5, 10]) if (pos <= k) hit[k]! += b.count;
      for (const k of [1, 5]) if (pop.indexOf(c.id) < k) base[k]! += b.count;
    }
  }
  const p = (x: number) => `${((100 * x) / n).toFixed(0).padStart(3)} %`;
  return `1er ${p(hit[1]!)} | top 3 ${p(hit[3]!)} | top 5 ${p(hit[5]!)} | top 10 ${p(hit[10]!)}   (sans lire la partie : 1er ${p(base[1]!)}, top 5 ${p(base[5]!)})   ${tests} boards, ${n.toLocaleString("fr-FR")} parties`;
};
console.log(`${meta.set}, ${meta.comps.length} compos. La compo finale est-elle dans le haut du classement ?`);
console.log("niveau 4, 2 champions connus :", run("4", "2-1", 2));
console.log("niveau 4, board complet      :", run("4", "2-3", 4));
console.log("niveau 5, board complet      :", run("5", "3-1", 5));
console.log("niveau 6, board complet      :", run("6", "3-2", 6));
console.log("niveau 6, traits lus seuls   :", run("6", "3-2", 6, WEIGHTS, true));
console.log("niveau 4, traits + champions :", run("4", "2-3", 4, WEIGHTS, false, true));
console.log("niveau 5, traits + champions :", run("5", "3-1", 5, WEIGHTS, false, true));
console.log("niveau 6, traits + champions :", run("6", "3-2", 6, WEIGHTS, false, true));
if (process.env.POIDS) for (const mw of [0, 0.75, 1.5, 3]) console.log("poids méta", mw, run("5", "3-1", 5, { ...WEIGHTS, meta: mw }));
