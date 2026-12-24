import type { GameState, Meta } from "./types";
import { interest, roundIndex, starOf } from "./rules";
import { usualLevel } from "./live";

export interface RoundLog { round: string; level: number; gold: number; owned: Record<string, number>; seen: Record<string, number>; bought: string[]; rolls: number; top: string | null; pinned: string | null; items: string[] }
export interface GameLog { id: string; startedAt: number; endedAt: number | null; set: string; placement: number | null; finalComp: string | null; rounds: RoundLog[] }
export interface Finding { kind: "bien" | "mal" | "info"; title: string; detail: string }

export function logRound(log: GameLog, st: GameState, ev: { bought: string[]; rerolled: boolean; top: string | null }): void {
  let r = log.rounds.find((x) => x.round === st.round);
  if (!r) { r = { round: st.round, level: st.level, gold: st.gold, owned: {}, seen: {}, bought: [], rolls: 0, top: null, pinned: null, items: [] }; log.rounds.push(r); }
  r.level = st.level; r.gold = st.gold; r.owned = { ...st.owned }; r.top = ev.top; r.pinned = st.pinned; r.items = [...st.items];
  r.bought.push(...ev.bought);
  if (ev.rerolled) r.rolls++;
  const now = new Map<string, number>();
  for (const u of st.shop) if (u) now.set(u, (now.get(u) ?? 0) + 1);
  for (const [u, n] of now) r.seen[u] = Math.max(r.seen[u] ?? 0, n);
}

/** Compo du board final : celle dont les champions couvrent le mieux ce que tu possèdes à la fin. */
export function detectFinal(owned: Record<string, number>, meta: Meta): string | null {
  let best: { id: string; s: number } | null = null;
  for (const c of meta.comps) {
    const s = c.units.reduce((n, u) => n + (owned[u.id] ? u.presence * (1 + u.carry) : 0), 0) / c.units.reduce((n, u) => n + u.presence * (1 + u.carry), 0);
    if (!best || s > best.s) best = { id: c.id, s };
  }
  return best && best.s >= 0.35 ? best.id : null;
}

