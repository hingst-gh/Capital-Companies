/**
 * People move between cities for work. A city far more jobless than the realm on average loses a few people each week to cities
 * that have fewer jobless than average. Nobody is created or lost: the opening population of both cities moves with them, so the
 * realm's own growth (population.ts) goes on from there. Jobs with other employers stay where they are.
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

  // Who wants to leave, by city and tier: a tenth of a percent of the city at most, and no city under its smallest size.
  const pools: { city: number; tier: number; n: number }[] = [];
  cities.forEach((c, i) => {
    if (rate[i] <= average + LAND.moveGap) return;
    const now = sum(base[i]), opened = now - (c.moved ?? 0);
    const go = Math.floor(Math.min(LAND.moveRate * people[i], (rate[i] - average) * people[i], (now - LAND.moveFloor * opened) * scale));
    // Some of last week's jobless may have left the realm since, so only half of them can be counted on.
    apportion(go, econ[i].unemployed).forEach((n, tier) => {
      const can = Math.min(n, Math.floor(econ[i].unemployed[tier] / 2), c.people[tier]);
      if (can > 0) pools.push({ city: i, tier, n: can });
    });
  });
  const leaving = pools.reduce((a, p) => a + p.n, 0);
  if (leaving <= 0) return 0;

  // Where they go: where the fewest are out of work, for as many as each city takes in a week. A full city passes the rest on.
  const pull = people.map((n, i) => Math.max(0, average - rate[i]) * n), room = people.map((n, i) => (pull[i] > 0 ? Math.floor(LAND.moveInCap * n) : 0));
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
