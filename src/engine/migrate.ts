/**
 * Brings a save made by an older version up to date. Every step runs only when what it adds is missing, so calling it on a
 * current save changes nothing.
 */
import type { GameState } from './state.ts';
import type { Ledger } from './ledger.ts';
import { K } from '../data/constants.ts';
import { homeDistrict, landRef, landUnits } from '../data/land.ts';
import { ensureDistricts, publishLand, recountLand } from './districts.ts';
import { economyOf } from './economy.ts';
import { post } from './ledger.ts';
import { isCrop } from './physical.ts';
import { machineUnitCost } from './company.ts';
import { seedRivals } from './rivals.ts';
import { ensureGround } from './survey.ts';
import { linkRealm } from './tick.ts';

export function upgradeSave(s: GameState): GameState {
  for (const f of s.facilities) f.city ??= 0;
  // Accounts added since the save was made start at nothing, for every company and in every past close.
  const open = (l: Ledger): void => { l.freight ??= 0; l.land ??= 0; l.rent ??= 0; l.surveys ??= 0; };
  for (const c of [s, ...(s.rivals ?? [])]) { open(c.ledger); for (const h of c.history) open(h.ledger); }
  // Saves from before the city map: redraw the cities.
  if (s.cities && s.cities.some((c) => c.x === undefined)) { s.cities = undefined; s.econ = undefined; }
  economyOf(s);
  const landless = !!s.cities?.some((c) => !c.districts);
  ensureDistricts(s);
  // Farms already standing keep their full harvests, whatever the climate turns out to be.
  if (landless) for (const c of [s, ...(s.rivals ?? [])]) for (const f of c.facilities) if (isCrop(f.recipe)) f.legacyClimate = true;
  // Saves from before computer-run companies get them now.
  if (!s.rivals) seedRivals(s);
  // Cities used to hold a stock of each mineral. Finds now follow what the whole realm digs and searches for.
  for (const c of s.cities ?? []) delete (c as { ore?: unknown }).ore;
  ensureGround(s);
  // Offers used to lapse. Now everything an old save had found or ordered is one round that waits for its review.
  for (const x of s.surveys ?? []) delete (x as { expires?: number }).expires;
  linkRealm(s);
  for (const f of s.facilities) {
    if (f.land) continue;
    // A building from before land: part of what it cost was always its plot. That part moves from the shell to land, never more
    // than the shell still carries, so the company is worth the same.
    let cost = 0, charged = 0;
    if (f.machines) for (const m of f.machines) { cost += Math.round((m.v ?? machineUnitCost(s, f)) * m.n); charged += m.d ?? 0; }
    // An older building's machines are not on record one by one: their usual share of the book is left alone.
    else { cost = Math.round(f.book * K.restoreCostShareOfCapex); charged = Math.round(f.accumDep * K.restoreCostShareOfCapex); }
    const left = Math.max(0, f.book - cost) - Math.max(0, f.accumDep - charged);
    const x = Math.max(0, Math.min(landRef(f.recipe) * f.level, left, f.book - f.accumDep));
    f.land = { district: homeDistrict(f.recipe), owned: landUnits(f.recipe, f.level), cost: x, rented: 0, rent: 0 };
    if (x > 0) { post(s.ledger, { land: x, ppe: -x }); f.book -= x; }
  }
  if (landless) { recountLand(s); publishLand(s, { settle: true }); }
  return s;
}
