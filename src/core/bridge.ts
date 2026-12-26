import type { GameState } from "./types";
import type { Live } from "./live";
import type { Finding, GameLog, Trend } from "./report";
import type { Zones } from "./scan";
/** Contrat entre le processus principal et les fenêtres. */
export interface LiveRow { id: string; have: number; inShop: number; units: number; items: number; itemsTotal: number; bar: number }
/** `attente` : trouvée pendant une partie, téléchargée ensuite. `manuelle` : copie non installée, qui ne peut pas se remplacer. */
export interface AppUpdate { version: string; state: "aucune" | "recherche" | "attente" | "telechargement" | "prete" | "erreur" | "manuelle"; next: string | null; percent: number; message: string }
export interface View {
  state: GameState;
  live: Omit<Live, "ranked"> & { ranked: LiveRow[] };
  scan: { on: boolean; status: string; ok: boolean; manual: boolean };
  /** Icônes d'objets à nommer, en images. */
  unknownItems: { rgb: string; image: string }[];
  /** Nombre d'icônes nommées par le joueur. */
  learnedItems: number;
  lang: "fr" | "en";
  app: AppUpdate;
  data: { set: string; updatedAt: number; fetchedAt: number; comps: number; status: string };
  overlay: { visible: boolean; locked: boolean };
}
export type Command =
  | { type: "set"; round?: string; level?: number; gold?: number }
  | { type: "own"; id: string; delta: number }
  /** Le joueur précise quel champion est sur son terrain, quand les traits ne suffisent pas. */
  | { type: "onBoard"; id: string }
  | { type: "shop"; slot: number; id: string | null }
  | { type: "buy"; slot: number }
  | { type: "component"; id: string; delta: number }
  | { type: "item"; id: string; delta: number }
  /** Nomme une icône inconnue. `id` null : à ignorer, ce n'est pas un objet à équiper. */
  | { type: "learnItem"; rgb: string; id: string | null } | { type: "forgetItems" }
  | { type: "augment"; id: string; on: boolean }
  | { type: "pin"; id: string | null }
  | { type: "newGame" } | { type: "endGame"; placement: number | null }
  | { type: "scan"; on: boolean } | { type: "saveShot"; displayId: string } | { type: "overlay"; visible?: boolean; locked?: boolean } | { type: "overlayFocus"; on: boolean }
  | { type: "refresh" } | { type: "appCheck" } | { type: "appInstall" } | { type: "lang"; lang: "fr" | "en" } | { type: "zones"; zones: Zones | null; displayId: string } | { type: "placement"; id: string; placement: number } | { type: "deleteGame"; id: string };
export interface History { games: { log: GameLog; compName: string | null; findings: Finding[] }[]; trend: Trend }
export interface Shot { image: string; displayId: string; zones: Zones }
/** Résultat de la vérification sur une capture : extrait d'image, texte brut et interprétation de chaque zone. */
export interface Check { score: number; place: string; rows: { key: string; label: string; image: string; raw: string; value: string }[] }
export interface Bridge {
  meta(): Promise<import("./types").Meta>;
  view(): Promise<View>;
  send(c: Command): void;
  history(): Promise<History>;
  capture(): Promise<Shot[]>;
  /** Lit la capture déjà prise, pas l'écran du moment. */
  check(displayId: string, zones: Zones): Promise<Check>;
  onView(cb: (v: View) => void): void;
  onMeta(cb: () => void): void;
}
