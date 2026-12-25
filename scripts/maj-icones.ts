/** Télécharge les icônes d'objets du set en cours et les réduit dans data/icones.json. À relancer à chaque nouveau set. */
import { readFileSync, writeFileSync } from "node:fs";
import { PNG } from "pngjs";
import { IGNORED, SIDE } from "../src/core/icons";
import type { Meta } from "../src/core/types";
const meta: Meta = JSON.parse(readFileSync("data/meta.json", "utf8")), BASE = "https://raw.communitydragon.org/latest/";
const list = ((await (await fetch(`${BASE}cdragon/tft/en_us.json`)).json()) as { items: { apiName: string; icon: string | null }[] }).items;
const icon = new Map(list.map((x) => [x.apiName, x.icon])), icons: Record<string, string> = {}, seen = new Map<string, string>(), none: string[] = [];
// Un objet radieux passe après sa version normale : si l'icône est la même, on garde la normale.
const norm = (p: string) => p.toLowerCase().replace(/\.(tex|dds)$/, ".png");
/** Un objet radieux passe après sa version normale : si l'icône est la même, on garde la normale. */
const jobs: [string, string][] = [];
for (const id of Object.keys(meta.items).sort((a, b) => Number(/Radiant/.test(a)) - Number(/Radiant/.test(b)))) { const i = icon.get(id); if (i) jobs.push([id, norm(i)]); else none.push(id); }
// Consommables du banc (démonteur, duplicateur...) : à reconnaître pour ne pas les prendre pour des objets inconnus.
for (const x of list) if (x.icon && /consumable/i.test(x.icon + x.apiName)) jobs.push([IGNORED + x.apiName, norm(x.icon)]);
const todo = jobs.filter(([id, path]) => !seen.has(path) && seen.set(path, id));
async function one([id, path]: [string, string]) {
  const r = await fetch(`${BASE}game/${path}`); if (!r.ok) { none.push(id); return; }
  const p = PNG.sync.read(Buffer.from(await r.arrayBuffer())), out = Buffer.alloc(SIDE * SIDE * 3), q = p.width / SIDE;
  for (let y = 0; y < SIDE; y++) for (let x = 0; x < SIDE; x++) { const s = [0, 0, 0]; let n = 0;
    for (let j = Math.floor(y * q); j < (y + 1) * q; j++) for (let i = Math.floor(x * q); i < (x + 1) * q; i++) { const o = (j * p.width + i) * 4, a = p.data[o + 3]! / 255; for (let c = 0; c < 3; c++) s[c]! += p.data[o + c]! * a; n++; }
    for (let c = 0; c < 3; c++) out[(y * SIDE + x) * 3 + c] = Math.round(s[c]! / n); }
  icons[id] = out.toString("base64");
}
for (let i = 0; i < todo.length; i += 16) await Promise.all(todo.slice(i, i + 16).map(one));
writeFileSync("data/icones.json", JSON.stringify({ set: meta.set, icons: Object.fromEntries(todo.filter(([id]) => icons[id]).map(([id]) => [id, icons[id]])) }));
console.log(`${Object.keys(icons).length} icônes. Sans icône disponible : ${none.length} (${none.map((x) => x.replace("DA_", "")).join(", ")})`);
