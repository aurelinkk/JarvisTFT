import type { GameState, Meta } from "./types";
import { roundIndex } from "./rules";

/** Une lecture d'écran. null = illisible, ne pas interpréter. Case de boutique : null = vide, "?" = texte non reconnu. */
export interface Frame { round: string | null; level: number | null; gold: number | null; shop: (string | null)[] | null; traits?: Record<string, number> | null; /** Lignes du panneau de traits, lues ou non. */ traitRows?: number | null; /** Dont celles sous le « N+ ». */ traitMore?: number }
export interface Change { bought: string[]; rerolled: boolean; newRound: boolean; newGame: boolean }

/**
 * Déduit les achats en comparant deux lectures : une case qui se vide pendant que les autres
 * ne bougent pas est un achat, confirmé par la baisse d'or. Une boutique qui change est un roll
 * ou un nouveau round.
 */
export class Tracker {
  private pending: string | null = null;
  private odd = { round: "", n: 0 };
  private jumps = 0;
  private oddLevel = { v: 0, n: 0 };
  private reads: Record<string, number>[] = []; private rows: number[] = [];
  constructor(private meta: Meta) {}

  /** Lecture qui se confirme elle-même : baisse d'or égale au prix des cases vidées, ou boutique neuve lue en entier. */
  private certain(st: GameState, f: Frame): boolean {
    if (!f.shop || f.gold === null || (f.round && f.round !== st.round)) return false;
    if (f.shop.every((u) => u && u !== "?") && f.shop.every((u, i) => u !== st.shop[i]) && st.gold - f.gold >= 0) return true;
    let cost = 0;
    for (const [i, u] of f.shop.entries()) { const old = st.shop[i]; if (u === old) continue; if (u || !old) return false; cost += this.meta.units[old]?.cost ?? 0; }
    return cost > 0 && st.gold - f.gold === cost;
  }

  apply(st: GameState, f: Frame): Change {
    const out: Change = { bought: [], rerolled: false, newRound: false, newGame: false };
    if (f.shop?.includes("?") && f.gold !== null && f.gold < st.gold && (!f.round || f.round === st.round)) {
      // Case devenue illisible et or en baisse du prix exact : c'est un achat, même si le fond de la case vide trompe la lecture.
      const gone = f.shop.map((u, i) => (u === "?" && st.shop[i] ? i : -1)).filter((i) => i >= 0), rest = f.shop.every((u, i) => u === "?" || u === st.shop[i]);
      if (rest && gone.length && gone.reduce((s, i) => s + (this.meta.units[st.shop[i]!]?.cost ?? 0), 0) === st.gold - f.gold) f = { ...f, shop: f.shop.map((u) => (u === "?" ? null : u)) };
    }
    // L'or ne bondit pas de plus de 60 d'un coup : sans doute une fenêtre posée sur le jeu. Retenu seulement si ça dure.
    if (f.gold !== null && f.gold - st.gold > 60 && st.round !== "1-1" && ++this.jumps < 12) f = { ...f, gold: null }; else this.jumps = 0;
    // Une valeur n'est retenue que si deux lectures de suite donnent la même chose.
    const key = JSON.stringify({ ...f, traits: null, traitRows: null, traitMore: 0 });
    if (key !== this.pending && !this.certain(st, f)) { this.pending = key; return out; }
    this.pending = key;

    if (f.round && f.round !== st.round) {
      const from = roundIndex(st.round), to = roundIndex(f.round);
      this.odd = { round: f.round, n: this.odd.round === f.round ? this.odd.n + 1 : 1 };
      const sure = this.odd.n >= 3, idle = st.round === "1-1" && !Object.keys(st.owned).length;
      if (to < from && (to <= 13 || sure)) out.newGame = true;
      // Lancé en pleine partie, ou lecture arrêtée un moment : on suit dès que la valeur se répète.
      else if (to - from <= 20 && to > from || idle || sure) out.newRound = true;
      else f = { ...f, round: null };
    }
    const goldBefore = st.gold;
    if (f.shop?.includes("?")) {
      // Une case illisible garde sa valeur connue si le reste de la boutique n'a pas changé.
      const same = f.shop.every((u, i) => u === "?" || !u || u === st.shop[i]);
      f = { ...f, shop: f.shop.map((u, i) => (u === "?" ? (same ? st.shop[i]! : null) : u)) };
    }
    if (f.shop && !out.newGame) {
      const before = st.shop, after = f.shop;
      const emptied = before.map((u, i) => (u && !after[i] ? i : -1)).filter((i) => i >= 0);
      const changed = after.some((u, i) => u && u !== before[i]);
      if (changed) out.rerolled = !out.newRound && before.some(Boolean);
      else if (emptied.length && emptied.length < 5 && !out.newRound) {
        const cost = emptied.reduce((s, i) => s + (this.meta.units[before[i]!]?.cost ?? 0), 0);
        // Sans l'or, impossible de distinguer un achat d'une lecture ratée.
        if (f.gold !== null && goldBefore - f.gold >= cost) for (const i of emptied) out.bought.push(before[i]!);
        else return out;
      }
      if (after.some(Boolean) || out.bought.length) st.shop = [...after];
    }
    if (out.newGame) { st.owned = {}; st.board = []; st.maybe = []; st.components = []; st.items = []; st.augments = []; st.traits = {}; st.hidden = null; st.over = false; this.reads = []; this.rows = []; st.pinned = null; st.shop = f.shop ? [...f.shop] : [null, null, null, null, null]; }
    for (const u of out.bought) st.owned[u] = (st.owned[u] ?? 0) + 1;
    if (f.round) st.round = f.round;
    if (out.newGame) { st.level = f.level ?? 1; this.oddLevel = { v: 0, n: 0 }; }
    else if (f.level && f.level >= 1 && f.level <= 10 && f.level !== st.level) {
      // Le niveau ne baisse pas et monte d'un ou deux à la fois. Une autre valeur n'est crue que si elle dure.
      this.oddLevel = { v: f.level, n: this.oddLevel.v === f.level ? this.oddLevel.n + 1 : 1 };
      if (f.level > st.level && f.level - st.level <= 2 || st.level === 1 || this.odd.n >= 3 && out.newRound || this.oddLevel.n >= 8) st.level = f.level;
    } else if (f.level) this.oddLevel = { v: 0, n: 0 };
    if (f.traits) {
      // Regarder le board d'un adversaire affiche ses traits : on ne retient que ce qui revient dans 3 des 4 dernières lectures.
      // Un trait connu, raté une fois à cause du décor animé, est gardé.
      this.reads = [...this.reads, f.traits].slice(-4);
      const next: Record<string, number> = {};
      for (const id of new Set(this.reads.flatMap((r) => Object.keys(r)))) {
        const seen = this.reads.map((r) => r[id]).filter((n): n is number => !!n), sure = seen.find((n) => seen.filter((x) => x === n).length >= 3);
        if (sure) next[id] = sure; else if (st.traits[id] && seen.length >= 2) next[id] = st.traits[id]!;
      }
      if (this.reads.length >= 3) st.traits = next;
      // Lignes vues à leur icône mais dont le nom n'a pas été lu : la déduction des champions en tient compte.
      this.rows = f.traitRows ? [...this.rows, f.traitRows].slice(-3) : [];
      st.hidden = this.rows.length === 3 && this.rows.every((n) => n === this.rows[0]) ? Math.max(0, this.rows[0]! - Object.keys(st.traits).length) : null;
      st.over = !!st.hidden && st.hidden === f.traitMore;
    }
    if (f.gold !== null && f.gold >= 0 && f.gold <= 300) st.gold = f.gold;
    return out;
  }
}
