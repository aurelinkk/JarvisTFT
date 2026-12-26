import { createWorker, PSM, type Worker } from "tesseract.js";
import { dirname, join } from "node:path";
import type { Frame } from "../core/tracker";
import { alike, clarity, contrast, dropCoin, hexagon, idleCount, parseLevel, parseMore, parseNumber, parseRound, parseSlot, parseTrait, strokes, toOcrImage, traitIcon, type Pixels, type TraitRow, type Zone, type Zones } from "../core/scan";
import { idleDigit, pillNumber } from "../core/digits";
import { plain } from "../core/names";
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
  private seen: number | null = null; private more = 0;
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
    const score = lists.map((l) => l.map((t) => hexagon(crop(t.hex)))), on = score.map((l) => new Set(l.flatMap((v, i) => (v >= 0.5 ? [i] : [])))), phase = (on[1]?.size ?? 0) > (on[0]?.size ?? 0) ? 1 : 0, rows = on[phase]!;
    if (!rows?.size) return null;
    // Les lignes se suivent : entre deux lignes sûres, une icône moins nette est quand même là.
    for (let i = Math.min(...rows); i < Math.max(...rows); i++) if (score[phase]![i]! >= 0.3) rows.add(i);
    return { phase, rows };
  }
  /** Icônes dont le nom a déjà été lu dans cette partie. Reconnaître l'icône évite de relire le nom sur un décor qui bouge. */
  private known: { v: Float32Array; active: boolean; id: string; votes: number }[] = [];
  private recall(i: { v: Float32Array; active: boolean }) { let best: (typeof this.known)[number] | null = null, s = 0.96; for (const m of this.known) if (m.active === i.active) { const a = alike(m.v, i.v); if (a > s) { s = a; best = m; } } return best; }
  private learn(i: { v: Float32Array; active: boolean }, id: string) {
    const m = this.recall(i); if (!m) { if (this.known.length > 120) this.known.shift(); this.known.push({ ...i, id, votes: 1 }); }
    else if (m.id === id) m.votes = Math.min(6, m.votes + 1); else if (--m.votes <= 0) { m.id = id; m.votes = 1; }
  }
  /** Lignes du panneau de traits. */
  async traits(crop: Crop, lists: Zones["traits"], meta: Meta): Promise<ReadTrait[]> {
    const icons = this.present(crop, lists), w = this.side; this.seen = null; this.more = 0;
    const clean: Crop = (z) => { const p = crop(z); return strokes(p, p.height / 28); }, low: Crop = (z) => { const p = crop(z); return strokes(p, p.height / 22); };
    const carriers = new Map<string, number>(); for (const u of Object.values(meta.units)) for (const t of u.traits) carriers.set(t, (carriers.get(t) ?? 0) + 1);
    const read = async (ph: number) => {
      const out: ReadTrait[] = [], last = icons ? Math.max(...icons.rows) : 0;
      let miss = 0, ref = 0;
      for (const [i, t] of (lists[ph] ?? []).entries()) {
        if (icons && !icons.rows.has(i)) continue;
        const k = `trait${ph}-${i}`, name = async (c: Crop, s: string, z: Zone) => { const raw = await this.one(c, k + s, z, w); return { raw, id: parseTrait(raw, meta) }; };
        const icon = icons ? traitIcon(crop(t.hex)) : null, light = icon ? 0 : clarity(crop({ ...t.name, w: t.name.w * 0.26 }));
        const active = icon ? icon.active : light > 190 || (ref > 150 && light > 0.85 * ref) || (!ref && light > 150);
        const old = icon && this.recall(icon);
        let got: { raw: string; id: string | null } = old && old.votes >= 3 ? { raw: "icône", id: old.id } : { raw: "", id: null };
        // Le nom d'un trait actif commence après sa pastille, celui d'un trait grisé plus à gauche.
        for (const f of active ? [() => name(clean, "ct", t.name), () => name(clean, "ce", { ...t.name, w: t.name.w * 0.38 }), () => name(crop, "t", t.name), () => name(clean, "cl", t.wide)] : [() => name(clean, "cl", t.wide), () => name(clean, "cm", { ...t.wide, w: t.wide.w * 0.6 }), () => name(crop, "l", t.wide)]) { if (got.id) break; const g = await f(); got = g.id || !got.raw ? g : got; }
        const id = got.id; if (!id) { if (!icons && out.length && ++miss === 2) break; continue; }
        // Seul un nom lu en entier est mémorisé : une lecture approximative répétée ne doit pas s'installer.
        const full = meta.traits[id]; if (icon && got.raw !== "icône" && full && [full.name, full.alt].some((x) => plain(got.raw).includes(plain(x)))) this.learn(icon, id);
        const min = meta.traits[id]?.min; let n: number | null = null;
        if (!active) n = idleDigit(low(t.under), min) ?? idleCount(min === 2 ? "" : await this.one(low, k + "s", t.under, w), min) ?? idleCount(await this.one(crop, k + "r", t.under, w), min);
        else if (carriers.get(id) === 1) n = 1;
        else {
          // Pastille du nombre : comparée aux chiffres du jeu. À défaut, on recoupe plusieurs lectures. Un nombre impossible pour ce trait est écarté.
          const top = (carriers.get(id) ?? 9) + 2, fits = (v: number | null) => !!v && v >= (min ?? 1) && v <= top, votes = new Map<number, number>();
          n = pillNumber(crop(t.count)); if (!fits(n)) n = pillNumber(clean(t.count)); if (!fits(n)) n = null;
          const hint = n ? null : pillNumber(crop(t.count), 0.5) ?? pillNumber(clean(t.count), 0.5); if (fits(hint)) votes.set(hint!, 1);
          if (!n) for (const [c, wk, s] of [[crop, this.digits, "n"], [crop, w, "n"], [clean, this.digits, "cn"], [clean, w, "cn"]] as const) { const v = parseNumber(await this.one(c, k + s, t.count, wk), 12); if (fits(v)) votes.set(v!, (votes.get(v!) ?? 0) + 1); }
          n ??= [...votes].filter(([, c]) => c >= 2).sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
        }
        miss = 0; ref = Math.max(ref, light);
        if (n && !out.some((x) => x.id === id)) out.push({ id, n, raw: got.raw, row: t });
      }
      if (icons) {
        const more = lists[ph]![last + 1]; this.seen = icons.rows.size;
        if (more) { const z = more.hex, p: Zone = { x: z.x + z.w * 0.26, y: z.y + z.h * 0.3, w: z.w * 0.48, h: z.h * 0.4 }; this.seen += this.more = parseMore(await this.one(clean, `plus${ph}`, p, w)); }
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
    return { round: parseRound(round), level: parseLevel(level), gold: parseNumber(gold, 300), shop: readable ? shop : null, traits: rows.length ? Object.fromEntries(rows.map((r) => [r.id, r.n])) : null, traitRows: rows.length ? this.seen : null, ...(rows.length && this.more ? { traitMore: this.more } : {}), ...(raw ? { rows } : {}) };
  }
  async close() { await Promise.all([this.text.terminate(), this.digits.terminate(), this.side.terminate()]); }
}
