/** Mesure la lecture d'écran sur un dossier de captures avec leur truth.json : DOSSIER=... node scripts/run-ts.mjs scripts/essai-ocr.ts */
import { readFileSync } from "node:fs";
import { PNG } from "pngjs";
import { Ocr } from "../src/main/ocr";
import { cropper } from "../test/captures/outils";
import { autoZones, findPlace, places, titleBar } from "../src/core/scan";
import type { Meta } from "../src/core/types";
const dir = process.env.DOSSIER ?? "test/captures", meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8"));
const truth = JSON.parse(readFileSync(`${dir}/truth.json`, "utf8")) as { f: string; nom: string; shop: (string | null)[]; gold: number; level: number; round: string; traits: Record<string, number> }[];
const ocr = await Ocr.create(), by: Record<string, Record<string, [number, number]>> = {}, bad: string[] = [];
let ms = 0, find = 0;
for (const t of truth) {
  const img = PNG.sync.read(readFileSync(`${dir}/${t.f}`)), t0 = performance.now(), raw: Record<string, string> = {}, crop = cropper(img), at = (p: { top: number; bottom: number }) => autoZones(img.width, img.height, p.top, p.bottom);
  const place = await findPlace(places(img.height, titleBar({ ...img, height: 80 })), (p) => ocr.probe(crop, at(p))), t1 = performance.now(), f = await ocr.read(crop, at(place ?? { top: 0, bottom: 0 }), meta, raw);
  find += t1 - t0;
  ms += performance.now() - t0;
  const b = (by[t.nom] ??= {}), add = (k: string, ok: boolean, why: string) => { const x = (b[k] ??= [0, 0]); x[1]++; if (ok) x[0]++; else bad.push(why); };
  t.shop.forEach((s, i) => add("champions", (f.shop?.[i] ?? null) === s, `${s} → ${f.shop?.[i]} « ${raw[`shop${i}`]} »`));
  for (const k of ["gold", "level", "round"] as const) add(k, f[k] === t[k], `${k} ${t[k]} → ${f[k]} « ${raw[k]} »`);
  for (const [k, n] of Object.entries(t.traits)) add("traits", f.traits?.[k] === n, `${k} ${n} → ${f.traits?.[k]}`);
}
await ocr.close();
for (const [k, b] of Object.entries(by)) console.log(`${k} : ${Object.entries(b).map(([n, [a, z]]) => `${n} ${a}/${z}`).join(", ")}`);
console.log(`${(ms / truth.length).toFixed(0)} ms par image, dont ${(find / truth.length).toFixed(0)} ms pour trouver le jeu`);
if (bad.length) console.log(`${bad.length} écarts :\n${bad.slice(0, 40).join("\n")}`);
