/** The orders the registry marks `immediate`, which happen at once: the founder's own trades, Source Now and Finish now. */
import { recallAccounts } from '../../db/accounts.ts';
import type { Db, Queryable } from '../../db/client.ts';
import { admitOrder, madeBefore, readOrder, refuse, storeOrder, THREW } from '../../db/orders.ts';
import type { NewOrder, Refusal, Taken } from '../../db/orders.ts';
import { keepDeals } from '../../db/records.ts';
import { currentWeek, keepWeek, lockWorld } from '../../db/ticks.ts';
import { KeptRows, readKept, writeWorld } from '../../db/worldRows.ts';
import { companyById, sealWorld, tryOn, worldOf } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import { assertSound } from '../../engine/guard.ts';
import { resolveHandles } from './handles.ts';
import { carryOut, ORDER_TYPES } from './registry.ts';
import type { Registry } from './registry.ts';

/** What a company does between two weeks is no trade on the market, so its refusal does not speak of one. */
const NO_TRADE = new Set(['finishNow', 'sourceNow']);
const RESOLVING = 'This week is being resolved. Try again in a moment.';

/** The week trades belong to, or the refusal: from the cutoff until the week is published the world is being computed and must not change. */
async function trading(q: Queryable, worldId: number, now?: () => Date, closed = 'The market is closed while the week is resolved'): Promise<number | Refusal> {
  const week = await currentWeek(q, worldId, now?.());
  if (!week) throw new Error(`World ${worldId} has no week open`);
  return week.open ? week.number : refuse('market_paused', closed, { reopensAt: week.status === 'held' ? null : week.resolvesAt });
}

/**
 * For what changes the world between two weeks: takes its lock until the transaction ends, and gives the week that is open, or the refusal.
 * The tick job closes the week before it takes the world's lock, and keeps that lock until it publishes. With the week held open here the job
 * cannot have the lock, so the only wait is for others who are doing the same.
 */
export async function betweenWeeks(q: Queryable, worldId: number, now?: () => Date, closed?: string): Promise<number | Refusal> {
  const first = await trading(q, worldId, now, closed);
  if (typeof first !== 'number') return first;
  await keepWeek(q, worldId, first);
  const held = await trading(q, worldId, now, closed);
  if (typeof held !== 'number') return held;
  if (held !== first) return refuse('market_paused', 'A new week has just begun. Look at the new prices first');
  await lockWorld(q, worldId);
  return trading(q, worldId, now, closed); // the cutoff may have passed while waiting
}

/**
 * Carries out a trade on the published world and saves it. It is written down with the orders, so sent again with the same `clientId` it is
 * not done twice. A trade that is refused leaves nothing behind. It is done on a copy that shares every company it does not touch, so only the
 * rows that change are worked out and written. `kept` is what this program has read of the world before.
 */
export function tradeNow(db: Db, o: NewOrder, now?: () => Date, registry: Registry = ORDER_TYPES, kept: KeptRows = new KeptRows()): Promise<Taken> {
  const read = readOrder(o, 'immediate', registry);
  if (!read.ok) return Promise.resolve(read);
  return db.tx(async (q) => {
    const answer = await admitOrder(q, o, read.text);
    if (answer) return answer;
    const week = await betweenWeeks(q, o.worldId, now, NO_TRADE.has(o.type) ? RESOLVING : undefined);
    if (typeof week !== 'number') return week;

    const { state, saved, parts } = await readKept(q, o.worldId, kept), company = companyById(state, o.companyId);
    await recallAccounts(q, o.worldId, state); // shares bought can close a takeover, and then the founder who sold starts again
    if (!company || company.ai) return refuse('not_your_company', 'This is not your company');
    // The player has rejoined, or the order would not have come this far. What happens at once cannot wait, so it is for when the company goes on.
    if (company.frozen) return refuse('frozen', 'The company goes on with the new week. This can be done after that');
    // The building may have been ordered last week and still go by its handle on the player's screen.
    const made = await madeBefore(q, o.worldId, [{ type: read.type, args: read.args }]), args = resolveHandles(read.type, read.args, (seq) => made(o.companyId, seq));
    if (typeof args === 'string') return refuse('order_refused', args);
    let done: GameState | string;
    try {
      sealWorld(state);
      done = tryOn(company, (c) => {
        const error = carryOut(read.type, c, args), world = worldOf(c) as GameState;
        if (error === null) assertSound(world);
        return error ?? world;
      });
    } catch (cause) { return refuse('order_failed', THREW, { cause }); }
    if (typeof done === 'string') return refuse('order_refused', done);
    await writeWorld(q, done, saved, parts);
    await keepDeals(q, o.worldId, week, done.deals?.list ?? []); // the world came from its rows, which hold none
    return { ok: true, order: (await storeOrder(q, o, read.text, week, 'applied', now?.()))! };
  });
}
