import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { deduce } from "../src/core/board";
import { Icons, readBoard } from "../src/core/icons";
import { autoZones } from "../src/core/scan";
import { buildModel, rankComps } from "../src/core/score";
import { Session } from "../src/core/session";
import { emblemTrait, readTeam, Team, type Field } from "../src/core/team";
import { emptyState, type GameState, type Meta } from "../src/core/types";
import { cropper } from "./captures/outils";
const meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8")), model = buildModel(meta.comps), icons = new Icons(JSON.parse(readFileSync("data/icones.json", "utf8")));
const unit = (n: string) => Object.values(meta.units).find((u) => u.alt === n)!.id, names = (ids: string[]) => ids.map((i) => meta.units[i]!.alt).sort();
const traitsOf = (ns: string[]) => { const n: Record<string, number> = {}; for (const u of ns) for (const t of meta.units[unit(u)]!.traits) n[t] = (n[t] ?? 0) + 1; return n; };
const REAL = ["Annie", "Ashe", "Lulu", "Syndra", "Taric", "Yorick", "Zac", "Ziggs"], state = (o: Partial<GameState>): GameState => ({ ...emptyState(), ...o });
const img = PNG.sync.read(readFileSync("test/captures/vraie-capture-objets.png")), z = autoZones(1920, 1080, 30), board = readBoard(cropper(img)(z.board), z.k, icons)!;
const at62 = () => state({ round: "6-2", level: 8, traits: traitsOf(REAL) });

describe("champions du board", () => {
  it("vraie partie au 6-2 : une seule équipe donne ces traits, et c'est la bonne", () => {
    const d = deduce({ traits: traitsOf(REAL), size: 8, level: 8 }, meta, model, 1)!; expect(names(d.best)).toEqual(REAL); expect(d.exact).toBe(1);
  });
  it("vraie partie au 6-2 : étoiles lues, champions posés séparés du banc", () => {
    expect(board.pieces.map((p) => p.star)).toEqual([3, 3, 1, 2, 2, 3, 3, 2]); expect(board.bench).toBe(4);
  });
  it("vraie partie au 6-2 : chaque champion reçoit ses étoiles, les deux cas douteux restent ouverts", () => {
    const st = at62(), t = new Team(meta, model); t.apply(st, { pieces: board.pieces, bench: 4 }); t.apply(st, { pieces: board.pieces, bench: 4 });
    expect(Object.fromEntries(st.board.map((b) => [meta.units[b.id]!.alt, b.star]))).toEqual({ Annie: 3, Ashe: 3, Lulu: 3, Syndra: 2, Taric: 3, Yorick: null, Zac: null, Ziggs: 2 });
    expect(st.owned[unit("Ashe")]).toBe(9); expect(st.owned[unit("Ziggs")]).toBe(3); expect(st.owned[unit("Yorick")]).toBe(1);
    expect(rankComps(st, meta, model)[0]!.comp.label).toEqual(expect.arrayContaining(["DA_Ashe19"]));
  });
  it("un trait inactif non lu n'empêche pas de trouver l'équipe", () => {
    const traits = traitsOf(REAL); delete traits["DA_Pentakill19"]; const d = deduce({ traits, size: 8, level: 8 }, meta, model, 1)!;
    expect(names(d.units.filter((u) => u.p >= 0.85).map((u) => u.id)).every((n) => REAL.includes(n))).toBe(true); expect(d.best.length).toBeGreaterThanOrEqual(7);
  });
  it("tient compte d'un emblème porté", () => {
    const item = Object.values(meta.items).find((i) => i.alt === "K/DA Emblem")!.id, t = emblemTrait(item, meta)!; expect(meta.traits[t]!.alt).toBe("K/DA");
    const traits = traitsOf(REAL); traits[t] = 1; expect(names(deduce({ traits, size: 8, level: 8, emblems: [t] }, meta, model, 1)!.best)).toEqual(REAL);
  });
  it("ne conclut rien tant que les traits ne sont lus qu'en partie", () => {
    const traits = { DA_Juggernaut19: 4 }; expect(readTeam(state({ round: "6-2", level: 8, traits }), board.pieces, meta, model)).toBeNull(); expect(readTeam(state({ round: "6-2", level: 8, traits }), null, meta, model)).toBeNull();
  });
  it("répond vite, même sur un board impossible", () => {
    const traits = Object.fromEntries(Object.keys(meta.traits).slice(0, 14).map((t, i) => [t, 1 + (i % 4)])), t0 = performance.now(); deduce({ traits, size: 9, level: 9 }, meta, model, 1); expect(performance.now() - t0).toBeLessThan(600);
  });
});

