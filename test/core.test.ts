import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { checkMeta, localize } from "../src/core/meta";
import { computeLive, planFor, usualLevel } from "../src/core/live";
import { buildModel, keyItems, rankComps, readyItems } from "../src/core/score";
import { hitChance, interest, SHOP_ODDS, starOf } from "../src/core/rules";
import { parseTrait } from "../src/core/scan";
import { matchUnit, plain, search } from "../src/core/names";
import { Tracker, type Frame } from "../src/core/tracker";
import { analyse, logRound, trends, type GameLog } from "../src/core/report";
import { Session } from "../src/core/session";
import { emptyState, type GameState, type Meta } from "../src/core/types";

const meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8"));
const model = buildModel(meta.comps);
const id = (name: string) => Object.values(meta.units).find((u) => u.name === name)!.id;
const state = (s: Partial<GameState>): GameState => ({ ...emptyState(), ...s });

describe("données", () => {
  it("sont complètes et cohérentes", () => {
    expect(checkMeta(meta)).toEqual([]);
    for (const c of meta.comps) {
      for (const u of c.units) expect(meta.units[u.id], `${c.name}: ${u.id}`).toBeDefined();
      for (const b of c.builds) for (const i of b.items) expect(meta.items[i], i).toBeDefined();
    }
  });
  it("refusent un téléchargement tronqué", () => expect(checkMeta({ ...meta, comps: meta.comps.slice(0, 5) }).length).toBeGreaterThan(0));
  it("n'ont qu'un identifiant par nom de champion", () => {
    const n = Object.values(meta.units).map((u) => u.name);
    expect(new Set(n).size).toBe(n.length);
  });
});

describe("langue du jeu", () => {
  const en = localize(meta, "en"), named = (m: Meta, k: string) => m.comps.find((c) => c.label.includes(k))!.name;
  it("affiche les noms du client anglais, et revient au français", () => {
    expect(named(meta, "DA_OceanSong19")).toMatch(/Fête à la piscine/); expect(named(en, "DA_OceanSong19")).toMatch(/Beach Pop/);
    expect(localize(en, "fr").comps.map((c) => c.name)).toEqual(meta.comps.map((c) => c.name));
  });
  it("lit et cherche dans les deux langues", () => {
    for (const m of [meta, en]) { expect(matchUnit("Nunu & Willump", m)).toBe(id("Nunu et Willump")); expect(parseTrait("Beach Pop", m)).toBe("DA_OceanSong19"); expect(parseTrait("Fête à la piscine", m)).toBe("DA_OceanSong19"); }
    expect(search("infinity edge", Object.values(meta.items))[0]!.id).toBe("DA_InfinityEdge");
  });
});

describe("règles", () => {
  it("chaque ligne d'odds fait 100", () => { for (const r of Object.values(SHOP_ODDS)) expect(r.reduce((a, b) => a + b)).toBe(100); });
  it("intérêts et étoiles", () => {
    expect([0, 9, 10, 49, 50, 90].map(interest)).toEqual([0, 0, 1, 4, 5, 5]);
    expect([0, 1, 2, 3, 8, 9].map(starOf)).toEqual([0, 1, 1, 2, 2, 3]);
  });
  it("la chance de toucher colle à une simulation", () => {
    const u = meta.units[id("Viego")]!, exact = hitChance(u, 7, 30, 1, 0, meta.units)!;
    const pool = 18, same = Object.values(meta.units).filter((x) => x.cost === 3).length;
    let hits = 0; const N = 60000; let seed = 42;
    const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 2 ** 32);
    for (let i = 0; i < N; i++) for (let s = 0; s < 75; s++) if (rnd() < 0.43 && rnd() < pool / (same * pool)) { hits++; break; }
    expect(Math.abs(exact - hits / N)).toBeLessThan(0.02);
  });
  it("monte avec l'or, vaut 0 quand le champion n'est pas dans les odds", () => {
    const u = meta.units[id("Viego")]!;
    expect(hitChance(u, 7, 50, 1, 0, meta.units)!).toBeGreaterThan(hitChance(u, 7, 10, 1, 0, meta.units)!);
    expect(hitChance(u, 3, 50, 1, 0, meta.units)).toBe(0);
  });
});

