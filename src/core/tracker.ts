import type { GameState, Meta } from "./types";
import { roundIndex } from "./rules";

/** Une lecture d'écran. null = illisible, ne pas interpréter. Case de boutique : null = vide, "?" = texte non reconnu. */
export interface Frame { round: string | null; level: number | null; gold: number | null; shop: (string | null)[] | null; traits?: Record<string, number> | null }
export interface Change { bought: string[]; rerolled: boolean; newRound: boolean; newGame: boolean }

/**
 * Déduit les achats en comparant deux lectures : une case qui se vide pendant que les autres
 * ne bougent pas est un achat, confirmé par la baisse d'or. Une boutique qui change est un roll
 * ou un nouveau round.
 */
export class Tracker {
  private pending: string | null = null;
  private odd = { round: "", n: 0 };
  private seenTraits = { key: "", n: 0 };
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
    // Une valeur n'est retenue que si deux lectures de suite donnent la même chose.
    const key = JSON.stringify({ ...f, traits: null });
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
    if (out.newGame) { st.owned = {}; st.components = []; st.items = []; st.augments = []; st.traits = {}; st.pinned = null; st.shop = f.shop ? [...f.shop] : [null, null, null, null, null]; }
    for (const u of out.bought) st.owned[u] = (st.owned[u] ?? 0) + 1;
    if (f.round) st.round = f.round;
    if (f.level && f.level >= 1 && f.level <= 10 && (out.newGame || f.level >= st.level && f.level - st.level <= 2 || st.level === 1 || this.odd.n >= 3 && out.newRound)) st.level = f.level;
    if (f.traits) {
      // Regarder le board d'un adversaire affiche ses traits : on ne retient que ceux qui restent affichés.
      const k = JSON.stringify(f.traits);
      this.seenTraits = { key: k, n: this.seenTraits.key === k ? this.seenTraits.n + 1 : 1 };
      if (this.seenTraits.n >= 3) st.traits = { ...f.traits };
    }
    if (f.gold !== null && f.gold >= 0 && f.gold <= 300) st.gold = f.gold;
    return out;
  }
}