// Vraie partie au 2-3 : neuf lignes, « 1+ » dessous (Rock), et Collab porté par Yunara cette fois-ci.
const T23 = ["Amumu", "Ekko", "Kennen", "Olaf", "Yunara"], P23: Record<string, number> = (() => { const t = traitsOf(T23); delete t[Object.values(meta.traits).find((x) => x.alt === "Rock")!.id]; return { ...t, DA_Collab19: 1 }; })();
describe("vraie partie au 2-3", () => {
  const at = (o: Partial<GameState> = {}) => readTeam(state({ round: "2-3", level: 5, traits: P23, hidden: 1, over: true, ...o }), null, meta, model);
  it("trouve les 5 champions malgré Collab et la ligne cachée", () => { expect(names(at()!.team)).toEqual(T23); });
  it("Collab ne fait pas croire à Sona, et un champion à 5 or n'est pas inventé au niveau 4", () => {
    const pick = (...n: string[]) => Object.fromEntries(n.map((x) => [Object.values(meta.traits).find((t) => t.alt === x)!.id, 1]));
    for (const hidden of [null, 0, 3]) { const r = at({ level: 4, traits: pick("Collab", "Heartsteel", "Pentakill"), hidden, over: false }); expect(r ? names(r.team).filter((n) => ["Sona", "Aphelios", "Mordekaiser"].includes(n)) : []).toEqual([]); }
  });
});

describe("champions aux mêmes traits", () => {
  const p = (star: number, ...items: string[]) => ({ star, items }), of = (ns: string[], miss?: string) => { const t = traitsOf(ns); if (miss) delete t[Object.values(meta.traits).find((x) => x.alt === miss)!.id]; return t; };
  const read = (ns: string[], pieces: ReturnType<typeof p>[] | null, o: Partial<GameState> = {}, miss?: string) => { const r = readTeam(state({ round: "4-2", level: ns.length, traits: of(ns, miss), ...o }), pieces, meta, model)!; return { best: names(r.deduced.best), sure: names(r.team), maybe: names(r.deduced.units.filter((u) => u.p < 0.85 && u.p >= 0.1).map((u) => u.id)) }; };
  const KDA = ["Neeko", "Evelynn", "Gragas", "Kai'Sa", "Akali"];
  it("Leona se distingue de Lillia par sa ligne Manager", () => {
    expect(read([...KDA, "Leona"], null).best).toContain("Leona"); expect(read([...KDA, "Lillia"], null).best).toContain("Lillia"); expect(read([...KDA, "Lillia"], null).sure).not.toContain("Leona");
  });
  it("sans la ligne Manager, les étoiles départagent, et le doute est montré plutôt que caché", () => {
    const six = [1, 2, 3, 4, 5].map(() => p(2)), three = read([...KDA, "Lillia"], [...six, p(3)]); expect(three.best).toContain("Lillia"); expect(three.sure).not.toContain("Leona");
    const lost = read([...KDA, "Leona"], [...six, p(1)], { hidden: 1 }, "Manager"); expect(lost.sure).not.toContain("Lillia"); expect(lost.best).toContain("Leona");
    // Toutes les lignes sont lues et Manager n'y est pas : c'est bien Lillia.
    const full = read([...KDA, "Lillia"], [...six, p(1)], { hidden: 0 }); expect(full.sure).toContain("Lillia"); expect(full.maybe).toEqual([]);
  });
  it("Taric et Zac ont exactement les mêmes traits : l'achat vu ou le choix du joueur tranche", () => {
    const base = ["Ashe", "Syndra", "Graves", "Gragas", "Yorick"], x = (o: string[]) => read([...base, "Zac"], null, { owned: Object.fromEntries(o.map((n) => [unit(n), 1])) });
    expect(x(["Zac"]).best).toContain("Zac"); expect(x(["Taric"]).best).toContain("Taric");
    const s = new Session(meta), none = { pieces: null, bench: 2 }; s.command({ type: "set", round: "4-2", level: 6 }); s.state.traits = traitsOf([...base, "Zac"]);
    for (const n of ["Zac", "Taric"]) { s.command({ type: "onBoard", id: unit(n) }); s.command({ type: "own", id: unit(n === "Zac" ? "Taric" : "Zac"), delta: -9 }); for (let i = 0; i < 3; i++) s.field(none); expect(names(s.state.board.map((b) => b.id))).toContain(n); expect(names(s.state.board.map((b) => b.id))).not.toContain(n === "Zac" ? "Taric" : "Zac"); }
  });
  it("un drop laissé au banc n'est pas forcé sur le board", () => {
    const s = new Session(meta); s.command({ type: "set", round: "2-3", level: 4 }); s.state.traits = traitsOf(["Viego", "Kayn", "Gnar", "Olaf"]); s.command({ type: "own", id: unit("Malzahar"), delta: 1 });
    for (let i = 0; i < 3; i++) s.field({ pieces: null, bench: 1 }); expect(names(s.state.board.map((b) => b.id))).toEqual(["Gnar", "Kayn", "Olaf", "Viego"]); expect(s.state.owned[unit("Malzahar")]).toBe(1);
  });
});

