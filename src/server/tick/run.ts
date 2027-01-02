/**
 * The tick job: closes the week for orders, resolves it and publishes it. Everything from loading the world to publishing is one
 * transaction, so readers see the whole old week or the whole new one, and a crash leaves the old one to start again from.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { recallAccounts } from '../../db/accounts.ts';
import type { Db, Queryable } from '../../db/client.ts';
import { madeBefore, ordersFor, settleOrders } from '../../db/orders.ts';
import { dealsBefore, lastRecords, saveRecord } from '../../db/records.ts';
import { closeTick, currentTick, holdTick, lockWorld, publishTick, recordSnapshot } from '../../db/ticks.ts';
import { readWorld, writeWorld } from '../../db/worldRows.ts';
import { advancesOf } from '../../engine/absence.ts';
import type { Advance } from '../../engine/absence.ts';
import { keyOf } from '../../engine/credit.ts';
import { humansOf } from '../../engine/realm.ts';
import type { GameState } from '../../engine/state.ts';
import { packState } from '../../engine/tick.ts';
import { recordTick } from '../../ops/record.ts';
import type { TickRecord } from '../../ops/record.ts';
import { openLate, openWaiting } from '../join.ts';
import { ORDER_TYPES } from '../orders/registry.ts';
import type { Registry } from '../orders/registry.ts';
import { dropAbsences, orderAbsences } from './absence.ts';
import type { Absent } from './absence.ts';
import { rebalanceOf, rebalanceStep, settleRebalance } from './rebalance.ts';
import { inTurn, resolveWeek } from './resolve.ts';

/** Six hours. */
export const WEEK_MS = 6 * 3_600_000;
/** The least time between the cutoff and the new week. */
export const MIN_LEAD_MS = 30_000;
/** How long before a cutoff the job may start and wait. Earlier than that, there is nothing to do yet. */
export const HEAD_START_MS = 15 * 60_000;

export interface TickOptions {
  worldId: number;
  /** The folder the copy of the world from before each week goes to. */
  snapshotDir: string;
  /** The version of the game that runs, written beside what it made. */
  engineSha: string;
  /** Waits for a moment of the timetable. Null runs the open week at once, whatever its times are. */
  waitUntil: ((time: Date) => Promise<void>) | null;
  /** How far apart weeks are, and the least lead and head start, for short weeks on one's own machine. */
  weekMs?: number;
  minLeadMs?: number;
  headStartMs?: number;
  /** Called with the new week inside its transaction, for records that must appear together with it. If it throws, the week is not published. */
  onResolved?: (q: Queryable, week: { state: GameState; tick: number; engineMs: number }) => Promise<void>;
  /** Called when a week has been published or held and that is final. For telling people: a failure here changes nothing about the week. */
  onFinished?: (run: TickRun) => Promise<void>;
  registry?: Registry;
}
export type TickRun =
  | { status: 'published'; tick: number; applied: number[]; rejected: { seq: number; reason: string }[]; notes: string[]; absent: Absent; /** What the government paid for companies whose players are away: for the report on the week. */ advances: Advance[]; /** The companies founded with this week, of people who asked while it was resolved. */ joined: string[]; engineMs: number; totalMs: number; next: Times }
  /** The engine could not resolve the week, even without the players' orders. Last week stands; the next run tries again with the same orders. */
  | { status: 'held'; tick: number; error: string }
  /** Nothing was done: it is too early, or another run has just done it. */
  | { status: 'not due' | 'done'; tick: number };
interface Times { cutoffAt: Date; resolvesAt: Date }

/** The times of the next week: the first on the timetable whose cutoff is still ahead. After an outage the missed weeks are not made up for. */
export function nextTimes(after: Date, last: Date, weekMs: number, leadMs: number): Times {
  const resolvesAt = +last + weekMs * (Math.floor((+after + leadMs - +last) / weekMs) + 1);
  return { cutoffAt: new Date(resolvesAt - leadMs), resolvesAt: new Date(resolvesAt) };
}

