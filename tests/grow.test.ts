/** A new world that is played forward without players before it opens (`--grow`). */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { lastRecords } from '../src/db/records.ts';
import { openDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import { buildReport } from '../src/ops/report.ts';
import { joinAccount } from '../src/server/join.ts';
import { worldHash } from '../src/server/operator/copies.ts';
import { grownWorld, growRefusal, openingWorld, STARTER_NAME } from '../src/server/starter.ts';
import { runTick } from '../src/server/tick/run.ts';
import { clockFrom } from './jobClock.ts';

const MAIN = fileURLToPath(new URL('../src/server/tick/main.ts', import.meta.url)), WEEKS = 60;
let dir: string;
const SECRETS = { WORLD_SEED: '77', WORLD_DICE: '99' };
const jobAt = (start: string | undefined, url: string, ...args: string[]): Promise<[number, string]> => new Promise((done) => {
  execFile(process.execPath, [MAIN, ...args], { env: { ...process.env, ...clockFrom(start), ...SECRETS, DATABASE_URL: url, SNAPSHOT_DIR: dir, ENGINE_SHA: 'abc' } }, (e, out, err) => done([e ? Number(e.code) : 0, out + err]));
});
const job = (url: string, ...args: string[]): Promise<[number, string]> => jobAt(undefined, url, ...args);
async function using<T>(url: string, work: (db: Db) => Promise<T>): Promise<T> { const db = await openDb(url); try { return await work(db); } finally { await db.close(); } }
const stored = (db: Db) => db.query(`select 'world' as id, hash, state::text as text from game.worlds union all select id, hash, state::text from game.companies union all select id, hash, state::text from game.founders order by 1`);
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'grow-')); });
afterAll(() => { rmSync(dir, { recursive: true }); });

describe('a world that is played forward', () => {
  it('is what the tick job publishes in as many weeks without players, can be joined, and goes on', async () => {
    const url = `pglite:${join(dir, 'grown')}`, [exit, said] = await job(url, '--new', `--grow=${WEEKS}`);
    expect([exit, said]).toEqual([0, expect.stringMatching(/^World 1 was made from the secret seed in WORLD_SEED\nWorld 1 has its dice from the secret number in WORLD_DICE\nWorld 1 was played 60 weeks forward in \d+\.\d s\. The first week for players is week 61\nWeek 61: not due\n$/)]);
    const byJob = await using('pglite:', async (db) => {
      await migrate(db); await createWorld(db, 1, openingWorld(77, 99));
      let clock = Date.parse('2030-01-01T00:00:00Z');
      await openFirstTick(db, 1, { cutoffAt: new Date(clock), resolvesAt: new Date(clock) });
      for (let n = 1; n <= WEEKS; n++) {
        const r = await runTick(db, () => new Date(clock), { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: async (t) => { clock = Math.max(clock, +t); } });
        if (r.status !== 'published' || r.tick !== n) throw new Error(JSON.stringify(r));
        clock = +r.next.cutoffAt;
      }
      return stored(db);
    });
    await using(url, async (db) => {
      expect(JSON.stringify(await stored(db)) === JSON.stringify(byJob)).toBe(true);
      const { state } = await loadWorld(db, 1);
      E.assertSound(state);
      expect(state.tick).toBe(WEEKS);
      expect(await db.query(`select number, status, resolves_at > now() as ahead from game.ticks`)).toEqual([{ number: WEEKS + 1, status: 'open', ahead: true }]);

      const [{ id }] = await db.query<{ id: string }>('insert into game.accounts default values returning id'), joined = await joinAccount(db, 1, id, 'My Company');
      expect(joined).toMatchObject({ ok: true, waiting: false, week: WEEKS + 1 });
    });
    expect(await job(url, '--now')).toEqual([0, expect.stringMatching(/Week 61 published/)]);
    await using(url, async (db) => {
      E.assertSound((await loadWorld(db, 1)).state);
      const records = await lastRecords(db, 1);
      expect(records.map((r) => r.tick)).toEqual([WEEKS + 1]);
      expect(() => buildReport(records)).not.toThrow();
    });

    // There is a world now: nothing of it changes
    const before = await using(url, async (db) => [await stored(db), await db.query('select * from game.ticks')]);
    expect(await job(url, '--new', '--grow', '60')).toEqual([0, 'World 1 is there already, so --grow 60 is ignored\nWeek 62: not due\n']);
    expect(await using(url, async (db) => [await stored(db), await db.query('select * from game.ticks')])).toEqual(before);
  }, 180_000);
  it('opens with a whole week when the cutoff passes while it is played', async () => {
    // Two seconds before the cutoff. The weeks take longer than that, and the timetable is looked at after them: the week that is nearly over is not the first.
    const url = `pglite:${join(dir, 'boundary')}`, [exit, said] = await jobAt('2100-01-01T17:59:28Z', url, '--new', `--grow=${WEEKS}`);
    expect([exit, said]).toEqual([0, expect.stringMatching(/Week 61: not due\n$/)]);
    expect(await using(url, (db) => db.query('select number, status, cutoff_at as cutoff, resolves_at as ends from game.ticks'))).toEqual([{ number: WEEKS + 1, status: 'open', cutoff: new Date('2100-01-01T23:59:30Z'), ends: new Date('2100-01-02T00:00:00Z') }]);
  }, 60_000);
  it('leaves the company nobody plays as it was', () => {
    const was = openingWorld(2), w = grownWorld(2, WEEKS);
    expect(E.nameOf(w)).toBe(STARTER_NAME);
    expect([w.ledger, w.personal.cash, w.facilities, w.inv, w.plots, w.founder!.id, w.id, !!w.frozen, E.isPublic(w)]).toEqual([was.ledger, was.personal.cash, [], was.inv, was.plots, was.founder!.id, was.id, false, false]);
    expect(w.exceptions).toEqual([]);
    expect(E.computersOf(w).length).toBe(E.computersOf(was).length);
  });
  it('is a new one with 0 weeks, and the same each time', () => {
    expect(worldHash(grownWorld(5, 0))).toBe(worldHash(openingWorld(5)));
    expect(worldHash(grownWorld(5, 3))).toBe(worldHash(grownWorld(5, 3)));
    expect(worldHash(grownWorld(5, 3))).not.toBe(worldHash(grownWorld(6, 3)));
  });
  it('takes 0 to 200 weeks, and only for a new world', async () => {
    expect([0, 1, 200].map(growRefusal)).toEqual([null, null, null]);
    for (const no of [-1, 201, 1.5, NaN]) expect(growRefusal(no)).toBe('--grow takes a whole number of weeks from 0 to 200.');
    const url = `pglite:${join(dir, 'never')}`;
    for (const no of ['201', '-1', '1.5', '', 'many', '1e1']) expect(await job(url, '--new', `--grow=${no}`), no).toEqual([1, '--grow takes a whole number of weeks from 0 to 200.\n']);
    expect(await job(url, '--grow', '5')).toEqual([1, '--grow goes with --new: only a new world can be played forward.\n']);
  }, 60_000);
});