describe("classement en direct", () => {
  it("3 Viego en boutique au 2-1 : signal fort et compos Viego qui remontent", () => {
    const v = id("Viego"), st = state({ round: "2-1", level: 4, gold: 10, shop: [v, v, id("Jax"), v, id("Kayn")] });
    const live = computeLive(st, meta, model);
    expect(live.signals[0]!.level).toBe("fort");
    expect(live.signals[0]!.text).toMatch(/Viego 2★ possible : 3 en boutique, 9 or/);
    const rank = (r: typeof live.ranked) => r.findIndex((x) => x.comp.units.some((u) => u.id === v && (u.carry >= 0.4 || u.star >= 3)));
    expect(rank(live.ranked)).toBeLessThan(5);
  });
  it("signale quand l'or manque", () => {
    const v = id("Viego");
    expect(computeLive(state({ round: "2-1", level: 4, gold: 5, shop: [v, v, v, null, null] }), meta, model).signals[0]!.text).toContain("tu as 5");
  });
  it("un drop de Malzahar fait remonter ses compos", () => {
    const m = id("Malzahar"), base = state({ round: "2-1", level: 4, owned: { [id("Jax")]: 1, [id("Kennen")]: 1 } });
    const users = meta.comps.filter((c) => c.units.some((u) => u.id === m)).map((c) => c.id);
    expect(users.length).toBeGreaterThan(0);
    const mean = (st: GameState) => { const r = rankComps(st, meta, model); return users.reduce((s, c) => s + r.findIndex((x) => x.comp.id === c), 0) / users.length; };
    expect(mean({ ...base, owned: { ...base.owned, [m]: 1 } })).toBeLessThan(mean(base));
  });
  it("les traits lus à l'écran suffisent à orienter une partie prise en route", () => {
    const r = rankComps(state({ round: "4-6", level: 8, traits: { DA_Pentakill19: 5, DA_Juggernaut19: 2 } }), meta, model);
    expect(r[0]!.comp.traits.some((t) => t.id === "DA_Pentakill19")).toBe(true);
  });
  it("classe toutes les compos, sans exception", () => expect(rankComps(state({}), meta, model)).toHaveLength(meta.comps.length));
  it("les composants comptent sans être utilisés deux fois", () => {
    const c = meta.comps.find((c) => keyItems(c).length >= 3)!, k = keyItems(c)[0]!, r = meta.items[k.item]!.recipe;
    expect(readyItems(c, state({ components: [...r] }), meta)).toHaveLength(1);
    expect(readyItems(c, state({ components: [r[0]!] }), meta)).toHaveLength(0);
  });
  it("un augment de trait favorise les compos de ce trait", () => {
    const a = Object.values(meta.augments).find((a) => a.traits.some((t) => meta.comps.some((c) => c.traits.some((x) => x.id === t))))!;
    const score = (st: GameState) => Object.fromEntries(rankComps(st, meta, model).map((r) => [r.comp.id, r.score]));
    const c = meta.comps.find((c) => c.traits.some((x) => a.traits.includes(x.id)))!;
    expect(score(state({ augments: [a.id] }))[c.id]!).toBeGreaterThan(score(state({}))[c.id]!);
  });
  it("ne donne aucune statistique d'augment", () => { for (const a of Object.values(meta.augments)) expect(Object.keys(a).sort()).toEqual(["alt", "id", "name", "traits"]); });
  it("le plan suit le round", () => {
    const c = meta.comps.find((c) => c.style === "Fast 8")!;
    expect(usualLevel(c, "2-1") ?? 0).toBeLessThan(usualLevel(c, "5-1")!);
    expect(planFor(c, state({ round: "3-2", level: 6 }), meta).nextLevel!.level).toBeGreaterThan(6);
  });
});

