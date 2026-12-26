import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { describe, expect, it } from "vitest";
import { healthBars, Icons, IGNORED, inventory, readBench, readBoard, SIDE, type Inventory } from "../src/core/icons";
import { autoZones } from "../src/core/scan";
import { readyItems } from "../src/core/score";
import { Session } from "../src/core/session";
import { Stock } from "../src/core/stock";
import { emptyState, type GameState, type Meta } from "../src/core/types";
import { cropper } from "./captures/outils";
const meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8")), file = JSON.parse(readFileSync("data/icones.json", "utf8"));
const png = (f: string) => PNG.sync.read(readFileSync(`test/captures/${f}`)), zones = autoZones(1920, 1080, 30), icons = new Icons(file);
const board = (img: PNG, ic = icons) => readBoard(cropper(img)(zones.board), zones.k, ic);
const bench = (img: PNG, ic = icons) => zones.bench.map((b) => readBench(cropper(img)(b), ic));

describe("lecture des objets", () => {
  it("les 14 objets portés de la vraie partie au 6-2, sans se laisser avoir par un confetti vert", () => {
    const r = board(png("vraie-capture-objets.png"))!;
    expect(healthBars(cropper(png("vraie-capture-objets.png"))(zones.board), zones.k)).toHaveLength(12);
    expect(r.partial).toBe(false);
    expect(r.strips.map((s) => s.slots.map((x) => meta.items[x.id!]!.alt))).toEqual([
      ["Warmog's Armor", "Gargoyle Stoneplate", "Gargoyle Stoneplate"], ["Warmog's Armor", "Steadfast Heart", "Ionic Spark"],
      ["Archangel's Staff", "Red Buff"], ["Deathblade", "Last Whisper", "Infinity Edge"], ["Jeweled Gauntlet", "Spear of Shojin", "Archangel's Staff"]]);
  });
  it("le banc : consommables ignorés, cases vides, composant, objet inconnu", () => {
    const a = bench(png("vraie-capture-objets.png"));
    expect(a.slice(0, 2).every((s) => s?.id?.startsWith(IGNORED))).toBe(true); expect(a.slice(2)).toEqual(Array(8).fill(null));
    const b = bench(png("vraie-capture-banc.png"));
    expect(b[1]!.id).toBe("DA_Component_BFSword"); expect(b[2]!.id).toBeNull(); expect(b.slice(3)).toEqual(Array(7).fill(null));
    expect(inventory({ strips: [], pieces: [], bench: 0, partial: false }, b)).toMatchObject({ items: [], parts: ["DA_Component_BFSword"], unknown: [b[2]!.rgb] });
  });
  it("une icône nommée par le joueur est reconnue ensuite", () => {
    const img = png("vraie-capture-banc.png"), rgb = bench(img)[2]!.rgb!, taught = new Icons(file, { DA_Bard19_UniqueItem: rgb });
    expect(bench(img, taught)[2]!.id).toBe("DA_Bard19_UniqueItem"); expect(bench(img, taught)[1]!.id).toBe("DA_Component_BFSword");
  });
  it("pendant un combat, rien n'est déduit", () => {
    const img = png("vraie-capture-objets.png");
    for (const [x, y] of [[876, 358], [690, 422], [494, 482]] as const) for (let j = 0; j < 5; j++) for (let i = 25; i < 62; i++) img.data.fill(20, ((y + j) * 1920 + x + i) * 4, ((y + j) * 1920 + x + i) * 4 + 3);
    expect(board(img)).toBeNull();
    // Barres rouges en face : les objets vus comptent, mais une absence ne prouve rien.
    const red = png("vraie-capture-objets.png");
    for (let j = -3; j < 8; j++) for (let i = -3; i < 66; i++) { const o = ((200 + j) * 1920 + 900 + i) * 4, on = j >= 0 && j < 4 && i >= 0 && i < 62; red.data.set(on ? [220, 40, 30] : [10, 10, 10], o); }
    expect(board(red)!.partial).toBe(true);
  });
  it("toutes les icônes connues appartiennent au set, et chacune se reconnaît elle-même", () => {
    for (const [id, b] of Object.entries(file.icons as Record<string, string>)) {
      if (id.startsWith(IGNORED)) continue; expect(meta.items[id], id).toBeTruthy();
      const rgb = Buffer.from(b, "base64"), data = new Uint8Array(SIDE * SIDE * 4); for (let i = 0; i < SIDE * SIDE; i++) data.set(rgb.subarray(i * 3, i * 3 + 3), i * 4);
      expect(icons.best({ data, width: SIDE, height: SIDE }, 0, 0, SIDE, "board").id).toBe(id);
    }
  });
});

