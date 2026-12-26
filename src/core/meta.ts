import type { Augment, Board, Comp, Item, Lang, Meta, Trait, Unit } from "./types";

const API = "https://api-hc.metatft.com/tft-comps-api";
const LOOKUPS = "https://data.metatft.com/lookups";
type Any = any;
const list = (x: Any): Any[] => (Array.isArray(x) ? x : Object.values(x ?? {}));
/** Entités qui ont un coût mais n'apparaissent jamais en boutique. */
const NOT_BUYABLE = /BaronNashor(19)?_|Tibbers|BlueGolem|Dummy|GoldenEgg/;

/** Regroupe les variantes d'un même champion (« Akali », « Nidalee » en forme de puma…) sous un seul identifiant. */
export function canonicalUnits(raw: Any, en: Map<string, string>): { units: Record<string, Unit>; canon: Record<string, string> } {
  const units: Record<string, Unit> = {}, canon: Record<string, string> = {}, byName = new Map<string, string>();
  const all = list(raw.units).filter((u) => u.name && u.cost > 0 && !NOT_BUYABLE.test(u.apiName));
  all.sort((a, b) => Number(b.apiName.startsWith("DA_")) - Number(a.apiName.startsWith("DA_")));
  for (const u of all) {
    const id = byName.get(u.name) ?? u.apiName;
    canon[u.apiName] = id;
    if (byName.has(u.name)) {
      const traits = units[id]!.traits;
      for (const t of u.traitApiNames ?? []) if (!traits.includes(t)) traits.push(t);
      continue;
    }
    byName.set(u.name, id);
    units[id] = { id, name: u.name, alt: en.get(id) ?? u.name, cost: u.cost, traits: [...(u.traitApiNames ?? [])] };
  }
  return { units, canon };
}

/** Affiche les noms dans la langue du jeu. */
export function localize(m: Meta, lang: Lang): Meta {
  if (m.lang === lang) return m;
  const swap = <T extends { name: string; alt: string }>(r: Record<string, T>) => Object.fromEntries(Object.entries(r).map(([k, x]) => [k, { ...x, name: x.alt, alt: x.name }]));
  const out: Meta = { ...m, lang, units: swap(m.units), items: swap(m.items), augments: swap(m.augments), traits: swap(m.traits) };
  out.comps = m.comps.map((c) => ({ ...c, name: compName(c.label, out) }));
  return out;
}
const compName = (label: string[], m: Pick<Meta, "traits" | "units">) => [...new Set(label.map((x) => m.traits[x]?.name ?? m.units[x]?.name).filter(Boolean))].join(" · ");

