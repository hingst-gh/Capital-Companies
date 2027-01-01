/**
 * The weeks of a world in the database. Week `n` takes the world from tick n - 1 to n. A week is `open` for orders, then `closed` while it
 * is resolved, then `published`; one that cannot be resolved is `held`. All but the last two weeks are published.
 */
import type { Db, Queryable } from './client.ts';

export interface TickRow { number: number; status: 'open' | 'closed' | 'published' | 'held'; cutoffAt: Date | null; resolvesAt: Date | null }

/** The first number of the advisory lock that whoever changes a world holds; the second is the world's id. */
export const WORLD_LOCK = 4201;
/** Takes the lock on a world until the transaction ends, after whoever has it now. */
export async function lockWorld(q: Queryable, worldId: number): Promise<void> {
  await q.query('select pg_advisory_xact_lock($1::int, $2::int)', [WORLD_LOCK, worldId]);
}

/** The first number of the advisory lock that lets people ask for a name one by one. The tick job never takes it, so nobody waits for a week here. */
const NAMES_LOCK = 4203;
/** Takes the lock on the names of a world until the transaction ends. Whoever needs the world's lock too takes that first. */
export async function lockNames(q: Queryable, worldId: number): Promise<void> {
  await q.query('select pg_advisory_xact_lock($1::int, $2::int)', [NAMES_LOCK, worldId]);
}

/** The first week that is not published, or undefined in a world without a timetable. */
export async function currentTick(q: Queryable, worldId: number): Promise<TickRow | undefined> {
  return (await q.query<TickRow>(
    `select number, status, cutoff_at as "cutoffAt", resolves_at as "resolvesAt" from game.ticks where world_id = $1 and status <> 'published' order by number limit 1`, [worldId]))[0];
}

/** The first week that is not published, the time, and whether the week still takes orders. `now` stands in for the database's clock, in tests. */
export async function currentWeek(q: Queryable, worldId: number, now?: Date): Promise<(TickRow & { now: Date; open: boolean }) | undefined> {
  return (await q.query<TickRow & { now: Date; open: boolean }>(
    `select number, status, cutoff_at as "cutoffAt", resolves_at as "resolvesAt", t.now, status = 'open' and (cutoff_at is null or t.now < cutoff_at) as open
     from game.ticks, (select coalesce($2::timestamptz, clock_timestamp()) as now) t
     where world_id = $1 and status <> 'published' order by number limit 1`, [worldId, now ?? null]))[0];
}
/** Keeps a week from being closed until the transaction ends. */
export async function keepWeek(q: Queryable, worldId: number, number: number): Promise<void> {
  await q.query('select 1 from game.ticks where world_id = $1 and number = $2 for share', [worldId, number]);
}

/** Starts the timetable of a world: opens its first week. */
export async function openFirstTick(q: Queryable, worldId: number, times: { cutoffAt: Date; resolvesAt: Date }): Promise<void> {
  await q.query('insert into game.ticks (world_id, number, cutoff_at, resolves_at) select id, tick + 1, $2, $3 from game.worlds where id = $1', [worldId, times.cutoffAt, times.resolvesAt]);
}

/** Closes a week for orders and opens the next. False when the week is already published. A week that was closed before stays closed, and the attempt is counted. */
export function closeTick(db: Db, worldId: number, number: number, at: Date): Promise<boolean> {
  return db.tx(async (q) => {
    const done = await q.query(`update game.ticks set status = 'closed', started_at = $3, attempts = attempts + 1 where world_id = $1 and number = $2 and status <> 'published' returning number`, [worldId, number, at]);
    if (!done.length) return false;
    await q.query('insert into game.ticks (world_id, number) values ($1, $2) on conflict do nothing', [worldId, number + 1]);
    return true;
  });
}

/** Records that a week could not be resolved. */
export async function holdTick(q: Queryable, worldId: number, number: number, error: string): Promise<void> {
  await q.query(`update game.ticks set status = 'held', error = $3 where world_id = $1 and number = $2`, [worldId, number, error]);
}

/** Publishes a week and gives the next one its times, unless it has them: they are never changed. */
export async function publishTick(q: Queryable, worldId: number, number: number, took: { engineMs: number; totalMs: number; error: string | null }, next: { cutoffAt: Date; resolvesAt: Date }): Promise<void> {
  await q.query(`update game.ticks set status = 'published', engine_ms = $3, total_ms = $4, error = $5 where world_id = $1 and number = $2`, [worldId, number, Math.round(took.engineMs), Math.round(took.totalMs), took.error]);
  await q.query('update game.ticks set cutoff_at = $3, resolves_at = $4 where world_id = $1 and number = $2 and cutoff_at is null', [worldId, number + 1, next.cutoffAt, next.resolvesAt]);
}

/** Where the copy of a world at this tick is kept. */
export async function recordSnapshot(q: Queryable, worldId: number, tick: number, s: { uri: string; sha256: string; engineSha: string }): Promise<void> {
  await q.query(
    `insert into game.snapshots (world_id, tick, uri, sha256, engine_sha) values ($1, $2, $3, $4, $5)
     on conflict (world_id, tick) do update set uri = excluded.uri, sha256 = excluded.sha256, engine_sha = excluded.engine_sha`, [worldId, tick, s.uri, s.sha256, s.engineSha]);
}