export function analyse(log: GameLog, meta: Meta): Finding[] {
  const out: Finding[] = [], rounds = [...log.rounds].sort((a, b) => roundIndex(a.round) - roundIndex(b.round));
  const last = rounds.at(-1);
  if (!last) return out;
  const comp = meta.comps.find((c) => c.id === (log.finalComp ?? detectFinal(last.owned, meta)));
  const avg = (x: number) => x.toFixed(2).replace(".", ",");
  if (comp) {
    const p = log.placement;
    out.push({ kind: p === null ? "info" : p <= 4 ? "bien" : "mal", title: `Compo jouée : ${comp.name}`, detail: `Moyenne de la compo : ${avg(comp.avg)} sur ${comp.count.toLocaleString("fr-FR")} parties.${p === null ? "" : ` Toi : ${p}${p === 1 ? "er" : "e"}.`}` });
    const late = rounds.filter((r) => { const u = usualLevel(comp, r.round); return u !== null && r.level < u && roundIndex(r.round) >= 32; });
    if (late.length >= 2) out.push({ kind: "mal", title: `En retard de niveau sur ${late.length} rounds`, detail: `Premier écart au ${late[0]!.round} : niveau ${late[0]!.level}, contre ${usualLevel(comp, late[0]!.round)} d'habitude.` });
    else if (rounds.some((r) => roundIndex(r.round) >= 41)) out.push({ kind: "bien", title: "Niveaux dans le rythme", detail: "Tu as suivi le tempo habituel de cette compo." });

    const missed: { name: string; round: string; n: number; key: boolean }[] = [];
    for (const [i, r] of rounds.entries()) for (const [u, n] of Object.entries(r.seen)) {
      const cu = comp.units.find((x) => x.id === u), had = rounds[i - 1]?.owned[u] ?? 0;
      const got = r.bought.filter((x) => x === u).length, unit = meta.units[u];
      if (!cu || !unit || got >= n) continue;
      const goal = cu.star >= 3 ? 9 : 3;
      if (had + got < goal && r.gold >= unit.cost * (n - got)) missed.push({ name: unit.name, round: r.round, n: n - got, key: starOf(had + n) > starOf(had + got) });
    }
    if (missed.length) {
      const names = [...missed].sort((a, b) => Number(b.key) - Number(a.key)).slice(0, 3).map((m) => `${m.n > 1 ? `${m.n} ` : ""}${m.name} au ${m.round}${m.key ? " (étoile manquée)" : ""}`);
      out.push({ kind: missed.some((m) => m.key) ? "mal" : "info", title: `${missed.length} occasion${missed.length > 1 ? "s" : ""} laissée${missed.length > 1 ? "s" : ""} en boutique`, detail: `Champions de ta compo finale vus sans être pris, avec l'or disponible : ${names.join(", ")}.` });
    }
    const first = rounds.find((r) => r.top === comp.id);
    if (first) out.push({ kind: "info", title: `Compo repérée dès le ${first.round}`, detail: "Premier round où elle était en tête de ton classement." });
  }
  const mid = rounds.filter((r) => roundIndex(r.round) >= 31 && roundIndex(r.round) <= 41);
  if (mid.length >= 3) {
    const lost = mid.reduce((s, r) => s + 5 - interest(r.gold), 0);
    out.push({ kind: lost / mid.length > 3.5 ? "mal" : "info", title: `${lost} or d'intérêt non touché du 3-1 au 4-1`, detail: `En moyenne ${(5 - lost / mid.length).toFixed(1).replace(".", ",")} or d'intérêt par round sur 5 possibles.` });
  }
  const tops = rounds.map((r) => r.top).filter((x): x is string => !!x);
  const pivots = tops.filter((t, i) => i > 0 && t !== tops[i - 1]).length;
  if (pivots) out.push({ kind: "info", title: `${pivots} changement${pivots > 1 ? "s" : ""} de compo en tête`, detail: "Nombre de fois où la meilleure piste a changé d'un round à l'autre." });
  if (last.gold >= 20) out.push({ kind: "mal", title: `Partie finie avec ${last.gold} or`, detail: `Soit ${Math.floor(last.gold / 2)} rolls non utilisés.` });
  return out;
}

export interface Trend { games: number; avg: number | null; top4: number | null; byComp: { name: string; games: number; avg: number; meta: number }[]; habits: { title: string; games: number }[] }
export function trends(logs: GameLog[], meta: Meta): Trend {
  const placed = logs.filter((l) => l.placement !== null), by = new Map<string, number[]>(), habits = new Map<string, number>();
  const label = (t: string) => t.replace(/\d+ /g, "").replace(/ sur rounds$/, "").replace(/^occasions? laissées? en boutique/, "Occasions laissées en boutique").replace(/^or d'intérêt.*/, "Peu d'intérêts touchés").replace(/avec or$/, "avec beaucoup d'or");
  for (const l of placed) {
    const id = l.finalComp ?? detectFinal(l.rounds.at(-1)?.owned ?? {}, meta);
    if (id) by.set(id, [...(by.get(id) ?? []), l.placement!]);
  }
  for (const l of logs) for (const f of new Set(analyse(l, meta).filter((f) => f.kind === "mal" && !f.title.startsWith("Compo jouée")).map((f) => label(f.title)))) habits.set(f, (habits.get(f) ?? 0) + 1);
  const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
  return {
    games: logs.length, avg: placed.length ? mean(placed.map((l) => l.placement!)) : null, top4: placed.length ? placed.filter((l) => l.placement! <= 4).length / placed.length : null,
    byComp: [...by].map(([id, p]) => { const c = meta.comps.find((c) => c.id === id); return { name: c?.name ?? "Compo hors méta", games: p.length, avg: mean(p), meta: c?.avg ?? 4.5 }; }).sort((a, b) => b.games - a.games),
    habits: [...habits].map(([title, games]) => ({ title, games })).sort((a, b) => b.games - a.games),
  };
}
