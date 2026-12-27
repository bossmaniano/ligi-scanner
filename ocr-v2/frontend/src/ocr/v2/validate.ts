import type { Candidate } from "./classify";
import type { StatKey } from "./types";

export type Reads = Record<string, Candidate[] | null>; // "score.home", "possession.away", ...
export interface Validated {
  values: Record<string, number | null>;
  /** Probability mass of the chosen reading for each field (after joint selection). */
  confidence: Record<string, number>;
  issues: string[];
}
const lp = (c: Candidate) => Math.log(Math.max(c.p, 1e-6));

/**
 * Joint selection under constraints verified on real captures:
 *   possession home+away = 100 (+-1) | shotsOnTarget <= shots | goals <= shotsOnTarget | score <= 20 (flag only).
 * NOT used: 'home SOT = home goals + away saves'. It breaks on real data (4 of 8 sides in the WhatsApp fixtures), so it is not a constraint.
 */
export function validate(reads: Reads, scoreMax = 20): Validated {
  const values: Record<string, number | null> = {}, confidence: Record<string, number> = {}, issues: string[] = [];
  const top = (k: string): Candidate[] => reads[k] ?? [];
  const take = (k: string, c: Candidate | undefined) => { values[k] = c?.value ?? null; confidence[k] = c?.p ?? 0; if (!c) issues.push(`missing: ${k}`); };

  // possession pair
  let bestP: { h: Candidate; a: Candidate; s: number } | null = null;
  for (const h of top("possession.home")) for (const a of top("possession.away")) {
    if (Math.abs(h.value + a.value - 100) > 1) continue;
    const s = lp(h) + lp(a); if (!bestP || s > bestP.s) bestP = { h, a, s };
  }
  if (bestP) { take("possession.home", bestP.h); take("possession.away", bestP.a); if (bestP.h !== top("possession.home")[0] || bestP.a !== top("possession.away")[0]) issues.push("possession: corrected by sum-to-100 constraint"); }
  else { take("possession.home", top("possession.home")[0]); take("possession.away", top("possession.away")[0]); issues.push("possession: no candidate pair sums to 100"); }

  // per-side chain  goals <= SOT <= shots
  for (const side of ["home", "away"]) {
    let best: { g: Candidate; t: Candidate; s: Candidate; sc: number } | null = null;
    for (const g of top(`score.${side}`)) for (const t of top(`shotsOnTarget.${side}`)) for (const s of top(`shots.${side}`)) {
      if (g.value > t.value || t.value > s.value) continue;
      const sc = lp(g) + lp(t) + lp(s); if (!best || sc > best.sc) best = { g, t, s, sc };
    }
    const tops = [top(`score.${side}`)[0], top(`shotsOnTarget.${side}`)[0], top(`shots.${side}`)[0]];
    if (best) { take(`score.${side}`, best.g); take(`shotsOnTarget.${side}`, best.t); take(`shots.${side}`, best.s); if (best.g !== tops[0] || best.t !== tops[1] || best.s !== tops[2]) issues.push(`${side}: goals<=SOT<=shots constraint changed a read`); }
    else { take(`score.${side}`, tops[0]); take(`shotsOnTarget.${side}`, tops[1]); take(`shots.${side}`, tops[2]); issues.push(`${side}: no candidate set satisfies goals<=SOT<=shots`); }
  }
  for (const k of ["passes", "interceptions", "saves"] as StatKey[]) for (const side of ["home", "away"]) take(`${k}.${side}`, top(`${k}.${side}`)[0]);
  for (const side of ["home", "away"]) if ((values[`score.${side}`] ?? 0) > scoreMax) issues.push(`score.${side} > ${scoreMax}: needs review`);
  return { values, confidence, issues };
}
