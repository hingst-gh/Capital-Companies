/**
 * What a player may see. The live client gets these views and never the engine's state. Every view is put together from named fields
 * (see `plain.ts`); who may see what is ruled on in `rules.ts`.
 */
import * as E from '../../engine/index.ts';
import type { Staged } from '../../db/orders.ts';
import type { GameState } from '../../engine/index.ts';
import { meView } from './me.ts';
import { publicView } from './public.ts';

export { meView, publicView };
export { companyStatements, companyView } from './public.ts';
export { fullRanks, ranksFor } from './ranks.ts';
export { PAST, pastStatements } from './statements.ts';

/**
 * Everything one player sees of the published week. `staged` is their company with its waiting orders carried out (`stagedView`): only
 * their own part is taken from it, as nobody else can know of those orders. With `settings`, the view shows every setting as it is in force, and
 * those that wait stand in `me.waiting` alone. `shared` is `publicView` of the same published world, for who has it already: it is the same for everybody. Changes nothing.
 */
export function playerView(asker: GameState, staged?: GameState, rejoining: { resumesAt: string | null } | null = null, settings?: Pick<Staged, 'inForce' | 'settings'>, next?: number, shared?: ReturnType<typeof publicView>) {
  const w = E.worldOf(asker), id = E.keyOf(asker);
  // The engine finds holdings, lanes and bonds by this id. Two companies under one id would see each other's.
  if (E.companiesOf(w).filter((c) => E.keyOf(c) === id).length !== 1) throw new Error(`The id ${id} does not belong to one company`);
  const { year, month, week, season, seasonName } = E.dateOf(w.tick + 1);
  return { tick: w.tick, date: { year, month, week, season, seasonName }, me: meView(settings?.inForce ?? staged ?? asker, asker, rejoining, settings?.settings, next), ...(shared ?? publicView(w)) };
}
export type PlayerView = ReturnType<typeof playerView>;
