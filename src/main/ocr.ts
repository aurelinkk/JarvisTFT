import { createWorker, PSM, type Worker } from "tesseract.js";
import { dirname, join } from "node:path";
import type { Frame } from "../core/tracker";
import { contrast, parseLevel, parseNumber, parseRound, parseSlot, toOcrImage, type Pixels, type Zones } from "../core/scan";
import type { Meta } from "../core/types";

const unpacked = (p: string) => p.replace("app.asar" + (p.includes("\\") ? "\\" : "/"), "app.asar.unpacked" + (p.includes("\\") ? "\\" : "/"));
const EMPTY = 45;

/** Lit la boutique, l'or, le niveau et le round. Les zones inchangées ne sont pas relues. */
export class Ocr {
  private text!: Worker; private digits!: Worker;
  private cache = new Map<string, { hash: number; text: string }>();
  static async create(): Promise<Ocr> {
    const o = new Ocr(), langPath = unpacked(join(dirname(require.resolve("@tesseract.js-data/fra/package.json")), "4.0.0_best_int"));
    const opt = { langPath, cacheMethod: "none", gzip: true, workerPath: unpacked(join(dirname(require.resolve("tesseract.js/package.json")), "src", "worker-script", "node", "index.js")) } as const;
    [o.text, o.digits] = await Promise.all([createWorker("fra", 1, opt), createWorker("fra", 1, opt)]);
    await o.text.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE });
    await o.digits.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_LINE, tessedit_char_whitelist: "0123456789-" });
    return o;
  }
  private async zone(key: string, p: Pixels, w: Worker): Promise<string> {
    let hash = 2166136261;
    for (let i = 0; i < p.data.length; i += 4) hash = Math.imul(hash ^ (p.data[i + 1]! >> 3), 16777619);
    const old = this.cache.get(key);
    if (old?.hash === hash) return old.text;
    const { data } = await w.recognize(Buffer.from(toOcrImage(p)));
    const text = data.text.trim();
    this.cache.set(key, { hash, text });
    return text;
  }
  async read(crop: (z: Zones["round"]) => Pixels, z: Zones, meta: Meta): Promise<Frame> {
    const digit = async (k: "round" | "level" | "gold") => { const p = crop(z[k]); return contrast(p) < EMPTY ? "" : this.zone(k, p, this.digits); };
    const slots = async () => {
      const out: (string | null)[] = [];
      for (const [i, s] of z.shop.entries()) { const p = crop(s); out.push(contrast(p) < EMPTY ? null : parseSlot(await this.zone(`shop${i}`, p, this.text), meta)); }
      return out;
    };
    const [shop, nums] = await Promise.all([slots(), (async () => [await digit("round"), await digit("level"), await digit("gold")])()]);
    // Boutique fermée ou combat : rien de lisible, on n'interprète pas.
    const readable = shop.some((s) => s && s !== "?");
    return { round: parseRound(nums[0]!), level: parseLevel(nums[1]!), gold: parseNumber(nums[2]!, 300), shop: readable ? shop : null };
  }
  async close() { await Promise.all([this.text.terminate(), this.digits.terminate()]); }
}
