import type { GameState } from "./types";
import type { Live } from "./live";
import type { Finding, GameLog, Trend } from "./report";
import type { Zones } from "./scan";
/** Contrat entre le processus principal et les fenêtres. */
export interface LiveRow { id: string; have: number; inShop: number; units: number; items: number; itemsTotal: number; bar: number }
export interface View {
  state: GameState;
  live: Omit<Live, "ranked"> & { ranked: LiveRow[] };
  scan: { on: boolean; status: string; calibrated: boolean };
  data: { set: string; updatedAt: number; fetchedAt: number; comps: number; status: string };
  overlay: { visible: boolean; locked: boolean };
}
export type Command =
  | { type: "set"; round?: string; level?: number; gold?: number }
  | { type: "own"; id: string; delta: number }
  | { type: "shop"; slot: number; id: string | null }
  | { type: "buy"; slot: number }
  | { type: "component"; id: string; delta: number }
  | { type: "item"; id: string; delta: number }
  | { type: "augment"; id: string; on: boolean }
  | { type: "pin"; id: string | null }
  | { type: "newGame" } | { type: "endGame"; placement: number | null }
  | { type: "scan"; on: boolean } | { type: "overlay"; visible?: boolean; locked?: boolean } | { type: "overlayFocus"; on: boolean }
  | { type: "refresh" } | { type: "zones"; zones: Zones; displayId: string } | { type: "placement"; id: string; placement: number } | { type: "deleteGame"; id: string };
export interface History { games: { log: GameLog; compName: string | null; findings: Finding[] }[]; trend: Trend }
export interface Shot { image: string; displayId: string; width: number; height: number; zones: Zones }
export interface Bridge {
  meta(): Promise<import("./types").Meta>;
  view(): Promise<View>;
  send(c: Command): void;
  history(): Promise<History>;
  capture(): Promise<Shot[]>;
  testZones(displayId: string, zones: Zones): Promise<{ round: string | null; level: number | null; gold: number | null; shop: (string | null)[] | null }>;
  onView(cb: (v: View) => void): void;
  onMeta(cb: () => void): void;
}
