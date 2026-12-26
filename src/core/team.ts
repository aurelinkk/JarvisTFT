import { deduce, type Deduced } from "./board";
import { lateness, type Model } from "./score";
import { assignStars, fitTeam, habits, type Habits, type Piece } from "./stars";
import type { GameState, Meta } from "./types";

/** Lecture du terrain : barres des champions posés (null si certaines sont cachées ou blessées) et nombre de barres au banc. */
export interface Field { pieces: Piece[] | null; bench: number }
/** À partir de quelle vraisemblance un champion, puis ses étoiles, sont affichés. */
const SURE = 0.85, SURE_STAR = 0.8;
const COPIES = [0, 1, 3, 9];

/** Trait apporté par un emblème, retrouvé par son nom anglais. */
export function emblemTrait(item: string, meta: Meta): string | null {
  const n = /^(.+) Emblem$/.exec(meta.items[item]?.alt ?? "")?.[1]; return n ? Object.values(meta.traits).find((t) => t.alt === n)?.id ?? null : null;
}
const usual = new WeakMap<Meta, Habits>();
export function readTeam(st: GameState, pieces: Piece[] | null, meta: Meta, model: Model, said: Record<string, boolean> = {}): { deduced: Deduced; team: string[]; stars: Map<string, number[]> | null } | null {
  const late = lateness(st.round), emblems = st.items.map((i) => emblemTrait(i, meta)).filter((t): t is string => !!t);
  const h = usual.get(meta) ?? habits(meta, () => 1); usual.set(meta, h);
  const fit = pieces ? (t: string[]) => fitTeam(pieces, t, meta, h, late, st.owned) : undefined;
  const deduced = deduce({ said, fit, hidden: st.hidden, traits: st.traits, size: pieces?.length || null, level: st.level, owned: st.owned, emblems }, meta, model, late); if (!deduced) return null;
  // Traits lus en partie seulement : l'équipe trouvée serait trop petite. Un champion d'écart reste possible (doublon, barre cachée).
  if (pieces ? Math.abs(deduced.best.length - pieces.length) > 1 : deduced.best.length < st.level - 2) return null;
  const team = deduced.units.filter((u) => u.p >= SURE).map((u) => u.id);
  let stars: Map<string, number[]> | null = null;
  if (pieces && deduced.p >= SURE) {
    // Les compos qui ressemblent à cette équipe disent qui se monte en 3 étoiles et qui porte quoi.
    const near = (c: string) => { const e = model.early.get(c), l = model.late.get(c); return deduced.best.reduce((p, u) => p * (0.05 + 0.95 * ((1 - late) * (e?.get(u) ?? 0) + late * (l?.get(u) ?? 0))), 1); };
    stars = assignStars(pieces, deduced.best, meta, habits(meta, near), late, st.owned);
  }
  return { deduced, team, stars };
}

/** Tient à jour les champions du terrain dans l'état de la partie. */
export class Team {
  private last = ""; private same = 0; private done = "";
  /** Champions connus seulement par déduction, avec le dernier round où ils étaient posés. */
  private guessed = new Map<string, number>();
  private rounds = 0; private round = ""; private bag = ""; private calm = 0;
  private said: Record<string, boolean> = {};
  constructor(private meta: Meta, private model: Model) {}
  /** Traits au moment où le joueur a dit « il est sur mon board » : s'ils baissent, le champion a pu partir. */
  private when = new Map<string, Record<string, number>>();
  /** Le joueur dit qu'un champion est sur le terrain ou qu'il ne l'a pas : ça prime sur la déduction. null : à nouveau inconnu. */
  say(id: string, here: boolean | null, traits: Record<string, number> = {}) {
    if (here === null) delete this.said[id]; else this.said[id] = here;
    if (here) this.when.set(id, { ...traits }); else this.when.delete(id);
    this.guessed.delete(id); this.done = "";
  }
  private memo(key: string, st: GameState) { return key + JSON.stringify([st.owned, st.round, st.items, this.calm >= 4]); }
  apply(st: GameState, f: Field): boolean {
    if (st.round !== this.round) { this.round = st.round; this.rounds++; }
    for (const [id, was] of this.when) if (this.meta.units[id]!.traits.some((t) => (st.traits[t] ?? 0) < (was[t] ?? 0))) { delete this.said[id]; this.when.delete(id); }
    // Un champion tout juste acheté met un instant à apparaître au banc.
    const bag = JSON.stringify(st.owned); this.calm = bag === this.bag ? this.calm + 1 : 0; this.bag = bag;
    if (!Object.keys(st.traits).length) return false;
    const key = JSON.stringify([st.traits, st.hidden, f.pieces, f.bench, st.level]); this.same = key === this.last ? this.same + 1 : 1; this.last = key;
    const memo = this.memo(key, st); if (this.same < 2 || memo === this.done) return false;
    const r = readTeam(st, f.pieces, this.meta, this.model, this.said); if (!r) return false;
    // Une équipe qui n'a presque rien à voir avec la tienne : tu regardes sans doute un adversaire.
    const mine = st.board.map((b) => b.id), common = r.team.filter((u) => mine.includes(u)).length;
    if (mine.length >= 3 && common < Math.min(mine.length, r.team.length || 1) / 2 && this.same < 20) return false;
    const before = JSON.stringify([st.board, st.maybe, st.owned]);
    st.board = r.team.map((id) => { const p = r.stars?.get(id), i = p ? p.indexOf(Math.max(...p)) : -1, known = st.board.find((b) => b.id === id)?.star ?? null; return { id, star: p && p[i]! >= SURE_STAR ? i + 1 : known }; })
      .sort((a, b) => (this.meta.units[a.id]!.cost - this.meta.units[b.id]!.cost) || a.id.localeCompare(b.id));
    st.maybe = r.deduced.units.filter((u) => u.p < SURE && u.p >= 0.1).slice(0, 4).map((u) => u.id);
    for (const { id, star } of st.board) {
      const n = star ? COPIES[star]! : 1; if (!st.owned[id] || this.guessed.has(id)) this.guessed.set(id, this.rounds);
      if ((st.owned[id] ?? 0) < n) st.owned[id] = n;
    }
    // Plus personne au banc : ce qui n'est pas sur le terrain a été vendu. Sinon, un champion seulement déduit s'oublie au bout de deux rounds.
    if (r.deduced.p >= SURE) for (const id of Object.keys(st.owned)) if (!r.deduced.best.includes(id)) {
      const g = this.guessed.get(id); if (f.pieces && !f.bench && this.calm >= 4 || g !== undefined && this.rounds - g >= 2) { delete st.owned[id]; this.guessed.delete(id); }
    }
    this.done = this.memo(key, st); this.bag = JSON.stringify(st.owned);
    return JSON.stringify([st.board, st.maybe, st.owned]) !== before;
  }
}
