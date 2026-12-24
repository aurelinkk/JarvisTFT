import { createWorker, PSM, type Worker } from "tesseract.js";
import { dirname, join } from "node:path";
import type { Frame } from "../core/tracker";
import { contrast, parseLevel, parseNumber, parseRound, parseSlot, parseTrait, toOcrImage, type Pixels, type Zones } from "../core/scan";
import type { Meta } from "../core/types";

const unpacked = (p: string) => p.replace("app.asar" + (p.includes("\\") ? "\\" : "/"), "app.asar.unpacked" + (p.includes("\\") ? "\\" : "/"));
const EMPTY = 45;
/** Quelque chose est écrit mais rien n'en a été tiré : à ne pas confondre avec une case vide. */
const UNREAD = "…";

/** Lit la boutique, l'or, le niveau et le round. Les zones inchangées ne sont pas relues. */
export class Ocr {
  private text!: Worker; private digits!: Worker; private side!: Worker;
  private job: Promise<void> | null = null; private latest: Record<string, number> | null = null;
  private lastTraits = 0;
  private cache = new Map<string, { hash: number; text: string }>();
  static async create(): Promise<Ocr> {
    const o = new Ocr(), langPath = unpacked(join(dirname(require.resolve("@tesseract.js-data/fra/package.json")), "4.0.0_best_int"));
    const opt = { langPath, cacheMethod: "none", gzip: true, workerPath: unpacked(join(dirname(require.resolve("tesseract.js/package.json")), "src", "worker-script", "node", "index.js")) } as const;
    [o.text, o.digits, o.side] = await Promise.all([createWorker("fra", 1, opt), createWorker("fra", 1, opt), createWorker("fra", 1, opt)]);
    for (const w of [o.text, o.side]) await w.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
    await o.digits.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: "0123456789-" });
    return o;
  }
  private async zone(key: string, p: Pixels, w: Worker): Promise<string> {
    let hash = 2166136261;
    for (let i = 0; i < p.data.length; i += 4) hash = Math.imul(hash ^ (p.data[i + 1]! >> 3), 16777619);
    key += w === this.digits ? "n" : "t";
    const old = this.cache.get(key);
    if (old?.hash === hash) return old.text;
    const { data } = await w.recognize(Buffer.from(toOcrImage(p)));
    const text = data.text.trim();
    this.cache.set(key, { hash, text });
    return text;
  }
  /** `raw` reçoit le texte brut de chaque zone, pour l'écran de vérification. */
  async read(crop: (z: Zones["round"]) => Pixels, z: Zones, meta: Meta, raw: Record<string, string> = {}): Promise<Frame> {
    const full = arguments.length > 3;
    const one = async (k: string, zone: Zones["round"], w: Worker) => { const p = crop(zone); return (raw[k] = contrast(p) < EMPTY ? "" : (await this.zone(k, p, w)) || UNREAD); };
    const slots = async () => {
      const out: (string | null)[] = [];
      for (const [i, s] of z.shop.entries()) { const t = await one(`shop${i}`, s, this.text); out.push(t ? parseSlot(t, meta) : null); }
      return out;
    };
    const traits = async () => {
      const out: Record<string, number> = {};
      let miss = 0;
      for (const [i, t] of z.traits.entries()) {
        // Nom court : le décor à droite gêne la lecture, on réessaie sur une zone plus étroite.
        const id = parseTrait(await one(`trait${i}`, t.name, this.side), meta) ?? parseTrait(await one(`trait${i}`, { ...t.name, w: t.name.w * 0.38 }, this.side), meta);
        if (!id) { if (++miss === 2) break; continue; }
        if (id in out) continue;
        const n = parseNumber(await one(`nb${i}`, t.count, this.digits), 12) ?? parseNumber(await one(`nb${i}`, t.count, this.side), 12);
        if (n) out[id] = n;
      }
      return out;
    };
    // Le panneau de traits est transparent, donc à relire en entier : en tâche de fond pour ne pas ralentir la boutique.
    if (full) this.latest = await traits();
    else if (!this.job && Date.now() - this.lastTraits > 1200) {
      this.lastTraits = Date.now();
      this.job = traits().then((t) => { this.latest = t; }, () => {}).finally(() => { this.job = null; });
    }
    const found = this.latest ?? {}; this.latest = null;
    const [[shop, level], nums] = await Promise.all([(async () => [await slots(), await one("level", z.level, this.text)] as const)(), (async () => [await one("round", z.round, this.digits), await one("gold", z.gold, this.digits)])()]);
    // Un « 0 » isolé échappe au lecteur de chiffres, pas au lecteur de texte.
    const gold = nums[1] === UNREAD ? await one("gold", z.gold, this.text) : nums[1]!;
    // Boutique fermée ou combat : rien de lisible, on n'interprète pas.
    const readable = shop.some((s) => s && s !== "?");
    return { round: parseRound(nums[0]!), level: parseLevel(level), gold: parseNumber(gold, 300), shop: readable ? shop : null, traits: Object.keys(found).length ? found : null };
  }
  async close() { await Promise.all([this.text.terminate(), this.digits.terminate(), this.side.terminate()]); }
}
