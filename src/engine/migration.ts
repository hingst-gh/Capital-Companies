/**
 * People move between cities for work and for nothing else. Every city has a jobless share that is usual for it, against the
 * realm's. When jobs go, more people than that are out of work, and week by week a small part of them leaves for cities that have
 * fewer out of work than usual. It ends when the people left are as many as the jobs left support, and runs the other way when
 * jobs come back. Nobody is created or lost: the opening population of both cities moves with them, so the realm's own growth
 * (population.ts) goes on from there. Jobs with other employers stay where they are, and hold a town that has lost a trade.
 */
import { LAND } from '../data/land.ts';
import type { GameState } from './state.ts';

const sum = (p: readonly number[]): number => p.reduce((a, b) => a + b, 0);

/** Splits a whole number over weights in whole parts, largest remainder first. No part is more than its weight when the total is not. */
function apportion(total: number, weights: number[]): number[] {
  const all = sum(weights);
  if (total <= 0 || all <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / all), out = exact.map(Math.floor);
  const order = exact.map((x, i) => i).filter((i) => exact[i] > out[i]).sort((a, b) => (exact[b] - out[b]) - (exact[a] - out[a]) || a - b);
  let rest = total - sum(out);
  for (const i of order) { if (rest <= 0) break; out[i]++; rest--; }
  return out;
}

/** Moves a week's people. Works from last week's jobs. Returns how many moved. */
export function migrationStep(s: GameState): number {
  const cities = s.cities, econ = s.econ, base = s.popBase;
  if (!cities || cities.length < 2 || !base || econ?.length !== cities.length) return 0;
  const people = cities.map((c) => sum(c.people)), all = sum(people);
  if (all <= 0) return 0;
  const idle = econ.map((e) => sum(e.unemployed));
  const rate = idle.map((n, i) => (people[i] > 0 ? n / people[i] : 0)), average = sum(idle) / all;
  const scale = all / sum(base.map(sum));
  if (!(scale > 0)) return 0;

  // How jobless each city usually is against the realm: as when people settled there, but nobody puts up with much more than the rest.
  const usual = (s.usualIdle ??= rate.map((r) => r - average)).map((x) => Math.min(x, LAND.moveGap));
  const middle = usual.reduce((a, x, i) => a + x * people[i], 0) / all;
  // People out of work beyond that share. Over the realm it comes to nothing: what one city has too many, others have too few.
  const extra = rate.map((r, i) => (r - average - (usual[i] - middle)) * people[i]);

  // Who leaves, by city and tier: from where clearly too many are out of work, and from anywhere with some to spare once a city is clearly short of people.
  const short = extra.some((x, i) => -x > LAND.moveSlack * people[i]);
  const wish = cities.map((c, i) => {
    if (extra[i] <= (short ? 0 : LAND.moveSlack * people[i])) return 0;
    const now = sum(base[i]), opened = now - (c.moved ?? 0);
    return Math.max(0, Math.min(LAND.moveSpeed * extra[i], Math.floor(LAND.moveRate * people[i]), Math.floor((now - LAND.moveFloor * opened) * scale)));
  });
  // Rounded over all cities together: a few spare people in each of many cities still fill one that is short.
  const pools: { city: number; tier: number; n: number }[] = [];
  apportion(Math.floor(sum(wish)), wish).forEach((go, i) => {
    const c = cities[i];
    // Some of last week's jobless may have left the realm since, so only half of them can be counted on.
    apportion(go, econ[i].unemployed).forEach((n, tier) => {
      const can = Math.min(n, Math.floor(econ[i].unemployed[tier] / 2), c.people[tier]);
      if (can > 0) pools.push({ city: i, tier, n: can });
    });
  });
  const leaving = pools.reduce((a, p) => a + p.n, 0);
  if (leaving <= 0) return 0;

  // Where they go: where the fewest are out of work for that city, for as many as each city takes in a week. A full city passes the rest on.
  const pull = extra.map((x) => Math.max(0, -x)), room = people.map((n, i) => (pull[i] > 0 ? Math.floor(LAND.moveInCap * n) : 0));
  const inflow = people.map(() => 0);
  let left = leaving;
  while (left > 0) {
    const open = pull.map((w, i) => (inflow[i] < room[i] ? w : 0));
    if (sum(open) <= 0) break;
    let placed = 0;
    apportion(left, open).forEach((n, i) => { const x = Math.min(n, room[i] - inflow[i]); inflow[i] += x; placed += x; });
    if (placed <= 0) break;
    left -= placed;
  }

  const shift = (city: number, tier: number, n: number): void => {
    const c = cities[city];
    c.people[tier] += n; base[city][tier] += n / scale; c.moved = (c.moved ?? 0) + n / scale;
  };
  let moved = 0;
  inflow.forEach((n, to) => {
    // Each city takes the same mix of people from those still waiting. Whoever finds no place stays.
    apportion(n, pools.map((p) => p.n)).forEach((x, i) => {
      if (x <= 0) return;
      const p = pools[i];
      p.n -= x; moved += x;
      shift(p.city, p.tier, -x); shift(to, p.tier, x);
    });
  });
  return moved;
}
