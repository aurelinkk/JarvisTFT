import type { Meta } from "./types";
export const plain = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, "e").replace(/[^a-z0-9]/g, "");
export function distance(a: string, b: string): number {
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j]! + 1, cur[j - 1]! + 1, prev[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length]!;
}
type Named = { id: string; name: string; alt: string };
/** Associe un texte lu à l'écran à un nom connu, dans l'une ou l'autre langue. null en cas de doute plutôt que de deviner. */
export function matchName(text: string, all: Iterable<Named>, shortTypo = false): string | null {
  const t = plain(text);
  if (t.length < 2) return null;
  const names = [...all];
  let best: { id: string; d: number; len: number } | null = null, second = Infinity;
  for (const x of names) {
    const a = plain(x.name), b = plain(x.alt), da = distance(t, a), db = b === a ? da : distance(t, b), d = Math.min(da, db), len = (da <= db ? a : b).length;
    if (!best || d < best.d) { second = best?.d ?? Infinity; best = { id: x.id, d, len }; } else if (d < second) second = d;
  }
  if (!best) return null;
  // Nom coupé d'un côté : accepté s'il ne peut s'agir que d'un seul nom.
  if (t.length >= 5 && best.d > 2) {
    const part = names.filter((x) => [plain(x.name), plain(x.alt)].some((n) => n.startsWith(t) || n.endsWith(t)));
    if (part.length === 1) return part[0]!.id;
  }
  const allowed = best.len <= 3 ? Number(shortTypo && best.len === 3) : best.len <= 5 ? 1 : 2;
  return best.d <= allowed && best.d < second ? best.id : null;
}
export const matchUnit = (text: string, meta: Meta) => matchName(text, Object.values(meta.units));
/** Recherche au clavier : début de nom d'abord, puis n'importe où. */
export function search<T extends { name: string; alt?: string }>(q: string, all: T[], max = 8): T[] {
  const p = plain(q);
  if (!p) return [];
  return all.filter((x) => plain(x.name).includes(p) || (x.alt && plain(x.alt).includes(p))).sort((a, b) => Number(plain(b.name).startsWith(p)) - Number(plain(a.name).startsWith(p)) || a.name.localeCompare(b.name)).slice(0, max);
}
