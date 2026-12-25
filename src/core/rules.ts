import type { Unit } from "./types";

/**
 * Chances par coût (1 à 5) à chaque niveau, Set 19.
 * Niveau 7 : 16/30/43/10/1, valeur du patch 16.4 reprise par la plupart des tables du Set 19.
 */
export const SHOP_ODDS: Record<number, number[]> = {
  1: [100, 0, 0, 0, 0], 2: [100, 0, 0, 0, 0], 3: [75, 25, 0, 0, 0], 4: [55, 30, 15, 0, 0],
  5: [45, 33, 20, 2, 0], 6: [30, 40, 25, 5, 0], 7: [16, 30, 43, 10, 1], 8: [15, 20, 32, 30, 3],
  9: [10, 17, 25, 33, 15], 10: [5, 10, 20, 40, 25],
};
/** XP pour passer du niveau indiqué au suivant. */
export const XP_NEXT: Record<number, number> = { 1: 2, 2: 2, 3: 6, 4: 10, 5: 20, 6: 36, 7: 60, 8: 66, 9: 68 };
export const POOL = [30, 25, 18, 10, 9];
export const REROLL_COST = 2;
export const SHOP_SLOTS = 5;

export const roundIndex = (r: string): number => {
  const m = /^(\d+)-(\d+)$/.exec(r);
  return m ? Number(m[1]) * 10 + Number(m[2]) : 0;
};
export const interest = (gold: number) => Math.min(5, Math.floor(Math.max(0, gold) / 10));
export const starOf = (copies: number) => (copies >= 9 ? 3 : copies >= 3 ? 2 : copies >= 1 ? 1 : 0);

/**
 * Probabilité de voir au moins `want` exemplaires d'un champion en dépensant `gold` en rolls.
 * Approximation binomiale : on ne connaît que tes propres exemplaires, pas ceux des adversaires.
 */
export function hitChance(unit: Unit, level: number, gold: number, want: number, owned: number, units: Record<string, Unit>): number | null {
  const pool = POOL[unit.cost - 1];
  const odds = SHOP_ODDS[level]?.[unit.cost - 1];
  if (pool === undefined || odds === undefined) return null;
  const sameCost = Object.values(units).filter((u) => u.cost === unit.cost).length;
  const left = Math.max(0, pool - owned);
  if (left < want) return 0;
  const p = (odds / 100) * (left / (sameCost * pool - owned));
  const n = Math.floor(gold / REROLL_COST) * SHOP_SLOTS;
  let miss = 0, term = Math.pow(1 - p, n);
  for (let k = 0; k < want; k++) {
    miss += term;
    term *= ((n - k) / (k + 1)) * (p / (1 - p));
  }
  return Math.min(1, Math.max(0, 1 - miss));
}