describe("suivi des objets", () => {
  const c = (n: string) => `DA_Component_${n}`, known = icons.known, inv = (items: string[], parts: string[], partial = false): Inventory => ({ items, parts, unknown: [], partial });
  const start = (o: Partial<GameState> = {}) => ({ st: { ...emptyState(), round: "3-2", ...o }, stock: new Stock(meta) });
  const times = (n: number, f: () => void) => { for (let i = 0; i < n; i++) f(); };
  it("ajoute un drop dès la deuxième lecture", () => {
    const { st, stock } = start(); stock.apply(st, inv([], [c("BFSword")]), known); expect(st.components).toEqual([]);
    stock.apply(st, inv([], [c("BFSword")]), known); expect(st.components).toEqual([c("BFSword")]);
  });
  it("deux composants assemblés deviennent un objet, sans attendre", () => {
    const { st, stock } = start({ components: [c("BFSword"), c("SparringGloves")] }), id = Object.values(meta.items).find((i) => i.recipe.length === 2 && [...i.recipe].sort().join() === [c("BFSword"), c("SparringGloves")].sort().join())!.id;
    times(2, () => stock.apply(st, inv([id], []), known)); expect([st.items, st.components]).toEqual([[id], []]);
  });
  it("ne perd pas un objet caché un instant, mais finit par croire une absence qui dure", () => {
    const { st, stock } = start({ items: ["DA_Deathblade", "DA_RedBuff"] });
    times(11, () => stock.apply(st, inv(["DA_RedBuff"], []), known)); expect(st.items).toHaveLength(2);
    stock.apply(st, inv(["DA_RedBuff"], []), known); expect(st.items).toEqual(["DA_RedBuff"]);
    const b = start({ items: ["DA_Deathblade", "DA_RedBuff"] }); times(50, () => b.stock.apply(b.st, inv(["DA_RedBuff"], [], true), known)); expect(b.st.items).toHaveLength(2);
  });
  it("oublie les objets d'un adversaire en revenant sur son board", () => {
    const { st, stock } = start(); times(2, () => stock.apply(st, inv([], [c("BFSword")]), known));
    times(3, () => stock.apply(st, inv([], [c("BFSword"), c("ChainVest"), c("RecurveBow")]), known)); expect(st.components).toHaveLength(3);
    times(3, () => stock.apply(st, inv([], [c("BFSword")]), known)); expect(st.components).toEqual([c("BFSword")]);
  });
  it("ne croit pas dix objets apparus d'un coup", () => {
    const { st, stock } = start({ items: ["DA_RedBuff"] }), many = ["DA_RedBuff", "DA_Deathblade", "DA_LastWhisper", "DA_InfinityEdge", "DA_BlueBuff"];
    times(5, () => stock.apply(st, inv(many, []), known)); expect(st.items).toEqual(["DA_RedBuff"]);
  });
  it("garde un emblème saisi à la main, que la lecture ne connaît pas", () => {
    const { st, stock } = start({ items: ["DA_KDA19_Emblem"] }); times(20, () => stock.apply(st, inv(["DA_RedBuff"], []), known)); expect(st.items).toEqual(["DA_RedBuff", "DA_KDA19_Emblem"]);
  });
  it("un objet radieux compte comme sa version normale", () => {
    const comp = meta.comps.find((x) => x.builds.some((b) => b.items.includes("DA_InfinityEdge")) && readyItems(x, { ...emptyState(), items: ["DA_InfinityEdge"] }, meta).length)!;
    expect(readyItems(comp, { ...emptyState(), items: ["DA_InfinityEdgeRadiant"] }, meta)).toHaveLength(1);
  });
  it("les objets lus font monter les compos qui s'en servent, et la partie suivante repart sans eux", () => {
    const s = new Session(meta), items = ["DA_JeweledGauntlet", "DA_SpearOfShojin", "DA_ArchangelsStaff"]; s.command({ type: "set", round: "3-2", level: 6 });
    times(2, () => s.inventory(inv(items, []), known)); expect(s.state.items).toEqual(items);
    expect(s.live.ranked.slice(0, 5).some((r) => r.itemsReady.length >= 2)).toBe(true);
    s.command({ type: "newGame" }); expect(s.state.items).toEqual([]);
  });
});
