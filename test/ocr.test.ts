import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autoZones, dropCoin, findPlace, hexagon, places, parseLevel, parseNumber, parseRound, titleBar } from "../src/core/scan";
import { Ocr } from "../src/main/ocr";
import { cropper } from "./captures/outils";
const meta = JSON.parse(readFileSync("data/meta.json", "utf8")), truth = JSON.parse(readFileSync("test/captures/truth.json", "utf8"));
const trait = (n: string) => (Object.values(meta.traits) as { id: string; alt: string }[]).find((t) => t.alt === n)!.id;
const png = (f: string) => PNG.sync.read(readFileSync(`test/captures/${f}`));
let ocr: Ocr;
beforeAll(async () => { ocr = await Ocr.create(); }, 30000); afterAll(() => ocr.close());
const band = (img: PNG) => titleBar({ data: img.data, width: img.width, height: 80 });
const find = (img: PNG, top = band(img)) => findPlace(places(img.height, top), (p) => ocr.probe(cropper(img), autoZones(img.width, img.height, p.top, p.bottom)));
const read = async (img: PNG) => { const p = (await find(img)) ?? { top: 0, bottom: 0 }, { rows, ...f } = await ocr.read(cropper(img), autoZones(img.width, img.height, p.top, p.bottom), meta, {}); return f; };

describe("lecture d'écran", () => {
  // L'image n° 1 affiche aussi 5 EDM (deux champions l'ont) et 2 Rock actifs (palier à 3) : impossibles, donc écartés.
  for (const t of truth) it(`${t.f} : tout est lu, zones trouvées automatiquement`, async () => {
    const { traitRows: _, ...f } = await read(png(t.f));
    expect(f).toEqual({ round: t.round, level: t.level, gold: t.gold, shop: t.shop, traits: t.traits });
  }, 20000);
  // Extraits d'une vraie partie, agrandis depuis une image réduite : les noms recouverts par un cadre ont été retirés.
  it("vraie capture du Set 19", async () => {
    const img = png("vraie-capture.png"), f = await read(img);
    expect(band(img)).toBeGreaterThan(20);
    expect([f.round, f.level, f.gold]).toEqual(["4-6", 8, 40]);
    expect(f.shop).toEqual(["DA_Briar19", "DA_Graves19", null, null, "DA_Kaisa19"]);
    expect(f.traits).toMatchObject({ [trait("Rock")]: 3, DA_Pentakill19: 3, DA_Jazz19: 2, DA_Arcanist19: 2, DA_Frontman19: 2, DA_Juggernaut19: 2 });
  }, 20000);
  // Capture en taille réelle. Pièges : une ligne du fond d'écran au-dessus de la barre de titre, une pièce qui ressemble à un 9, deux traits inactifs.
  it("vraie capture au 6-2 : 13 or et les 8 traits", async () => {
    const img = png("vraie-capture-6-2.png"), f = await read(img);
    expect(band(img)).toBeGreaterThan(26); expect([f.round, f.level, f.gold]).toEqual(["6-2", 8, 13]);
    expect(f.traits).toEqual({ DA_Juggernaut19: 4, DA_OceanSong19: 4, DA_Choreographer19: 2, [trait("Hyperpop")]: 2, DA_Swiftstriker19: 2, DA_Arcanist19: 2, DA_IonicSpark19: 1, DA_Pentakill19: 1 });
  }, 20000);
  // Arène très claire derrière le panneau, neuf lignes et un « 1+ », pendant un combat.
  it("vraie capture au 2-3 : les 9 traits et le « 1+ » sur une arène claire", async () => {
    const f = await read(png("vraie-capture-2-3.png")); expect([f.round, f.level, f.gold]).toEqual(["2-3", 5, 0]);
    expect(f.shop).toEqual(["DA_Elise19", "DA_Karthus19", "DA_Swain19", "DA_Yunara19", "DA_Lillia19"]);
    expect(f.traits).toEqual({ DA_Amumu19_UniqueTrait: 1, DA_Juggernaut19: 2, DA_TrueDamage19: 2, DA_Bodyguard19: 1, DA_Prodigy19: 1, DA_Swiftstriker19: 1, DA_Collab19: 1, DA_IonicSpark19: 1, DA_Pentakill19: 1 });
    expect([f.traitRows, f.traitMore]).toEqual([10, 1]);
  }, 20000);
  it("retrouve le jeu même si la barre de titre n'est pas reconnue", async () => {
    const p = await find(png("vraie-capture-6-2.png"), 0); expect(Math.abs(p!.top - 30)).toBeLessThan(3); expect(p!.bottom).toBe(0);
  }, 20000);
  it("efface la pièce sans toucher aux chiffres", () => {
    const img = png("vraie-capture-6-2.png"), z = autoZones(1920, 1080, 30).gold, a = cropper(img)(z), b = dropCoin(a);
    const lit = (p: typeof a, x0: number, x1: number) => { let n = 0; for (let y = 0; y < p.height; y++) for (let x = x0; x < x1; x++) if (p.data[(y * p.width + x) * 4]! > 120) n++; return n; };
    expect(lit(a, 0, 26)).toBeGreaterThan(80); expect(lit(b, 0, 26)).toBe(0); expect(lit(b, 28, a.width)).toBe(lit(a, 28, a.width));
  });
  it("ne prend pas une image quelconque pour TFT", async () => {
    const img = new PNG({ width: 1920, height: 1080 }); for (let i = 0; i < img.data.length; i += 4) { const v = ((i / 4) % 1920 ^ Math.floor(i / 7680)) & 255; img.data.set([v, v, v, 255], i); }
    expect(await find(img)).toBeNull();
  }, 20000);
  it("analyse les nombres", () => {
    expect(["2-1", "Étape 4 - 7", "3–5", "12", ""].map(parseRound)).toEqual(["2-1", "4-7", "3-5", null, null]);
    expect(["Lvl. 7", "Niv. 10", "0", ""].map(parseLevel)).toEqual([7, 10, null, null]);
    expect(parseNumber("5O", 300)).toBe(50); expect(parseNumber("999", 300)).toBeNull();
  });
});

describe("lignes du panneau de traits", () => {
  it("compte les 8 lignes des deux vraies captures à leur icône, et rien dans le vide en dessous", () => {
    for (const [f, top] of [["vraie-capture-6-2.png", 30], ["vraie-capture.png", 27]] as const) {
      const img = png(f), rows = autoZones(img.width, img.height, top).traits, n = rows.map((r) => r.map((t) => hexagon(cropper(img)(t.hex))));
      const best = n.find((r) => r.filter((x) => x >= 0.5).length === 8); expect(best, `${f} ${JSON.stringify(n)}`).toBeTruthy(); expect(best!.slice(0, 1).concat(best!.slice(9)).every((x) => x < 0.4), JSON.stringify(best)).toBe(true);
    }
  });
});
