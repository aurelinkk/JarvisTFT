import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { DEFAULT_ZONES, parseLevel, parseNumber, parseRound, type Zone } from "../src/core/scan";
import { Ocr } from "../src/main/ocr";
const meta = JSON.parse(readFileSync("data/meta.json", "utf8")), truth = JSON.parse(readFileSync("test/captures/truth.json", "utf8"));
let ocr: Ocr;
beforeAll(async () => { ocr = await Ocr.create(); }, 30000); afterAll(() => ocr.close());
const cropper = (img: PNG) => (z: Zone) => {
  const x = Math.round(z.x * img.width), y = Math.round(z.y * img.height), w = Math.round(z.w * img.width), h = Math.round(z.h * img.height), data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) data.set(img.data.subarray(((y + j) * img.width + x) * 4, ((y + j) * img.width + x + w) * 4), j * w * 4);
  return { data, width: w, height: h };
};
describe("lecture d'écran (captures factices)", () => {
  for (const t of truth) it(`${t.f} : boutique, or, niveau et round`, async () => {
    const f = await ocr.read(cropper(PNG.sync.read(readFileSync(`test/captures/${t.f}`))), DEFAULT_ZONES, meta);
    expect(f.shop!.map((s) => (s ? meta.units[s]?.name : s))).toEqual(t.shop);
    expect([f.round, f.level, f.gold]).toEqual([t.round, t.level, t.gold]);
  }, 20000);
  it("analyse les nombres", () => {
    expect(["2-1", "Étape 4 - 7", "3–5", "12", ""].map(parseRound)).toEqual(["2-1", "4-7", "3-5", null, null]);
    expect(["Niv. 7", "10", "0", ""].map(parseLevel)).toEqual([7, 10, null, null]);
    expect(parseNumber("5O", 300)).toBe(50); expect(parseNumber("999", 300)).toBeNull();
  });
});
