import { createWorker, PSM, type Worker } from "tesseract.js";
import { dirname, join } from "node:path";
import type { Frame } from "../core/tracker";
import { clarity, contrast, dropCoin, hexagon, parseLevel, parseNumber, parseRound, parseSlot, parseTrait, toOcrImage, type Pixels, type TraitRow, type Zone, type Zones } from "../core/scan";
import type { Meta } from "../core/types";

const unpacked = (p: string) => p.replace("app.asar" + (p.includes("\\") ? "\\" : "/"), "app.asar.unpacked" + (p.includes("\\") ? "\\" : "/"));
type Crop = (z: Zone) => Pixels;
export interface ReadTrait { id: string; n: number; raw: string; row: TraitRow }
const EMPTY = 45;
/** Quelque chose est écrit mais rien n'en a été tiré : à ne pas confondre avec une case vide. */
const UNREAD = "…";

/** Lit la boutique, l'or, le niveau et le round. Les zones inchangées ne sont pas relues. */
export class Ocr {
  private text!: Worker; private digits!: Worker; private side!: Worker;
  private job: Promise<void> | null = null; private latest: ReadTrait[] | null = null;
  /** Lignes du panneau repérées à leur icône, null si aucune ne l'est. */
  private seen: number | null = null;
  private nextTraits = 0;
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
  private async one(crop: Crop, k: string, zone: Zone, w: Worker): Promise<string> { const p = crop(zone); return contrast(p) < EMPTY ? "" : (await this.zone(k, p, w)) || UNREAD; }
  private async gold(all: Crop, z: Zones): Promise<string> {
    const crop: Crop = (r) => dropCoin(all(r));
    // Un « 0 » isolé échappe au lecteur de chiffres, pas au lecteur de texte.
    const t = await this.one(crop, "gold", z.gold, this.digits); return t === UNREAD ? this.one(crop, "gold", z.gold, this.text) : t;
  }
  /** Essai rapide d'une place : combien de valeurs se lisent parmi round, niveau et or (0 à 3). */
  async probe(crop: Crop, z: Zones): Promise<number> {
    const [level, round, gold] = await Promise.all([this.one(crop, "level", z.level, this.text), this.one(crop, "round", z.round, this.digits), this.gold(crop, z)]);
    return Number(!!parseRound(round)) + Number(/(l\s?v|n\s?i\s?v)\D{0,5}\d/i.test(level) && !!parseLevel(level)) + Number(parseNumber(gold, 300) !== null);
  }
  private phase = 0;
  /** Lignes présentes dans chacune des deux séries de positions, d'après leur icône. */
  private present(crop: Crop, lists: Zones["traits"]): { phase: number; rows: Set<number> } | null {
    const on = lists.map((l) => new Set(l.flatMap((t, i) => (hexagon(crop(t.hex)) >= 0.5 ? [i] : [])))), phase = (on[1]?.size ?? 0) > (on[0]?.size ?? 0) ? 1 : 0;
    return on[phase]?.size ? { phase, rows: on[phase]! } : null;
  }
  /** Lignes du panneau de traits, dans celle des deux séries de positions qui donne des noms connus. */
  async traits(crop: Crop, lists: Zones["traits"], meta: Meta): Promise<ReadTrait[]> {
    const icons = this.present(crop, lists); this.seen = icons?.rows.size ?? null;
    const w = this.side, read = async (ph: number) => {
      const out: ReadTrait[] = [];
      let miss = 0, ref = 0;
      for (const [i, t] of (lists[ph] ?? []).entries()) {
        if (icons && !icons.rows.has(i)) continue;
        const k = `trait${ph}-${i}`, text = await this.one(crop, k, t.name, w);
        // Un trait inactif est écrit en gris, sans pastille ; un actif est presque blanc. Les actifs sont en haut : ils servent
        // de référence si l'image est globalement plus sombre.
        const light = clarity(crop({ ...t.name, w: t.name.w * 0.26 })), active = light > 190 || (ref > 150 && light > 0.85 * ref) || (!ref && light > 150);
        // Nom court : le décor à droite gêne la lecture, on réessaie sur une zone plus étroite.
        let id: string | null = parseTrait(text, meta) ?? parseTrait(await this.one(crop, k + "e", { ...t.name, w: t.name.w * 0.38 }, w), meta), n: number | null = null, raw = text;
        if (id) n = parseNumber(await this.one(crop, k + "n", t.count, this.digits), 12) ?? parseNumber(await this.one(crop, k + "n", t.count, w), 12);
        if (!active) n = null;
        if (!n && (id = parseTrait((raw = await this.one(crop, k + "l", t.wide, w)), meta))) n = Number(/^\D*(\d)\s*[/7|lI]\s*\d/.exec(await this.one(crop, k + "s", t.under, w))?.[1] ?? 0);
        if (!id) { if (!icons && out.length && ++miss === 2) break; continue; }
        miss = 0; ref = Math.max(ref, light);
        if (n && !out.some((x) => x.id === id)) out.push({ id, n, raw, row: t });
      }
      return out;
    };
    if (icons) { this.phase = icons.phase; return read(icons.phase); }
    const a = await read(this.phase); if (a.length >= 2) return a;
    const b = await read(1 - this.phase); if (b.length <= a.length) return a;
    this.phase = 1 - this.phase; return b;
  }
  /** Avec `raw`, lit tout d'un coup et y range le texte brut de chaque zone, pour l'écran de vérification. */
  async read(crop: Crop, z: Zones, meta: Meta, raw?: Record<string, string>): Promise<Frame & { rows?: ReadTrait[] }> {
    const slots = async () => { const out: string[] = []; for (const [i, s] of z.shop.entries()) out.push(await this.one(crop, `shop${i}`, s, this.text)); return out; };
    // Le panneau de traits est transparent, donc à relire en entier : en tâche de fond pour ne pas ralentir la boutique.
    if (raw) this.latest = await this.traits(crop, z.traits, meta);
    else if (!this.job && Date.now() > this.nextTraits) {
      this.job = this.traits(crop, z.traits, meta).then((t) => { this.latest = t; this.nextTraits = Date.now() + (t.length ? 900 : 2500); }, () => { this.nextTraits = Date.now() + 2500; }).finally(() => { this.job = null; });
    }
    const rows = this.latest ?? []; this.latest = null;
    const [[shopText, level], [round, gold]] = await Promise.all([(async () => [await slots(), await this.one(crop, "level", z.level, this.text)] as const)(), (async () => [await this.one(crop, "round", z.round, this.digits), await this.gold(crop, z)] as const)()]);
    if (raw) { Object.assign(raw, { round, level, gold }); shopText.forEach((t, i) => { raw[`shop${i}`] = t; }); }
    const shop = shopText.map((t) => (t ? parseSlot(t, meta) : null));
    // Boutique fermée ou combat : rien de lisible, on n'interprète pas.
    const readable = shop.some((s) => s && s !== "?");
    return { round: parseRound(round), level: parseLevel(level), gold: parseNumber(gold, 300), shop: readable ? shop : null, traits: rows.length ? Object.fromEntries(rows.map((r) => [r.id, r.n])) : null, traitRows: rows.length ? this.seen : null, ...(raw ? { rows } : {}) };
  }
  async close() { await Promise.all([this.text.terminate(), this.digits.terminate(), this.side.terminate()]); }
}