describe("lecture des noms", () => {
  it("retrouve tous les champions, même sans accents ni apostrophes", () => { for (const u of Object.values(meta.units)) { expect(matchUnit(u.name, meta)).toBe(u.id); expect(matchUnit(plain(u.name), meta)).toBe(u.id); } });
  it("tolère une faute, refuse le bruit", () => {
    expect(matchUnit("Mordekaisar", meta)).toBe(id("Mordekaiser"));
    for (const t of ["", "x", "4", "|||", "Acheter", "Zzzzz"]) expect(matchUnit(t, meta)).toBeNull();
  });
  it("recherche", () => expect(search("malz", Object.values(meta.units))[0]!.name).toBe("Malzahar"));
});

describe("suivi des achats", () => {
  const v = id("Viego"), j = id("Jax"), k = id("Kayn");
  const run = (st: GameState, ...frames: Partial<Frame>[]) => { const t = new Tracker(meta); return frames.map((f) => { const x: Frame = { round: st.round, level: st.level, gold: null, shop: null, ...f }; t.apply(st, x); return t.apply(st, x); }); };
  it("compte un achat quand la case se vide et que l'or baisse", () => {
    const st = state({ round: "2-1", level: 4, gold: 10, shop: [v, v, j, v, k] });
    run(st, { gold: 7, shop: [null, v, j, v, k] }, { gold: 1, shop: [null, null, j, null, k] });
    expect(st.owned[v]).toBe(3);
  });
  it("ne compte rien si l'or n'a pas bougé ou n'est pas lu", () => {
    const st = state({ round: "2-1", level: 4, gold: 10, shop: [v, v, j, v, k] });
    run(st, { gold: 10, shop: [null, v, j, v, k] }, { gold: null, shop: [null, v, j, v, k] });
    expect(st.owned).toEqual({}); expect(st.shop[0]).toBe(v);
  });
  it("retient dès la première lecture un achat dont l'or tombe juste, même suivi d'un roll", () => {
    const st = state({ round: "4-2", level: 8, gold: 50, shop: [v, j, k, j, k] }), t = new Tracker(meta);
    t.apply(st, { round: "4-2", level: 8, gold: 47, shop: [null, j, k, j, k] });
    t.apply(st, { round: "4-2", level: 8, gold: 45, shop: [k, k, j, v, j] });
    expect(st.owned).toEqual({ [v]: 1 }); expect(st.shop[3]).toBe(v);
  });
  it("garde une case connue quand sa lecture échoue", () => {
    const st = state({ round: "2-1", level: 4, gold: 10, shop: [v, v, j, v, k] });
    run(st, { gold: 10, shop: ["?", v, j, v, k] }); expect(st.shop[0]).toBe(v); expect(st.owned).toEqual({});
  });
  it("ne prend pas un roll pour un achat", () => {
    const st = state({ round: "2-2", level: 4, gold: 10, shop: [v, v, j, v, k] });
    expect(run(st, { gold: 8, shop: [k, j, k, null, j] })[0]!.rerolled).toBe(true);
    expect(st.owned).toEqual({});
  });
  it("ignore une lecture isolée et un round aberrant", () => {
    const st = state({ round: "3-2", level: 6, gold: 30 }), t = new Tracker(meta);
    t.apply(st, { round: "3-3", level: 6, gold: 30, shop: null }); expect(st.round).toBe("3-2");
    run(st, { round: "9-9" }); expect(st.round).toBe("3-2");
  });
  it("rejoint une partie déjà commencée", () => {
    const st = state({}); run(st, { round: "4-6", level: 8, gold: 40, shop: [v, j, k, j, k] });
    expect([st.round, st.level, st.gold]).toEqual(["4-6", 8, 40]);
  });
  it("se recale quand la lecture a été coupée longtemps", () => {
    const st = state({ round: "2-1", level: 4, gold: 10, owned: { [v]: 3 } }); run(st, { round: "5-2", level: 8 }); expect(st.round).toBe("2-1");
    const t = new Tracker(meta), f: Frame = { round: "5-2", level: 8, gold: 30, shop: null }; for (let i = 0; i < 5; i++) t.apply(st, f);
    expect([st.round, st.level]).toEqual(["5-2", 8]); expect(st.owned[v]).toBe(3);
  });
  it("ne retient pas les traits d'un board adverse regardé un instant", () => {
    const st = state({ round: "3-2", level: 6 }), t = new Tracker(meta), f = (traits: Record<string, number>): Frame => ({ round: "3-2", level: 6, gold: 10, shop: null, traits });
    for (let i = 0; i < 4; i++) t.apply(st, f({ DA_Pentakill19: 3 })); expect(st.traits).toEqual({ DA_Pentakill19: 3 });
    t.apply(st, f({ DA_KDA19: 5 })); t.apply(st, f({ DA_Pentakill19: 3 })); expect(st.traits).toEqual({ DA_Pentakill19: 3 });
  });
  it("garde un trait raté une fois à cause du décor", () => {
    const st = state({ round: "3-2", level: 6 }), t = new Tracker(meta), f = (traits: Record<string, number>): Frame => ({ round: "3-2", level: 6, gold: 10, shop: null, traits }), all = { DA_Pentakill19: 3, DA_Jazz19: 2 };
    for (const x of [all, all, all, all, { DA_Pentakill19: 3 }]) t.apply(st, f(x)); expect(st.traits).toEqual(all);
    for (let i = 0; i < 4; i++) t.apply(st, f({ DA_KDA19: 5 })); expect(st.traits).toEqual({ DA_KDA19: 5 });
  });
  it("compte l'achat quand la case vide est illisible mais que l'or baisse du bon prix", () => {
    const st = state({ round: "2-1", level: 4, gold: 10, shop: [v, j, k, j, k] }); run(st, { round: "2-1", level: 4, gold: 10 - meta.units[v]!.cost, shop: ["?", j, k, j, k] });
    expect(st.owned[v]).toBe(1); expect(st.shop[0]).toBeNull();
    run(st, { shop: ["?", "?", k, j, k] }); expect(st.owned[j]).toBeUndefined();
  });
  it("ignore un or aberrant, lu sur une fenêtre posée par-dessus", () => {
    const st = state({ round: "6-2", level: 8, gold: 13 }); for (let i = 0; i < 5; i++) run(st, { round: "6-2", level: 8, gold: 121 }); expect(st.gold).toBe(13);
  });
  it("dit quand le board est inconnu", () => {
    expect(computeLive(state({ round: "6-1", level: 8 }), meta, model).known).toBe(false); expect(computeLive(state({ traits: { DA_Jazz19: 2 } }), meta, model).known).toBe(true);
  });
  it("les traits de la vraie partie au 6-2 mènent à Beach Pop · Ashe · Annie", () => {
    const r = rankComps(state({ round: "6-2", level: 8, traits: { DA_Juggernaut19: 4, DA_OceanSong19: 4, DA_Choreographer19: 2, DA_Swiftstriker19: 2, DA_Arcanist19: 2 } }), meta, model);
    expect(r[0]!.comp.label).toEqual(expect.arrayContaining(["DA_OceanSong19", "DA_Annie19"]));
  });
  it("retrouve le bon niveau si la partie suivante a commencé sans qu'il soit lisible", () => {
    const st = state({ round: "6-2", level: 8, gold: 13, owned: { [v]: 3 } }), t = new Tracker(meta), f = (level: number | null, round = "1-1"): Frame => ({ round, level, gold: 0, shop: null });
    t.apply(st, f(null)); t.apply(st, f(null)); expect([st.round, st.level]).toEqual(["1-1", 1]);
    const s2 = state({ round: "3-2", level: 8 }); for (let i = 0; i < 4; i++) t.apply(s2, f(5, "3-2")); expect(s2.level).toBe(8);
    for (let i = 0; i < 8; i++) t.apply(s2, f(5, "3-2")); expect(s2.level).toBe(5);
  });
  it("repart de zéro à la partie suivante", () => {
    const st = state({ round: "6-2", level: 9, gold: 3, owned: { [v]: 9 }, pinned: "x" });
    run(st, { round: "1-1", level: 1, gold: 0 }); expect(st.owned).toEqual({}); expect(st.level).toBe(1); expect(st.pinned).toBeNull();
  });
});

