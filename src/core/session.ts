import type { Command, History, View } from "./bridge";
import { computeLive, type Live } from "./live";
import { analyse, detectFinal, logRound, trends, type GameLog } from "./report";
import { starOf } from "./rules";
import { buildModel, type Model } from "./score";
import type { Inventory } from "./icons";
import { Stock } from "./stock";
import { Team, type Field } from "./team";
import { Tracker, type Frame } from "./tracker";
import { emptyState, type GameState, type Meta } from "./types";

/** La partie en cours : état, journal et calculs. Sans dépendance à Electron, donc testable. */
export class Session {
  state: GameState = emptyState();
  log: GameLog;
  live!: Live;
  private model!: Model; private tracker!: Tracker; private stock!: Stock; private team!: Team;
  constructor(public meta: Meta, public games: GameLog[] = [], private now = () => Date.now()) { this.log = this.freshLog(); this.setMeta(meta); }
  private freshLog(): GameLog { return { id: String(this.now()), startedAt: this.now(), endedAt: null, set: this.meta.set, placement: null, finalComp: null, rounds: [] }; }
  setMeta(m: Meta) { this.meta = m; this.model = buildModel(m.comps); this.tracker = new Tracker(m); this.stock = new Stock(m); this.team = new Team(m, this.model); this.recompute(); }
  /** Barres de vie vues sur le terrain : complète les champions déduits des traits. */
  field(f: Field): boolean { const ch = this.team.apply(this.state, f); if (ch) this.recompute(); return ch; }
  /** Objets lus à l'écran. `known` : ceux dont l'icône est connue. */
  inventory(inv: Inventory, known: Set<string>): boolean { const ch = this.stock.apply(this.state, inv, known); if (ch) this.recompute(); return ch; }
  get unknownItems(): string[] { return this.stock.unknown; }
  private recompute(ev: { bought: string[]; rerolled: boolean } = { bought: [], rerolled: false }) {
    this.live = computeLive(this.state, this.meta, this.model);
    if (this.state.round !== "1-1") logRound(this.log, this.state, { ...ev, top: this.live.ranked[0]?.comp.id ?? null });
  }
  frame(f: Frame): boolean {
    const before = JSON.stringify(this.state), old = structuredClone(this.state), ch = this.tracker.apply(this.state, f);
    if (ch.newGame) { this.stock = new Stock(this.meta); this.team = new Team(this.meta, this.model); const next = this.state; this.state = old; this.end(null); this.state = next; }
    const changed = JSON.stringify(this.state) !== before;
    for (const id of ch.bought) this.team.say(id, null);
    if (changed) this.recompute(ch);
    return changed;
  }
  end(placement: number | null) {
    if (this.log.rounds.length >= 3) {
      this.log.endedAt = this.now(); this.log.placement = placement;
      this.log.finalComp = this.state.pinned ?? detectFinal(this.log.rounds.at(-1)!.owned, this.meta);
      this.games.unshift(this.log);
    }
    this.state = emptyState(); this.log = this.freshLog(); this.stock = new Stock(this.meta); this.team = new Team(this.meta, this.model); this.recompute();
  }
  /** Renvoie faux si la commande ne concerne pas la partie. */
  command(c: Command): boolean {
    const s = this.state, bump = (a: string[], id: string, d: number) => { if (d > 0) a.push(id); else { const i = a.indexOf(id); if (i >= 0) a.splice(i, 1); } };
    let bought: string[] = [];
    switch (c.type) {
      case "set": if (c.round && /^\d-\d$/.test(c.round)) s.round = c.round; if (c.level) s.level = Math.min(10, Math.max(1, c.level)); if (c.gold !== undefined) s.gold = Math.max(0, c.gold); break;
      case "own": if (!this.meta.units[c.id]) return true; s.owned[c.id] = Math.min(9, Math.max(0, (s.owned[c.id] ?? 0) + c.delta)); if (!s.owned[c.id]) delete s.owned[c.id]; this.team.say(c.id, s.owned[c.id] ? null : false); break;
      case "onBoard": if (!this.meta.units[c.id]) return true; s.owned[c.id] ??= 1; s.maybe = []; this.team.say(c.id, true, s.traits); break;
      case "shop": s.shop[c.slot] = c.id && this.meta.units[c.id] ? c.id : null; break;
      case "buy": { const id = s.shop[c.slot], u = id ? this.meta.units[id] : undefined; if (!id || !u) return true; s.shop[c.slot] = null; s.owned[id] = Math.min(9, (s.owned[id] ?? 0) + 1); s.gold = Math.max(0, s.gold - u.cost); bought = [id]; break; }
      case "component": bump(s.components, c.id, c.delta); break;
      case "item": bump(s.items, c.id, c.delta); break;
      case "augment": s.augments = s.augments.filter((a) => a !== c.id); if (c.on && this.meta.augments[c.id]) s.augments = [...s.augments, c.id].slice(-3); break;
      case "pin": s.pinned = c.id; break;
      case "newGame": this.end(null); return true;
      case "endGame": this.end(c.placement); return true;
      case "placement": { const g = this.games.find((g) => g.id === c.id); if (g && c.placement >= 1 && c.placement <= 8) g.placement = c.placement; return true; }
      case "deleteGame": this.games = this.games.filter((g) => g.id !== c.id); return true;
      default: return false;
    }
    this.recompute({ bought, rerolled: false });
    return true;
  }
  view(): Pick<View, "state" | "live"> {
    const { ranked, ...rest } = this.live, hi = ranked[0]?.score ?? 1, lo = ranked.at(-1)?.score ?? 0;
    return { state: this.state, live: { ...rest, ranked: ranked.map((r) => ({ id: r.comp.id, have: r.have.length, inShop: r.inShop.length, units: r.comp.units.length, items: r.itemsReady.length, itemsTotal: r.itemsTotal, bar: Math.round((100 * (r.score - lo)) / (hi - lo || 1)) })) } };
  }
  history(): History {
    return { games: this.games.map((log) => ({ log, compName: this.meta.comps.find((c) => c.id === log.finalComp)?.name ?? null, findings: analyse(log, this.meta) })), trend: trends(this.games, this.meta) };
  }
  stars(id: string) { return starOf(this.state.owned[id] ?? 0); }
}
