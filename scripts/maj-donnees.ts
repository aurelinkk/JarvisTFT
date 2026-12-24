import { writeFileSync } from "node:fs";
import { fetchMeta } from "../src/core/meta";
const get = async (u: string) => { const r = await fetch(u); if (!r.ok) throw new Error(`${r.status} ${u}`); return r.json(); };
const m = await fetchMeta(get);
writeFileSync("data/meta.json", JSON.stringify(m));
console.log(`${m.set} : ${m.comps.length} compos, ${Object.keys(m.units).length} champions, ${Object.keys(m.augments).length} augments`);
