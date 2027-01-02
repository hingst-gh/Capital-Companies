/** The seed of a new world's map can be a secret (`WORLD_SEED`). Nothing that prints or answers may give it away. */
import { execFile } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { createWorld, loadWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { joinAccount } from '../src/server/join.ts';
import { worldHash } from '../src/server/operator/copies.ts';
import { BAD_SEED, openingWorld, secretSeed } from '../src/server/starter.ts';

/** Seeds of the test only, long enough that no other number is taken for one. */
const SEED = 3_141_592_653, OTHER = 2_718_281_828;
const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url)), TICK = file('../src/server/tick/main.ts'), OPERATOR = file('../src/server/operator/main.ts');
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'seed-')); });
afterAll(() => { rmSync(dir, { recursive: true }); });
const at = (name: string): string => `pglite:${join(dir, name)}`;
/** Runs a program with a WORLD_SEED. Gives its exit code and all it printed. */
const run = (main: string, url: string, seed: string | undefined, ...args: string[]): Promise<[number, string]> => new Promise((done) => {
  const env: NodeJS.ProcessEnv = { ...process.env, DATABASE_URL: url, SNAPSHOT_DIR: dir, ENGINE_SHA: 'abc' };
  delete env.WORLD_SEED;
  if (seed !== undefined) env.WORLD_SEED = seed;
  execFile(process.execPath, [main, ...args], { env }, (e, out, err) => done([e ? Number(e.code) : 0, out + err]));
});
async function using<T>(url: string, work: (db: Db) => Promise<T>): Promise<T> { const db = await openDb(url); try { return await work(db); } finally { await db.close(); } }
const hashAt = (url: string): Promise<string> => using(url, async (db) => worldHash((await loadWorld(db, 1)).state));
/** The seed as somebody could read it, in tens or in sixteens. */
const shows = (text: string, seed = SEED): boolean => text.includes(String(seed)) || text.toLowerCase().includes(seed.toString(16)) || text.includes(seed.toLocaleString('en-US'));

describe('the seed in WORLD_SEED', () => {
  it('is a whole number that the engine keeps as it is, or not set', () => {
    expect([undefined, '', ' \n', 'unset', 'unset\n'].map(secretSeed)).toEqual([null, null, null, null, null]);
    expect(['1', ' 42\n', '4294967295', String(SEED)].map(secretSeed)).toEqual([1, 42, 4294967295, SEED]);
    for (const bad of ['0', '-1', '1.5', '4294967296', '99999999999', '1e5', '0x10', '007', 'map', '12 34']) expect(secretSeed(bad), bad).toBeNaN();
  });
  it('makes another world for another seed, and the same one each time', () => {
    const one = worldHash(openingWorld(SEED));
    expect(worldHash(openingWorld(SEED))).toBe(one);
    expect(worldHash(openingWorld(OTHER))).not.toBe(one);
  });
});

