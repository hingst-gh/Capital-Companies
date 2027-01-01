/**
 * Realm population follows the companies playing in it (Drenin, 2026-12-30). Each company brings people in step
 * with how far it has grown toward its Complexity cap, and they leave again as it shrinks or freezes. The people
 * are households too, so demand arrives with the labor. Every city and tier grows by the same share, and the
 * change is paced so wages and prices never jump.
 */
import { K } from '../data/constants.ts';
import { complexity } from './company.ts';
import { humansOf } from './realm.ts';
import type { GameState } from './state.ts';

type Tier3 = [number, number, number];

/** People the realm should hold on top of its opening population, for the companies in it today. */
export function populationTarget(s: GameState): number {
  // A company counts for as much of its cap as it has put to use, so the people a joiner brings come as it grows.
  let mine = 0;
  for (const h of humansOf(s)) { const c = complexity(h); mine += h.frozen ? 0 : c.cap * Math.min(1, c.ratio); }
  // Stand-ins are players' companies that are not there, taken as running at their full cap. They exist to test waves of joiners.
  const others = (s.standIns ?? 0) * K.cuCap;
  return K.popPerCu * (mine + others);
}

/** Moves the realm's population one week toward its target. Returns the people added (negative if they left). */
export function populationStep(s: GameState): number {
  if (!s.cities?.length) return 0;
  const base = (s.popBase ??= s.cities.map((c) => [...c.people] as Tier3));
  const baseTotal = base.reduce((a, p) => a + p[0] + p[1] + p[2], 0);
  const now = s.popExtra ?? 0;
  const gap = populationTarget(s) - now;
  if (Math.abs(gap) < 0.5) return 0;
  const cap = K.popMaxWeeklyChange * (baseTotal + now);
  let step = Math.max(-cap, Math.min(cap, gap));
  if (step < 0 && s.econ) {
    // People who leave come from those without a company job, and never more than half of them in a week.
    const keep = 1 - K.governmentShare - K.otherEmployersShare;
    let room = 1;
    s.cities.forEach((c, i) => c.people.forEach((p, k) => {
      const leaving = (-step / (baseTotal + now)) * p * keep;
      const free = (s.econ![i]?.unemployed[k] ?? 0) * 0.5;
      if (leaving > free) room = Math.min(room, free / leaving);
    }));
    step *= room;
  }
  const scale = (baseTotal + now + step) / baseTotal;
  s.cities.forEach((c, i) => {
    for (let k = 0; k < 3; k++) {
      const next = Math.max(0, Math.round(base[i][k] * scale));
      // Other employers keep their share of the newcomers, so the jobless rate does not move by itself.
      if (s.otherJobs?.[i]) s.otherJobs[i][k] = Math.max(0, s.otherJobs[i][k] + Math.floor((next - c.people[k]) * K.otherEmployersShare));
      c.people[k] = next;
    }
  });
  s.popExtra = now + step;
  return step;
}
