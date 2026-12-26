export type Lang = "fr" | "en";
/** `name` est affiché dans la langue choisie, `alt` est le nom dans l'autre langue (lecture et recherche acceptent les deux). */
export interface Unit { id: string; name: string; alt: string; cost: number; traits: string[] }
export interface Item { id: string; name: string; alt: string; recipe: string[] }
export interface Augment { id: string; name: string; alt: string; traits: string[] }
export interface Trait { id: string; name: string; alt: string;
  /** Premier palier. Un trait affiché en gris a forcément moins de champions que ça. */
  min?: number;
  /** Donné à des champions différents à chaque partie (Collab) : ne dit rien des champions posés. */
  varies?: boolean }

export interface CompUnit {
  id: string;
  /** Part des parties où ce champion porte 3 objets. */
  carry: number;
  /** Niveau d'étoiles le plus fréquent en fin de partie. */
  star: number;
  /** Part des parties de la compo où il est présent. */
  presence: number;
}
export interface Board { units: string[]; avg: number; count: number }
export interface Comp {
  id: string;
  name: string;
  /** Traits et champions qui composent le nom. */
  label: string[];
  /** « Reroll niv. 6 », « Fast 8 »… selon le classement de MetaTFT. */
  style: string;
  avg: number;
  count: number;
  /** Évolution récente du placement moyen (négatif = la compo progresse). */
  trend: number;
  units: CompUnit[];
  traits: { id: string; tier: number }[];
  builds: { unit: string; items: string[]; count: number; avg: number }[];
  early: Record<string, Board[]>;
  boards: Record<string, Board[]>;
  /** Round où le niveau est atteint le plus souvent. */
  levels: { level: number; round: string }[];
  /** Part des rolls faits à chaque niveau. */
  rolls: Record<string, number>;
  /** Case la plus jouée par champion (1 à 28). */
  cells: Record<string, number>;
}
export interface Meta {
  format: 3;
  lang: Lang;
  set: string;
  updatedAt: number;
  fetchedAt: number;
  units: Record<string, Unit>;
  items: Record<string, Item>;
  augments: Record<string, Augment>;
  traits: Record<string, Trait>;
  comps: Comp[];
}

export interface GameState {
  round: string;
  level: number;
  gold: number;
  /** Nombre d'exemplaires possédés par champion (3 = 2 étoiles, 9 = 3 étoiles). */
  owned: Record<string, number>;
  /** Champions posés sur le terrain, déduits des traits. `star` null : étoiles incertaines. */
  board: { id: string; star: number | null }[];
  /** Champions possibles entre lesquels les traits ne tranchent pas. */
  maybe: string[];
  shop: (string | null)[];
  /** Composants en réserve, avec répétitions. */
  components: string[];
  /** Objets déjà assemblés. */
  items: string[];
  augments: string[];
  /** Traits lus à gauche de l'écran, avec leur nombre. */
  traits: Record<string, number>;
  /** Lignes de trait présentes à l'écran mais illisibles. null : on ne sait pas. */
  hidden: number | null;
  /** Toutes sont sous le « N+ » du panneau. */
  over: boolean;
  /** Compo épinglée par le joueur. */
  pinned: string | null;
}
export const emptyState = (): GameState => ({
  round: "1-1", level: 1, gold: 0, owned: {}, board: [], maybe: [], shop: [null, null, null, null, null],
  components: [], items: [], augments: [], traits: {}, hidden: null, over: false, pinned: null,
});