/** Keeps a copy of a world as it was before a week. The hash is that of the text inside the gzip file. */
function writeSnapshot(dir: string, worldId: number, state: GameState): { uri: string; sha256: string } {
  const uri = `world-${worldId}/tick-${String(state.tick).padStart(6, '0')}.json.gz`, file = join(dir, uri), text = JSON.stringify(packState(state));
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.part`, gzipSync(text));
  renameSync(`${file}.part`, file); // never half a file under the real name
  return { uri, sha256: createHash('sha256').update(text).digest('hex') };
}

/** Stores what the operator's report needs of this week. If that cannot be worked out, the week goes on without it and the deals stay for the next record. */
async function recordWeek(q: Queryable, worldId: number, state: GameState, engineMs: number, notes: string[]): Promise<void> {
  const [last] = await lastRecords(q, worldId, 1), earlier = await dealsBefore(q, worldId, state.tick);
  let record: TickRecord;
  try { record = recordTick(state, last, engineMs, { earlier }); } catch (e) { notes.push(`No record of this week for the report: ${e instanceof Error ? e.message : String(e)}`); return; }
  await saveRecord(q, worldId, record);
}

/** Runs the week that is due, if one is. Running it again, or twice at the same time, does no harm. */
export async function runTick(db: Db, now: () => Date, opts: TickOptions): Promise<TickRun> {
  const { worldId, waitUntil, weekMs = WEEK_MS, minLeadMs = MIN_LEAD_MS, headStartMs = HEAD_START_MS, registry = ORDER_TYPES } = opts;
  const due = await currentTick(db, worldId);
  if (!due?.resolvesAt || !due.cutoffAt) throw new Error(`World ${worldId} has no week with a time set`);
  const { number: tick, resolvesAt, cutoffAt } = due;
  // A week that is closed or held was cut off before; what is left is to resolve it.
  if (due.status === 'open' && waitUntil && now() < cutoffAt) {
    if (+cutoffAt - +now() > headStartMs) return { status: 'not due', tick };
    await waitUntil(cutoffAt);
  }
  const start = now();
  if (!(await closeTick(db, worldId, tick, start))) return { status: 'done', tick };

  const run = await db.tx(async (q): Promise<TickRun> => {
    // Waits for a trade that is just finishing, or for another run of this job, which will then have done the work.
    await lockWorld(q, worldId);
    if ((await currentTick(q, worldId))?.number !== tick) return { status: 'done', tick };
    const before = await readWorld(q, worldId);
    if (before.state.tick !== tick - 1) throw new Error(`World ${worldId} is at tick ${before.state.tick}, so week ${tick} cannot be resolved`);
    await recordSnapshot(q, worldId, tick - 1, { ...writeSnapshot(opts.snapshotDir, worldId, before.state), engineSha: opts.engineSha });

    const engineStart = now(), absent = await orderAbsences(q, worldId, before.state);
    const orders = inTurn(await ordersFor(q, worldId, tick), humansOf(before.state).map(keyOf), tick);
    let first: typeof before | null = before;
    const load = async (): Promise<typeof before> => { const w = first ?? await readWorld(q, worldId); first = null; await recallAccounts(q, worldId, w.state); return w; };
    const made = await madeBefore(q, worldId, orders, registry), rebalance = await rebalanceOf(q, worldId);
    let week: Awaited<ReturnType<typeof resolveWeek>> | null = null, failed: string | null = null;
    // A step of the operator's rebalance comes before the orders. The week does not wait for one that fails.
    if (rebalance) try {
      week = await resolveWeek(async () => { const w = await load(); rebalanceStep(w.state, rebalance.plan, rebalance.done + 1, rebalance.weeks); return w; }, orders, registry, made);
      if (!week.ok) { failed = week.error; week = null; }
    } catch (e) { failed = e instanceof Error ? e.message : String(e); }
    week ??= await resolveWeek(load, orders, registry, made);
    const engineMs = +now() - +engineStart;
    if (!week.ok) { await dropAbsences(q, worldId, tick); await holdTick(q, worldId, tick, week.error); return { status: 'held', tick, error: week.error }; }
    const { state, saved, applied, rejected, created, notes } = week;
    await opts.onResolved?.(q, { state, tick, engineMs });
    await writeWorld(q, state, saved);
    await recordWeek(q, worldId, state, engineMs, notes);
    await q.query('update game.worlds set engine_sha = $2 where id = $1', [worldId, opts.engineSha]);
    await settleOrders(q, tick, applied, rejected, created);
    if (rebalance) { await settleRebalance(q, worldId, tick, rebalance, failed, now()); if (failed !== null) notes.push(`The rebalance ended: ${failed}`); }
    const totalMs = +now() - +start;

    if (waitUntil && now() < resolvesAt) await waitUntil(resolvesAt);
    // After those who rejoined, whose companies went on at the start of the week. As late as can be, so that hardly anybody is missed. They start in the world that is being published, and their first days with it.
    const opened = await openWaiting(q, worldId, waitUntil ? new Date(Math.max(+now(), +resolvesAt)) : now());
    notes.push(...opened.notes);
    const after = waitUntil ? new Date(Math.max(+now(), +resolvesAt)) : now();
    // After a late run the next mark can be minutes away. No other run may come for it, so the next week ends at the one after. The least room is the head start of a run, or the same part of a short week.
    const next = nextTimes(new Date(+after + Math.min(HEAD_START_MS, weekMs / 24)), resolvesAt, weekMs, Math.max(minLeadMs, 2 * totalMs));
    // Last, because from here to the commit no order can come in.
    await publishTick(q, worldId, tick, { engineMs, totalMs, error: notes.join('\n') || null }, next);
    return { status: 'published', tick, applied, rejected, notes, absent, advances: advancesOf(state), joined: opened.joined, engineMs, totalMs, next };
  });
  if (run.status === 'published') {
    // The week stands whatever happens here. Who is still left waiting gets in with the next week, or by pressing the button again.
    try { const late = await openLate(db, worldId, now); run.joined.push(...late.joined); run.notes.push(...late.notes); } catch (e) { run.notes.push(`Late joins not opened: ${e instanceof Error ? e.message : String(e)}`); }
  }
  if (run.status === 'published' || run.status === 'held') await opts.onFinished?.(run);
  return run;
}
