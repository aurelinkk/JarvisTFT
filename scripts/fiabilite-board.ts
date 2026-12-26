/** Mesure la déduction des champions à partir des seuls traits, sur les boards publiés par MetaTFT. La compo testée est retirée du modèle. */
import { readFileSync } from "node:fs";
import { deduce } from "../src/core/board";
import { SHOP_ODDS } from "../src/core/rules";
import { buildModel } from "../src/core/score";
import { sureAt } from "../src/core/team";
import type { Meta } from "../src/core/types";
const meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8")); let seed = 5; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const cases = meta.comps.flatMap((c) => [[c.early, 0], [c.boards, 1]].flatMap(([b, late]) => Object.entries(b as typeof c.boards).flatMap(([lvl, list]) => list.slice(0, 3).map((x) => ({ comp: c, lvl: Number(lvl), late: late as number, units: x.units })))));
/** Champions qu'un autre peut remplacer sans changer les traits, ou en ne changeant qu'un trait : Taric et Zac, Lillia et Leona. */
const near = (a: string[], b: string[]) => a.every((t) => b.includes(t)) && b.length - a.length <= 1, all = Object.values(meta.units).filter((u) => u.traits.length);
const twins = new Set(all.filter((u) => all.some((x) => x !== u && (near(u.traits, x.traits) || near(x.traits, u.traits)))).map((u) => u.id));
const collab = Object.values(meta.traits).find((t) => t.varies)?.id, first = (t: string) => meta.traits[t]!.min ?? 3;
const run = (name: string, f: { more?: boolean; miss?: boolean; rows?: boolean; size?: boolean; own?: number; random?: boolean }) => {
  const by: Record<string, number[]> = {}, tw = [0, 0, 0]; let ms = 0, max = 0;
  for (const k of f.random ? random : cases) {
    if ((!f.random && rnd() > 0.35) || k.units.some((u) => !meta.units[u])) continue;
    const traits: Record<string, number> = {}; for (const u of new Set(k.units)) for (const t of meta.units[u]!.traits) traits[t] = (traits[t] ?? 0) + 1;
    // Collab tombe au hasard sur un ou deux champions, puis le panneau n'affiche que neuf lignes : les actifs, puis les plus avancés.
    if (f.more && collab) traits[collab] = 1 + Math.floor(rnd() * 2);
    let over = 0; if (f.more) { const on = Object.keys(traits).filter((t) => traits[t]! >= first(t)), off = Object.keys(traits).filter((t) => !on.includes(t)).sort((a, b) => traits[b]! / first(b) - traits[a]! / first(a) || meta.traits[a]!.alt.localeCompare(meta.traits[b]!.alt)); for (const t of [...on, ...off].slice(9)) { delete traits[t]; over++; } }
    const before = Object.keys(traits).length;
    if (f.miss) { const ones = Object.keys(traits).filter((t) => traits[t] === 1); if (ones.length) delete traits[ones[Math.floor(rnd() * ones.length)]!]; }
    const m = { ...meta, comps: meta.comps.filter((c) => c !== k.comp) }, owned = Object.fromEntries(k.units.filter(() => rnd() < (f.own ?? 0)).map((u) => [u, 1]));
    const model = buildModel(m.comps), t0 = performance.now(), d = deduce({ traits, over: over > 0, hidden: f.more ? over : f.rows ? Number(!!f.miss && Object.keys(traits).length < before) : null, size: f.size === false ? null : new Set(k.units).size, level: k.lvl, owned }, m, model, k.late), dt = performance.now() - t0; ms += dt; max = Math.max(max, dt);
    const r = (by[k.lvl] ??= [0, 0, 0, 0, 0, 0]), truth = new Set(k.units), sure = d?.units.filter((u) => u.p >= sureAt(f.more ? over : null)) ?? [];
    for (const u of truth) if (twins.has(u)) tw[0]!++; for (const u of sure) if (twins.has(u.id)) { tw[1]!++; tw[2]! += Number(truth.has(u.id)); }
    r[0]!++; r[1]! += Number(d?.best.join() === [...truth].sort().join()); r[2]! += truth.size; r[3]! += sure.filter((u) => truth.has(u.id)).length; r[4]! += sure.length; r[5]! += Number(d?.exact === 1);
  }
  const tot = Object.values(by).reduce((a, r) => a.map((x, i) => x + r[i]!), [0, 0, 0, 0, 0, 0]);
  console.log(`\n${name} : ${(ms / tot[0]!).toFixed(1)} ms en moyenne, ${max.toFixed(0)} au pire`);
  for (const [l, r] of [...(process.env.DETAIL ? Object.entries(by) : []), ["tous", tot] as const]) console.log(`  niveau ${l} : ${r[0]} boards, équipe exacte ${((100 * r[1]!) / r[0]!).toFixed(0)} %, champions affichés ${((100 * r[3]!) / r[2]!).toFixed(0)} % dont justes ${((100 * r[3]!) / (r[4]! || 1)).toFixed(1)} %, solution unique ${((100 * r[5]!) / r[0]!).toFixed(0)} %`);
  console.log(`  champions à sosie : affichés ${((100 * tw[2]!) / tw[0]!).toFixed(0)} %, dont justes ${((100 * tw[2]!) / (tw[1]! || 1)).toFixed(1)} %`);
};
/** Boards improvisés : champions tirés au hasard selon les chances de boutique, avec seulement un penchant pour les traits communs. */
const random = Array.from({ length: 700 }, (_, i) => {
  const lvl = 3 + (i % 7), pool = Object.values(meta.units).filter((u) => u.cost <= 5 && u.traits.length), team: string[] = [], have = new Set<string>();
  while (team.length < lvl) {
    const w = pool.map((u) => (team.includes(u.id) ? 0 : (SHOP_ODDS[lvl]![u.cost - 1]! / pool.filter((x) => x.cost === u.cost).length) * (1 + 2 * u.traits.filter((t) => have.has(t)).length)));
    let r = rnd() * w.reduce((a, b) => a + b, 0), k = 0; while ((r -= w[k]!) > 0 && k < w.length - 1) k++;
    team.push(pool[k]!.id); for (const t of pool[k]!.traits) have.add(t);
  }
  return { comp: null as (typeof cases)[number]["comp"] | null, lvl, late: lvl >= 7 ? 1 : 0, units: team };
});
const which = process.argv[3];
if (!which || which === "a") run("Traits et taille du board", {});
if (!which || which === "b") run("Un trait inactif non lu", { miss: true });
if (!which || which === "c") run("Taille inconnue", { size: false });
if (!which || which === "d") run("La moitié des achats vus", { own: 0.5 });
if (!which || which === "e") run("Boards improvisés, aucun achat vu", { random: true });
if (!which || which === "f") run("Boards improvisés, 80 % des achats vus", { random: true, own: 0.8 });
if (!which || which === "g") run("Boards improvisés, un trait inactif non lu", { random: true, miss: true });
if (!which || which === "h") run("Boards improvisés, lignes comptées, tout est lu", { random: true, rows: true });
if (!which || which === "i") run("Boards improvisés, lignes comptées, un trait inactif non lu", { random: true, miss: true, rows: true });
if (!which || which === "j") run("Lignes comptées, un trait inactif non lu", { miss: true, rows: true });
if (!which || which === "k") run("Boards joués, Collab au hasard, neuf lignes affichées puis « N+ »", { more: true });
if (!which || which === "l") run("Boards improvisés, Collab au hasard, neuf lignes affichées puis « N+ »", { random: true, more: true });
if (!which || which === "m") run("Boards improvisés, Collab, neuf lignes, 80 % des achats vus", { random: true, more: true, own: 0.8 });
