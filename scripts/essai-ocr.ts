/** Mesure la lecture d'écran sur un dossier de captures avec leur truth.json : node scripts/run-ts.mjs scripts/essai-ocr.ts (DOSSIER=...). */
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { Ocr } from "../src/main/ocr";
import { DEFAULT_ZONES, type Zone } from "../src/core/scan";
import type { Meta } from "../src/core/types";
const dir = process.env.DOSSIER ?? "test/captures", meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8"));
const truth = JSON.parse(readFileSync(`${dir}/truth.json`, "utf8")) as { f: string; shop: (string | null)[]; gold: number; level: number; round: string; font: string; H: number }[];
export const cropper = (img: PNG) => (z: Zone) => {
  const x = Math.round(z.x * img.width), y = Math.round(z.y * img.height), w = Math.round(z.w * img.width), h = Math.round(z.h * img.height), data = new Uint8Array(w * h * 4);
  for (let j = 0; j < h; j++) data.set(img.data.subarray(((y + j) * img.width + x) * 4, ((y + j) * img.width + x + w) * 4), j * w * 4);
  return { data, width: w, height: h };
};
const ocr = await Ocr.create(), by: Record<string, { ok: number; unread: number; wrong: number; n: number }> = {}, bad: string[] = [];
let ms = 0, nums = 0, numOk = 0;
for (const t of truth) {
  const img = PNG.sync.read(readFileSync(`${dir}/${t.f}`)), t0 = performance.now(), f = await ocr.read(cropper(img), DEFAULT_ZONES, meta);
  ms += performance.now() - t0;
  const b = (by[`${t.H}p ${t.font}`] ??= { ok: 0, unread: 0, wrong: 0, n: 0 });
  t.shop.forEach((s, i) => { const got = f.shop?.[i] ?? null, name = got && got !== "?" ? meta.units[got]!.name : got; b.n++; if (name === s) b.ok++; else { if (got === "?" || got === null) b.unread++; else b.wrong++; bad.push(`${s} → ${name}`); } });
  for (const [a, e] of [[f.gold, t.gold], [f.level, t.level], [f.round, t.round]] as const) { nums++; if (a === e) numOk++; else bad.push(`nombre ${e} → ${a}`); }
}
await ocr.close();
for (const [k, b] of Object.entries(by)) console.log(`${k} : ${b.ok}/${b.n} cases justes, ${b.unread} non lues, ${b.wrong} fausses`);
console.log(`Or, niveau, round : ${numOk}/${nums} | ${(ms / truth.length).toFixed(0)} ms par lecture complète`);
if (bad.length) console.log(bad.slice(0, 25).join(" ; "));