describe("suivi du board", () => {
  const f = (n: number, bench = 1): Field => ({ pieces: Array.from({ length: n }, () => ({ star: 1, items: [] })), bench });
  const twice = (t: Team, st: GameState, x: Field, n = 2) => { for (let i = 0; i < n; i++) t.apply(st, x); };
  const A = ["Viego", "Kayn", "Gnar", "Olaf"], early = (ns: string[], o: Partial<GameState> = {}) => state({ round: "2-3", level: 4, traits: traitsOf(ns), ...o });
  it("un board d'adversaire regardé un instant ne remplace pas le tien", () => {
    const st = at62(), t = new Team(meta, model); twice(t, st, { pieces: board.pieces, bench: 4 }, 15); const mine = JSON.stringify(st.board);
    st.traits = traitsOf(["Kai'Sa", "Leona", "Evelynn", "Ahri", "Lillia", "Neeko", "Gragas", "Akali"]); twice(t, st, f(8), 10); expect(JSON.stringify(st.board)).toBe(mine);
  });
  it("une équipe fausse aperçue un instant cède vite la place à la bonne", () => {
    const st = state({ round: "2-1", level: 3, traits: traitsOf(["Katarina", "Nasus", "Samira"]) }), t = new Team(meta, model); twice(t, st, { pieces: null, bench: 1 }, 3); expect(st.board.length).toBe(3);
    st.level = 5; st.round = "2-3"; st.traits = P23; st.hidden = 1; st.over = true; twice(t, st, { pieces: null, bench: 1 }, 8);
    expect(names(st.board.map((b) => b.id))).toEqual(T23); expect(names(Object.keys(st.owned))).toEqual(T23);
  });
  it("traits devenus illisibles : l'ancienne équipe s'efface au lieu de rester fausse", () => {
    const st = early(A), t = new Team(meta, model); twice(t, st, f(4), 5); expect(st.board.length).toBe(4);
    st.level = 7; st.traits = { DA_Arcanist19: 2, DA_Encore19: 2 }; st.hidden = 6; twice(t, st, { pieces: null, bench: 1 }, 14); expect(st.board).toEqual([]); expect(st.owned[unit("Gnar")]).toBeUndefined();
  });
  it("banc vide : un champion acheté qui n'est plus nulle part a été vendu", () => {
    const st = early(A, { owned: { [unit("Zoe")]: 1 } }), t = new Team(meta, model); twice(t, st, f(4, 1), 8); expect(st.owned[unit("Zoe")]).toBe(1);
    twice(t, st, f(4, 0), 8); expect(st.owned[unit("Zoe")]).toBeUndefined(); expect(names(Object.keys(st.owned))).toEqual([...A].sort());
  });
  it("un achat tout frais n'est pas pris pour une vente", () => {
    const st = early(A), t = new Team(meta, model); twice(t, st, f(4, 0), 8); st.owned[unit("Zoe")] = 1; twice(t, st, f(4, 0), 3); expect(st.owned[unit("Zoe")]).toBe(1);
  });
  it("un champion seulement déduit s'oublie deux rounds après avoir quitté le board", () => {
    const st = early(A), t = new Team(meta, model); twice(t, st, f(4)); expect(st.owned[unit("Gnar")]).toBe(1);
    st.traits = traitsOf(["Viego", "Kayn", "Olaf", "Camille"]); st.round = "2-5"; twice(t, st, f(4)); expect(st.owned[unit("Gnar")]).toBe(1);
    for (const r of ["2-6", "3-1"]) { st.round = r; twice(t, st, f(4), 3); } expect(st.owned[unit("Gnar")]).toBeUndefined();
  });
  it("garde les exemplaires comptés à l'achat", () => {
    const st = early(A, { owned: { [unit("Viego")]: 5 } }), t = new Team(meta, model); twice(t, st, f(4)); expect(st.owned[unit("Viego")]).toBe(5);
  });
  it("la partie suivante repart sans board", () => {
    const s = new Session(meta); s.command({ type: "set", round: "6-2", level: 8 }); s.state.traits = traitsOf(REAL); for (let i = 0; i < 3; i++) s.field({ pieces: board.pieces, bench: 4 });
    expect(s.state.board).toHaveLength(8); s.command({ type: "newGame" }); expect(s.state.board).toEqual([]); expect(s.state.owned).toEqual({});
  });
});
