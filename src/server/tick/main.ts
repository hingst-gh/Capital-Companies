/**
 * Runs the tick job against the database in DATABASE_URL (`postgres://...`, or `pglite:<folder>` for one on this machine).
 *   npm run tick                    the week that is due; waits for its cutoff and its end
 *   npm run tick -- --now           the open week at once
 *   npm run tick -- --watch 60      a week every 60 seconds until stopped
 * With `--new`, a database without a world is brought up to date and given one first. `--world <n>` picks another world than 1.
 * With `--new --grow <weeks>` the new world is first played that many weeks forward without players, 200 at most. A world that is there already is left alone.
 * WORLD_SEED is the secret number a new world's map is made from. Without it that is the world's number, which anybody can read here. Nothing prints it, and it is not looked at when there is a world.
 * WORLD_DICE is the secret number its dice start from. Without it they start from the seed. It is treated the same way.
 * Exits with 0 when there is nothing left to do now: the week is published, is not due, or another run has done it. Exits with HELD_EXIT when the week
 * is held, by this run or from before, so that the host shows a failure and somebody is told; the line "is HELD" on stderr says which week. Trying
 * that again at once ends the same and does no harm. Anything else, such as a database that cannot be reached, exits with 1 and is worth trying
 * again: a week is never resolved twice.
 * SNAPSHOT_DIR is where the copies from before each week go (`snapshots`), ENGINE_SHA the version of the game that runs.
 */
import { execFileSync } from 'node:child_process';
import { parseArgs } from 'node:util';
import { openDb } from '../../db/client.ts';
import { migrate, migrationRefusal } from '../../db/migrate.ts';
import { openFirstTick } from '../../db/ticks.ts';
import { createWorld } from '../../db/worldRows.ts';
import { grownWorld, growRefusal, worldSecrets } from '../starter.ts';
import { MIN_LEAD_MS, nextTimes, runTick, WEEK_MS } from './run.ts';
import type { TickOptions, TickRun } from './run.ts';

/** The exit code when the week is held. Not 1, which is a crash, and none of those that Node gives a meaning (1 to 13, and from 128 on). */
const HELD_EXIT = 20;
const { values: flags } = parseArgs({ options: { now: { type: 'boolean' }, new: { type: 'boolean' }, grow: { type: 'string' }, watch: { type: 'string' }, world: { type: 'string', default: '1' } } });
const fail = (why: string): never => { console.error(why); process.exit(1); };
const url = process.env.DATABASE_URL ?? fail('Set DATABASE_URL to the database the world is in.');
const worldId = Number(flags.world), seconds = flags.watch === undefined ? null : Number(flags.watch), grow = flags.grow === undefined ? 0 : /^\d+$/.test(flags.grow) ? Number(flags.grow) : NaN;
if (!Number.isInteger(worldId) || worldId < 1) fail('--world takes the number of a world.');
if (seconds !== null && !(seconds >= 1 && seconds <= 86_400)) fail('--watch takes a number of seconds, from 1 to 86400.');
const noGrow = growRefusal(grow);
if (noGrow !== null) fail(noGrow);
if (flags.grow !== undefined && !flags.new) fail('--grow goes with --new: only a new world can be played forward.');

function engineSha(): string {
  if (process.env.ENGINE_SHA) return process.env.ENGINE_SHA;
  try { return execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { return 'unknown'; }
}
const now = (): Date => new Date();
async function waitUntil(time: Date): Promise<void> {
  for (let left; (left = +time - Date.now()) > 0;) await new Promise((done) => setTimeout(done, Math.min(left, 3_600_000)));
}
function tell(r: TickRun): void {
  if (r.status === 'held') console.error(`Week ${r.tick} is HELD, last week stands: ${r.error.replace(/\s+/g, ' ')}. Once the cause is mended, run this job again (npm run tick): it tries the week again. See "When a week is held" in docs/operator-tools.md`);
  else if (r.status !== 'published') console.log(`Week ${r.tick}: ${r.status}`);
  else {
    console.log(`Week ${r.tick} published in ${r.totalMs} ms (engine ${r.engineMs} ms), ${r.applied.length} orders applied, ${r.rejected.length} rejected. Next cutoff ${r.next.cutoffAt.toISOString()}, week ends ${r.next.resolvesAt.toISOString()}`);
    for (const [what, ids] of [['frozen', r.absent.frozen], ['woken', r.absent.woken], ['founded', r.joined]] as const) if (ids.length) console.log(`Companies ${what}: ${ids.join(', ')}`);
    for (const a of r.advances) console.log(`The government paid $${(a.amount / 100).toFixed(2)} for company ${a.company}: ${a.why}`);
    for (const n of r.notes) console.error(n);
  }
}

const weekMs = seconds === null ? WEEK_MS : seconds * 1000;
const opts: TickOptions = {
  worldId, snapshotDir: process.env.SNAPSHOT_DIR ?? 'snapshots', engineSha: engineSha(), waitUntil: flags.now ? null : waitUntil,
  weekMs, minLeadMs: Math.min(MIN_LEAD_MS, weekMs / 2),
};
/** Says in one line that there is no database. The error itself, with its stack, still comes after it. */
function unreachable(e: unknown): never {
  const first = e instanceof AggregateError ? e.errors[0] as unknown : e; // one error for each address of the host
  console.error(`The database cannot be reached: ${(first instanceof Error ? first.message : String(first)).split('\n')[0]}`);
  throw e;
}
const db = await openDb(url, { max: 2 }).catch(unreachable);
let run: TickRun;
try {
  await db.query('select 1').catch(unreachable);
  if (flags.new) {
    await migrate(db);
    const [there] = await db.query('select 1 from game.worlds where id = $1', [worldId]);
    if (!there) {
      const read = worldSecrets(process.env), secrets = typeof read === 'string' ? (await db.close(), fail(read)) : read;
      const from = performance.now(), world = grownWorld(secrets.seed ?? worldId, grow, secrets.dice), took = ((performance.now() - from) / 1000).toFixed(1);
      await createWorld(db, worldId, world);
      // The timetable runs from midnight UTC, so the weeks of the live game end at 0, 6, 12 and 18 o'clock.
      await openFirstTick(db, worldId, nextTimes(now(), new Date(0), weekMs, opts.minLeadMs!));
      if (secrets.seed === null) console.error(`World ${worldId} was made without WORLD_SEED, so its map follows from its number and is public knowledge`);
      else console.log(`World ${worldId} was made from the secret seed in WORLD_SEED`);
      if (secrets.dice !== null) console.log(`World ${worldId} has its dice from the secret number in WORLD_DICE`);
      if (grow > 0) console.log(`World ${worldId} was played ${grow} weeks forward in ${took} s. The first week for players is week ${world.tick + 1}`);
    } else if (grow > 0) console.log(`World ${worldId} is there already, so --grow ${grow} is ignored`);
  }
  // A newer database is let pass: between the migrations of a new version and its tick job, the old one still has weeks to resolve.
  const refused = await migrationRefusal(db, { newer: 'ok' });
  if (refused) throw new Error(refused);
  // The first of the short weeks starts at once: the open one may have the times of the real timetable.
  run = await runTick(db, now, seconds === null ? opts : { ...opts, waitUntil: null });
  tell(run);
  while (seconds !== null && run.status !== 'held') {
    run = await runTick(db, now, { ...opts, headStartMs: Infinity });
    tell(run);
  }
} finally { await db.close(); }
if (run.status === 'held') process.exitCode = HELD_EXIT;
