import type { Inventory } from "./icons";
import type { GameState, Meta } from "./types";

const minus = (a: string[], b: string[]) => { const left = [...b]; return a.filter((x) => { const i = left.indexOf(x); if (i < 0) return true; left.splice(i, 1); return false; }); };
const keyOf = (items: string[], parts: string[]) => `${[...items].sort()}|${[...parts].sort()}`;

/**
 * Reporte les objets lus à l'écran dans l'état de la partie. En TFT on ne perd presque jamais un objet : un gain est cru
 * tout de suite, une perte seulement si elle dure, car elle vient presque toujours d'un champion caché ou du board d'un adversaire.
 */
export class Stock {
  private last = ""; private same = 0; private past: string[] = []; private strange = 0;
  /** Icônes que l'appli ne connaît pas, à nommer par le joueur. */
  unknown: string[] = [];
  constructor(private meta: Meta) {}
  /** `known` : objets dont l'icône est connue. Les autres, saisis à la main, ne sont jamais retirés. */
  apply(st: GameState, inv: Inventory, known: Set<string>): boolean {
    const key = keyOf(inv.items, inv.parts);
    this.same = key === this.last ? this.same + 1 : 1; this.last = key;
    this.strange = inv.unknown.length ? this.strange + 1 : 0;
    const before = this.unknown.length; if (!inv.unknown.length || this.strange >= 3) this.unknown = inv.unknown.slice(0, 4);
    const moved = before !== this.unknown.length;
    const mine = st.items.filter((i) => known.has(i)), hand = st.items.filter((i) => !known.has(i)), cur = keyOf(mine, st.components);
    if (key === cur) { this.remember(cur); return moved; }
    const made = minus(inv.items, mine), used = made.flatMap((i) => this.meta.items[i]?.recipe ?? []);
    const lost = minus(mine, inv.items).length + minus(minus(st.components, inv.parts), used).length;
    const weight = (i: string[], p: string[]) => 2 * i.length + p.length, more = weight(inv.items, inv.parts) - weight(mine, st.components);
    // Retour à un inventaire déjà vu : fin d'un coup d'œil chez un adversaire.
    const need = this.past.includes(key) ? 3 : lost ? (inv.partial ? Infinity : 12) : more > 5 && cur !== "|" ? 12 : 2;
    if (this.same < need) return moved;
    st.items = [...inv.items, ...hand]; st.components = [...inv.parts]; this.remember(key);
    return true;
  }
  private remember(key: string) { if (key !== "|") this.past = [key, ...this.past.filter((x) => x !== key)].slice(0, 3); }
}