export function buildMeta(lookup: Any, lookupEn: Any, compsData: Any, details: Record<string, Any>, now: number): Meta {
  const en = new Map<string, string>();
  for (const k of ["units", "items", "augments", "traits"]) for (const x of list(lookupEn[k])) if (x.name) en.set(x.apiName, x.name);
  const { units, canon } = canonicalUnits(lookup, en);
  const items: Record<string, Item> = {};
  for (const i of list(lookup.items)) if (i.name && i.name !== "") items[i.apiName] = { id: i.apiName, name: i.name, alt: en.get(i.apiName) ?? i.name, recipe: i.composition ?? [] };
  const augments: Record<string, Augment> = {};
  for (const a of list(lookup.augments)) if (a.name) augments[a.apiName] = { id: a.apiName, name: a.name, alt: en.get(a.apiName) ?? a.name, traits: a.associatedTraits ?? [] };
  const traits: Record<string, Trait> = {};
  const said = new Map(list(lookupEn.traits).map((t) => [t.apiName, `${t.desc ?? ""} ${t.postTierDesc ?? ""}`]));
  for (const t of list(lookup.traits)) if (t.name) {
    // Un palier à 1 n'est sûr que pour les traits propres à un champion ; ailleurs c'est une variante cachée.
    const tiers = list(t.effects).map((e) => Number(e.minUnits)).filter((n) => n > (t.type === "unique" ? 0 : 1)), min = tiers.length ? Math.min(...tiers) : undefined;
    traits[t.apiName] = { id: t.apiName, name: t.name, alt: en.get(t.apiName) ?? t.name, ...(min ? { min } : {}), ...(/each game a different/i.test(said.get(t.apiName) ?? "") ? { varies: true } : {}) };
  }

  const ids = (s: string, sep: RegExp) => [...new Set(s.split(sep).map((x) => canon[x.trim()]).filter((x): x is string => !!x))];
  const boards = (raw: Any, key: string, max: number): Record<string, Board[]> => {
    const out: Record<string, Board[]> = {};
    for (const [lvl, rows] of Object.entries(raw ?? {})) {
      const merged = new Map<string, Board>();
      for (const r of rows as Any[]) {
        const u = ids(r[key], /&/).sort();
        if (u.length === 0) continue;
        const k = u.join("&"), old = merged.get(k);
        if (old) { old.avg = (old.avg * old.count + r.avg * r.count) / (old.count + r.count); old.count += r.count; }
        else merged.set(k, { units: u, avg: r.avg, count: r.count });
      }
      const kept = [...merged.values()].sort((a, b) => b.count - a.count).slice(0, max);
      if (kept.length) out[lvl] = kept.map((b) => ({ ...b, avg: round(b.avg, 3) }));
    }
    return out;
  };

  const comps: Comp[] = [];
  const data = compsData.results.data;
  for (const [id, c] of Object.entries<Any>(data.cluster_details)) {
    const d = details[id]?.results;
    if (!d || !c.overall?.count) continue;
    const main = new Set(ids(c.units_string, /,/));
    const stats = new Map<string, { carry: number; star: number; presence: number }>();
    for (const s of d.unit_stats ?? []) {
      const u = canon[s.unit];
      if (!u || stats.has(u)) continue;
      const tier = [...(s.tiers ?? [])].sort((a, b) => b.count - a.count)[0]?.tier ?? 1;
      stats.set(u, { carry: round(s.num_items?.find((n: Any) => n.num_items === 3)?.pcnt ?? 0, 3), star: tier, presence: round(Math.min(1, s.pcnt ?? 0), 3) });
    }
    const compUnits = [...new Set([...main, ...[...stats].filter(([, s]) => s.presence >= 0.4).map(([u]) => u)])]
      .map((u) => ({ id: u, ...(stats.get(u) ?? { carry: 0, star: 2, presence: 0.5 }) }))
      .sort((a, b) => b.carry * b.presence - a.carry * a.presence || b.presence - a.presence);

    const perUnit = new Map<string, number>();
    const builds: Comp["builds"] = [];
    for (const b of [...(d.builds ?? [])].filter((b) => b.num_items === 3).sort((a, b) => b.count - a.count)) {
      const u = canon[b.unit];
      if (!u || (perUnit.get(u) ?? 0) >= 2) continue;
      perUnit.set(u, (perUnit.get(u) ?? 0) + 1);
      builds.push({ unit: u, items: b.buildName, count: b.count, avg: b.avg });
      if (builds.length >= 10) break;
    }
    const rollCounts = Object.entries<Any>(d.rerolls ?? {}).filter(([l]) => Number(l) >= 3).map(([l, r]) => [l, Math.max(0, r.rerolls)] as const);
    const totalRolls = rollCounts.reduce((s, [, n]) => s + n, 0) || 1;
    const cells: Record<string, number> = {};
    for (const [u, p] of Object.entries<Any>(d.positioning?.units ?? {})) {
      const top = [...(p.positions ?? [])].sort((a, b) => b.count - a.count)[0];
      if (top && canon[u]) cells[canon[u]!] ??= Number(String(top.cell).replace("cell_", ""));
    }
    const label = (c.name_string as string).split(",").map((s) => s.trim()).map((s) => (traits[s] ? s : canon[s] ?? "")).filter(Boolean);
    if (!label.length) label.push(...compUnits.slice(0, 2).map((u) => u.id));
    comps.push({
      id, name: compName(label, { traits, units }), label,
      style: styleName(c.levelling), avg: c.overall.avg, count: c.overall.count, trend: c.diff_place ?? 0,
      units: compUnits,
      traits: (c.traits_string as string).split(",").map((t) => /^(.*)_(\d+)$/.exec(t.trim())).filter((m) => !!m).map((m) => ({ id: m![1]!, tier: Number(m![2]) })),
      builds, early: boards(d.early_options, "unit_list", 8), boards: boards(d.options, "units_list", 3),
      levels: (d.levels ?? []).filter((l: Any) => l.stage && l.level >= 4).map((l: Any) => ({ level: l.level, round: `${l.stage}-${l.round}` })),
      rolls: Object.fromEntries(rollCounts.map(([l, n]) => [l, round(n / totalRolls, 3)])), cells,
    });
  }
  comps.sort((a, b) => a.avg - b.avg);
  return { format: 3, lang: "fr", set: data.tft_set, updatedAt: compsData.updated ?? now, fetchedAt: now, units, items, augments, traits, comps };
}
const styleName = (s: string | undefined) => { const m = /^lvl (\d+)$/.exec(s ?? ""); return m ? `Reroll niv. ${m[1]}` : s ?? "Standard"; };
const round = (x: number, n: number) => Math.round(x * 10 ** n) / 10 ** n;

