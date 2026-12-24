import type { Meta } from "./types";
export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
export function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}
/** Associe un texte lu à l'écran à un champion. Renvoie null en cas de doute plutôt que de deviner. */
export function matchUnit(text: string, meta: Meta): string | null {
  const t = plain(text);
  if (t.length < 2) return null;
  let best: { id: string; d: number } | null = null, second = Infinity;
  for (const u of Object.values(meta.units)) {
    const d = distance(t, plain(u.name));
    if (!best || d < best.d) { second = best?.d ?? Infinity; best = { id: u.id, d }; } else if (d < second) second = d;
  }
  if (!best) return null;
  const len = plain(meta.units[best.id]!.name).length;
  const allowed = len <= 3 ? 0 : len <= 5 ? 1 : 2;
  return best.d <= allowed && best.d < second ? best.id : null;
}
/** Recherche au clavier : début de nom d'abord, puis n'importe où. */
export function search<T extends { name: string }>(q: string, all: T[], max = 8): T[] {
  const p = plain(q);
  if (!p) return [];
  return all.filter((x) => plain(x.name).includes(p)).sort((a, b) => Number(plain(b.name).startsWith(p)) - Number(plain(a.name).startsWith(p)) || a.name.localeCompare(b.name)).slice(0, max);
}
