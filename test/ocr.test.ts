import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { autoZones, parseLevel, parseNumber, parseRound, titleBar } from "../src/core/scan";
import { Ocr } from "../src/main/ocr";
import { cropper } from "./captures/outils";
const meta = JSON.parse(readFileSync("data/meta.json", "utf8")), truth = JSON.parse(readFileSync("test/captures/truth.json", "utf8"));
const png = (f: string) => PNG.sync.read(readFileSync(`test/captures/${f}`));
let ocr: Ocr;
beforeAll(async () => { ocr = await Ocr.create(); }, 30000); afterAll(() => ocr.close());
const read = (img: PNG) => ocr.read(cropper(img), autoZones(img.width, img.height, titleBar(img)), meta, {});

describe("lecture d'écran", () => {
  for (const t of truth) it(`${t.f} : tout est lu, zones trouvées automatiquement`, async () => {
    const f = await read(png(t.f));
    expect(f).toEqual({ round: t.round, level: t.level, gold: t.gold, shop: t.shop, traits: t.traits });
  }, 20000);
  // Extraits d'une vraie partie, agrandis depuis une image réduite : les noms recouverts par un cadre ont été retirés.
  it("vraie capture du Set 19", async () => {
    const img = png("vraie-capture.png"), f = await read(img);
    expect(titleBar(img)).toBeGreaterThan(20);
    expect([f.round, f.level, f.gold]).toEqual(["4-6", 8, 40]);
    expect(f.shop).toEqual(["DA_Briar19", "DA_Graves19", null, null, "DA_Kaisa19"]);
    expect(f.traits).toMatchObject({ DA_DemonVision19: 3, DA_Pentakill19: 3, DA_Jazz19: 2, DA_Arcanist19: 2, DA_Frontman19: 2, DA_Juggernaut19: 2 });
  }, 20000);
  it("ne prend pas une image quelconque pour TFT", async () => {
    const img = new PNG({ width: 1920, height: 1080 }); for (let i = 0; i < img.data.length; i += 4) { const v = ((i / 4) % 1920 ^ Math.floor(i / 7680)) & 255; img.data.set([v, v, v, 255], i); }
    const f = await read(img); expect([f.round, f.shop, f.traits]).toEqual([null, null, null]);
  }, 20000);
  it("analyse les nombres", () => {
    expect(["2-1", "Étape 4 - 7", "3–5", "12", ""].map(parseRound)).toEqual(["2-1", "4-7", "3-5", null, null]);
    expect(["Lvl. 7", "Niv. 10", "0", ""].map(parseLevel)).toEqual([7, 10, null, null]);
    expect(parseNumber("5O", 300)).toBe(50); expect(parseNumber("999", 300)).toBeNull();
  });
});