describe("partie complète", () => {
  const v = id("Viego");
  it("enregistre, analyse et repart à zéro", () => {
    let now = 1000; const s = new Session(meta, [], () => now++);
    for (const [round, level, gold] of [["2-1", 4, 10], ["3-2", 6, 30], ["4-1", 7, 50]] as const) s.command({ type: "set", round, level, gold });
    s.command({ type: "shop", slot: 0, id: v }); s.command({ type: "buy", slot: 0 });
    expect(s.state.owned[v]).toBe(1); expect(s.state.gold).toBe(47);
    s.command({ type: "pin", id: meta.comps[0]!.id }); s.command({ type: "endGame", placement: 3 });
    expect(s.games[0]!.placement).toBe(3); expect(s.games[0]!.finalComp).toBe(meta.comps[0]!.id); expect(s.state.owned).toEqual({});
    expect(s.history().games[0]!.findings[0]!.kind).toBe("bien");
  });
  it("enregistre aussi la partie quand la suivante commence toute seule", () => {
    const s = new Session(meta); for (const round of ["2-1", "3-1", "4-1"]) s.command({ type: "set", round, level: 6, gold: 20 });
    const f = { round: "1-1", level: 1, gold: 0, shop: null }; s.frame(f); s.frame(f);
    expect(s.games).toHaveLength(1); expect(s.games[0]!.rounds).toHaveLength(3); expect(s.state.round).toBe("1-1");
  });
  it("ignore les identifiants inconnus", () => { const s = new Session(meta); s.command({ type: "own", id: "__proto__", delta: 1 }); s.command({ type: "shop", slot: 0, id: "x" }); expect(s.state.shop[0]).toBeNull(); });
});