/** Refuse un téléchargement incomplet ou incohérent plutôt que d'écraser de bonnes données. */
export function checkMeta(m: Meta): string[] {
  const pb: string[] = [];
  if (m.comps.length < 15) pb.push(`seulement ${m.comps.length} compos`);
  if (Object.keys(m.units).length < 40) pb.push(`seulement ${Object.keys(m.units).length} champions`);
  if (m.comps.some((c) => !(c.avg >= 1 && c.avg <= 8))) pb.push("placement moyen hors de 1-8");
  const n = m.comps.reduce((s, c) => s + c.count, 0), avg = m.comps.reduce((s, c) => s + c.avg * c.count, 0) / (n || 1);
  if (Math.abs(avg - 4.5) > 0.2) pb.push(`moyenne générale ${avg.toFixed(2)} au lieu d'environ 4,50`);
  if (m.comps.filter((c) => c.units.length < 4).length > m.comps.length / 10) pb.push("compos sans champions");
  return pb;
}

export async function fetchMeta(get: (url: string) => Promise<Any>, now = Date.now(), onProgress?: (done: number, total: number) => void): Promise<Meta> {
  const comps = await get(`${API}/comps_data`);
  const data = comps?.results?.data;
  if (!data?.cluster_details) throw new Error("Format MetaTFT inattendu : liste des compos absente");
  const [lookup, lookupEn] = await Promise.all(["fr_fr", "en_us"].map((l) => get(`${LOOKUPS}/${data.tft_set}_latest_${l}.json`)));
  const ids = Object.keys(data.cluster_details), details: Record<string, Any> = {};
  let next = 0, done = 0, failed = 0;
  await Promise.all(Array.from({ length: 4 }, async () => {
    while (next < ids.length) {
      const id = ids[next++]!;
      try { details[id] = await get(`${API}/comp_details?comp=${id}&cluster_id=${data.cluster_id}`); } catch { failed++; }
      onProgress?.(++done, ids.length);
    }
  }));
  if (failed > ids.length / 5) throw new Error(`${failed} compos sur ${ids.length} n'ont pas pu être téléchargées`);
  const meta = buildMeta(lookup, lookupEn, comps, details, now);
  const pb = checkMeta(meta);
  if (pb.length) throw new Error(`Données refusées : ${pb.join(", ")}`);
  return meta;
}