describe('the programs', () => {
  it('make the world of the seed and never print it', async () => {
    const url = at('made'), said: string[] = [], tell = async (r: Promise<[number, string]>): Promise<[number, string]> => { const x = await r; said.push(x[1]); return x; };
    expect(await tell(run(TICK, url, `${SEED}\n`, '--new'))).toEqual([0, 'World 1 was made from the secret seed in WORLD_SEED\nWeek 1: not due\n']);
    expect(await hashAt(url)).toBe(worldHash(openingWorld(SEED)));
    // There is a world now, so nobody looks at the seed, good or bad
    for (const later of [String(OTHER), 'nonsense']) expect(await tell(run(TICK, url, later, '--new'))).toEqual([0, 'Week 1: not due\n']);
    expect(await hashAt(url)).toBe(worldHash(openingWorld(SEED)));
    expect((await tell(run(TICK, url, String(SEED), '--now')))[1]).toMatch(/Week 1 published/);

    // The operator's commands that have to do with it
    for (const args of [['report'], ['rebalance'], ['reset', 'economy'], ['copy', 'save', 'then'], ['copy', 'list'], ['reset', 'world'], ['reset', 'world', '--confirm', 'world-1'], ['log']]) {
      const [exit, text] = await tell(run(OPERATOR, url, String(SEED), ...args));
      expect([args, exit, text]).toEqual([args, 0, expect.any(String)]);
      if (args[1] === 'world') expect(text).toContain('the secret seed in WORLD_SEED');
    }
    expect(await hashAt(url)).toBe(worldHash(openingWorld(SEED)));
    expect((await tell(run(OPERATOR, url, undefined, 'reset', 'economy', '--seed', String(OTHER))))[1]).toMatch(/not made from the seed that was given/);
    expect((await tell(run(OPERATOR, url, undefined, 'reset', 'world')))[1]).toMatch(/public knowledge/);
    for (const text of said) expect([shows(text), shows(text, OTHER)], text).toEqual([false, false]);
    expect(shows(JSON.stringify(await using(url, (db) => db.query('select * from game.operator_log'))))).toBe(false);
  }, 180_000);
  it('warn when it is not set', async () => {
    const url = at('unset');
    expect(await run(TICK, url, 'unset', '--new')).toEqual([0, 'Week 1: not due\nWorld 1 was made without WORLD_SEED, so its map follows from its number and is public knowledge\n']);
    expect(await hashAt(url)).toBe(worldHash(openingWorld(1)));
  }, 60_000);
  it('refuse one that is no seed, without saying it, and make nothing', async () => {
    const url = at('bad');
    for (const bad of ['31415926535', '-77777', 'my secret']) expect(await run(TICK, url, bad, '--new')).toEqual([1, `${BAD_SEED}\n`]);
    expect(await using(url, (db) => db.query('select id from game.worlds'))).toEqual([]);
    await run(TICK, url, undefined, '--new');
    expect(await run(OPERATOR, url, '31415926535', 'reset', 'world')).toEqual([1, expect.stringContaining(BAD_SEED)]);
    expect((await run(OPERATOR, url, '31415926535', 'reset', 'world'))[1]).not.toContain('31415926535');
  }, 90_000);
});

describe('what the server answers', () => {
  const served = async (seed: number): Promise<{ text: Record<string, string>; version: string }> => using('pglite:', async (db) => {
    await migrate(db); await createWorld(db, 1, openingWorld(seed));
    await db.query(`insert into game.ticks (world_id, number, status, cutoff_at, resolves_at) values (1, 1, 'open', now() + interval '1 hour', now() + interval '2 hours')`);
    const [{ id }] = await db.query<{ id: string }>('insert into game.accounts default values returning id');
    expect((await joinAccount(db, 1, id, 'Ann')).ok).toBe(true);
    const app = createApp({ db, worldId: 1, allowedOrigin: 'https://play.example.com', ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1) }), text: Record<string, string> = {};
    const own = E.humansOf((await loadWorld(db, 1)).state)[1];
    for (const path of ['/info', '/me', '/ranks', '/catalog', '/clock', '/orders', '/me/statements', `/companies/${E.keyOf(own)}/statements`, '/no-such-page']) {
      const r = await app.request(path, { headers: { [DEV_HEADER]: id } });
      text[path] = `${await r.text()} ${[...r.headers].join(' ')}`;
      if (['/info', '/me', '/ranks', '/catalog'].includes(path)) expect([path, r.status]).toEqual([path, 200]);
    }
    return { text, version: (JSON.parse(text['/info'].slice(0, text['/info'].lastIndexOf('}') + 1)) as { version: string }).version };
  });
  it('has no seed in it, and nothing for people who are not signed in that follows from the map', async () => {
    const a = await served(SEED), b = await served(OTHER);
    for (const [path, text] of Object.entries(a.text)) expect([path, shows(text)]).toEqual([path, false]);
    expect(a.text['/me']).not.toMatch(/"rng"/);
    expect(a.text['/catalog'].split('"cities"')[1]).not.toBe(b.text['/catalog'].split('"cities"')[1]);
    expect(a.version).toBe(b.version); // or somebody could try seeds against it
  }, 60_000);
});