describe("analyse d'après-partie", () => {
  const v = id("Viego"), comp = meta.comps.find((c) => c.units.some((u) => u.id === v))!;
  const log = (): GameLog => ({ id: "a", startedAt: 0, endedAt: 1, set: meta.set, placement: 6, finalComp: comp.id, rounds: [] });
  it("repère l'étoile manquée, le retard de niveau et l'or restant", () => {
    const l = log(), ev = { bought: [], rerolled: false, top: comp.id };
    logRound(l, state({ round: "2-1", level: 4, gold: 12, shop: [v, v, v, null, null] }), ev);
    for (const r of ["3-2", "3-5", "4-2", "4-5", "5-1"]) logRound(l, state({ round: r, level: 4, gold: 40 }), ev);
    const t = analyse(l, meta).map((f) => `${f.title} ${f.detail}`).join("\n");
    expect(t).toMatch(/3 Viego au 2-1 \(étoile manquée\)/); expect(t).toMatch(/En retard de niveau/); expect(t).toMatch(/finie avec 40 or/);
  });
  it("ne reproche pas un champion acheté", () => {
    const l = log(); const st = state({ round: "2-1", level: 4, gold: 12, shop: [v, null, null, null, null] });
    logRound(l, st, { bought: [], rerolled: false, top: null });
    logRound(l, state({ round: "2-1", level: 4, gold: 9, owned: { [v]: 1 } }), { bought: [v], rerolled: false, top: null });
    expect(analyse(l, meta).some((f) => f.title.includes("laissée"))).toBe(false);
  });
  it("résume plusieurs parties", () => { const t = trends([log(), { ...log(), placement: 2 }], meta); expect(t.avg).toBe(4); expect(t.top4).toBe(0.5); expect(t.byComp[0]!.games).toBe(2); });
  it("une partie vide ne casse rien", () => expect(analyse({ ...log(), rounds: [] }, meta)).toEqual([]));
});
