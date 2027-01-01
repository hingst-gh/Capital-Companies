/**
 * What the operator's report is made from: a record of each week, and the deals struck at once since the last one. For the operator alone:
 * the tick job and the trades write here, and nothing that answers a player may read it (`tests/records.test.ts`).
 */
import type { Deal } from '../engine/deals.ts';
import type { TickRecord } from '../ops/record.ts';
import type { Queryable } from './client.ts';

/** How many weeks are kept: a third of a year, the longest stretch a detector looks back (`grantWindow` in `src/ops/rules.ts`). */
export const KEEP_WEEKS = 480;

/** Keeps the deals of an order that was carried out between two weeks, in the order's own transaction. */
export async function keepDeals(q: Queryable, worldId: number, week: number, deals: readonly Deal[]): Promise<void> {
  if (deals.length) await q.query('insert into game.deals (world_id, week, deal) select $1::int, $2::int, d.deal::json from unnest($3::text[]) with ordinality as d (deal, n) order by d.n', [worldId, week, deals.map((d) => JSON.stringify(d))]);
}
/** The deals of a week that were struck before it was resolved, in their order. */
export async function dealsBefore(q: Queryable, worldId: number, week: number): Promise<Deal[]> {
  return (await q.query<{ deal: Deal }>('select deal from game.deals where world_id = $1 and week <= $2 order by id', [worldId, week])).map((r) => r.deal);
}
/** Stores the record of a week. The deals it took in go, and so do records that are too old. */
export async function saveRecord(q: Queryable, worldId: number, record: TickRecord): Promise<void> {
  await q.query('insert into game.week_records (world_id, tick, record) values ($1, $2, $3::json) on conflict (world_id, tick) do update set record = excluded.record', [worldId, record.tick, JSON.stringify(record)]);
  await q.query('delete from game.deals where world_id = $1 and week <= $2', [worldId, record.tick]);
  await q.query('delete from game.week_records where world_id = $1 and tick <= $2', [worldId, record.tick - KEEP_WEEKS]);
}
/** The records of the last weeks, oldest first. */
export async function lastRecords(q: Queryable, worldId: number, weeks = KEEP_WEEKS): Promise<TickRecord[]> {
  return (await q.query<{ record: TickRecord }>('select record from game.week_records where world_id = $1 order by tick desc limit $2', [worldId, weeks])).map((r) => r.record).reverse();
}
/** A world that is replaced takes its records with it: the weeks that follow are another story. */
export async function dropRecords(q: Queryable, worldId: number): Promise<void> {
  for (const table of ['deals', 'week_records']) await q.query(`delete from game.${table} where world_id = $1`, [worldId]);
}
