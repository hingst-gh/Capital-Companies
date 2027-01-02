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
import { catalogOf } from '../src/server/catalog.ts';
import { worldHash } from '../src/server/operator/copies.ts';
import { BAD_DICE, BAD_SEED, grownWorld, openingWorld, secretSeed } from '../src/server/starter.ts';
import { clockFrom } from './jobClock.ts';

/** Seeds of the test only, long enough that no other number is taken for one. */
const SEED = 3_141_592_653, OTHER = 2_718_281_828, DICE = 1_618_033_988, DICE2 = 1_414_213_562;
const file = (path: string): string => fileURLToPath(new URL(path, import.meta.url)), TICK = file('../src/server/tick/main.ts'), OPERATOR = file('../src/server/operator/main.ts');
let dir: string;
beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'seed-')); });
afterAll(() => { rmSync(dir, { recursive: true }); });
const at = (name: string): string => `pglite:${join(dir, name)}`;
/** Runs a program with a WORLD_SEED. Gives its exit code and all it printed. */
const run = (main: string, url: string, seed: string | undefined | { seed?: string; dice?: string }, ...args: string[]): Promise<[number, string]> => new Promise((done) => {
  const env: NodeJS.ProcessEnv = { ...process.env, ...clockFrom(), DATABASE_URL: url, SNAPSHOT_DIR: dir, ENGINE_SHA: 'abc' };
  delete env.WORLD_SEED; delete env.WORLD_DICE;
  const set = typeof seed === 'object' ? seed : { seed };
  if (set.seed !== undefined) env.WORLD_SEED = set.seed;
  if ('dice' in set && set.dice !== undefined) env.WORLD_DICE = set.dice;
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

describe('the number in WORLD_DICE', () => {
  /** What somebody who joins finds on the same plots of land, in the same order. */
  const finds = (w: E.GameState): unknown[] => {
    const joined = E.joinWorld(w, { name: 'Ann' });
    if (typeof joined === 'string') throw new Error(joined);
    const c = E.humansOf(w).find((x) => x.id === joined.companyId)!;
    const found: unknown[] = [];
    for (let n = 0; n < 4; n++) { c.ledger.cash += 1e9; c.ledger.paidIn -= 1e9; expect(E.surveyLand(c, 0, 'M1', 1)).toBeNull(); found.push(...c.surveys!.map((x) => [x.grade, x.reserve])); c.surveys = []; }
    return found;
  };
  it('changes what people find and nothing that they see', () => {
    const one = openingWorld(SEED, DICE), two = openingWorld(SEED, DICE2), none = openingWorld(SEED), seen = (w: E.GameState): string => JSON.stringify([w.cities, catalogOf(w), E.companiesOf(w).map((c) => [c.id, E.nameOf(c)])]);
    expect([seen(two), seen(none)]).toEqual([seen(one), seen(one)]);
    expect(worldHash(openingWorld(SEED, DICE))).toBe(worldHash(one));
    expect(worldHash(two)).not.toBe(worldHash(one));
    const [a, b, c, again] = [one, two, none, openingWorld(SEED, DICE)].map((w) => JSON.stringify(finds(w)));
    expect(JSON.parse(a)).toHaveLength(4);
    expect(new Set([a, b, c]).size).toBe(3);
    expect(again).toBe(a);
  });
  it('is not rolled while nobody plays, and starts the same dice whatever the number of weeks before', () => {
    const w = grownWorld(SEED, 20, DICE), other = grownWorld(SEED, 20, DICE2);
    expect([w.rng, other.rng]).toEqual([DICE, DICE2]);
    expect(new Set(E.computersOf(w).map((c) => c.rng))).toEqual(new Set([1])); // theirs are never rolled: they get the average find
    other.rng = DICE;
    expect(worldHash(other)).toBe(worldHash(w)); // nothing of the weeks alone follows from it
  }, 60_000);
  it('makes the world, is found by reset world, and is never printed', async () => {
    const url = at('dice'), said: string[] = [], both = { seed: String(SEED), dice: `${DICE}\n` }, tell = async (r: Promise<[number, string]>): Promise<[number, string]> => { const x = await r; said.push(x[1]); return x; };
    expect(await tell(run(TICK, url, { ...both, dice: '16180339887' }, '--new'))).toEqual([1, `${BAD_DICE}\n`]);
    expect(await tell(run(TICK, url, both, '--new', '--grow', '3'))).toEqual([0, expect.stringMatching(/^World 1 was made from the secret seed in WORLD_SEED\nWorld 1 has its dice from the secret number in WORLD_DICE\nWorld 1 was played 3 weeks/)]);
    expect(await hashAt(url)).toBe(worldHash(grownWorld(SEED, 3, DICE)));
    // The world does not hold its seed now: the commands that need it take it from WORLD_SEED, or say that they have not found it
    expect((await tell(run(OPERATOR, url, both, 'reset', 'economy')))[1]).not.toMatch(/seed of this world was not found/);
    expect((await tell(run(OPERATOR, url, undefined, 'reset', 'economy')))[1]).toMatch(/seed of this world was not found/);
    // One that is no seed is refused, and one of another world is said to be that
    for (const args of [['reset', 'economy'], ['rebalance'], ['compare', '--with', 'rebalance', '--weeks', '1']]) {
      for (const seed of ['31415926535', 'my map']) expect(await tell(run(OPERATOR, url, { seed }, ...args))).toEqual([1, `${BAD_SEED}\n`]);
      expect(await tell(run(OPERATOR, url, String(OTHER), ...args))).toEqual([0, expect.stringContaining("The number in WORLD_SEED is not the seed of this world's map")]);
    }
    expect((await tell(run(OPERATOR, url, { ...both, dice: 'mine' }, 'rebalance')))[0]).toBe(0); // it rolls no dice
    expect((await tell(run(OPERATOR, url, { dice: 'mine' }, 'reset', 'world')))).toEqual([1, `${BAD_DICE}\n`]);
    expect((await tell(run(OPERATOR, url, both, 'rebalance')))[1]).not.toMatch(/seed of this world was not found/);
    expect((await tell(run(OPERATOR, url, { ...both, dice: String(DICE2) }, 'reset', 'world', '--confirm', 'world-1')))[1]).toMatch(/with its dice from the secret number in WORLD_DICE/);
    expect(await hashAt(url)).toBe(worldHash(openingWorld(SEED, DICE2)));
    await tell(run(OPERATOR, url, both, 'log')); await tell(run(OPERATOR, url, both, 'copy', 'list'));
    for (const text of said) { for (const n of [SEED, OTHER, DICE, DICE2]) expect(shows(text, n), text).toBe(false); expect(text).not.toMatch(/31415926535|my map/); }
    const log = JSON.stringify(await using(url, (db) => db.query('select * from game.operator_log')));
    for (const n of [SEED, DICE, DICE2]) expect(shows(log, n)).toBe(false);
  }, 120_000);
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
  const served = async (seed: number, dice: number): Promise<{ text: Record<string, string>; version: string }> => using('pglite:', async (db) => {
    await migrate(db); await createWorld(db, 1, openingWorld(seed, dice));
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
    const a = await served(SEED, DICE), b = await served(OTHER, DICE2);
    for (const [path, text] of Object.entries(a.text)) expect([path, shows(text), shows(text, DICE)]).toEqual([path, false, false]);
    expect(a.text['/me']).not.toMatch(/"rng"/);
    expect(a.text['/catalog'].split('"cities"')[1]).not.toBe(b.text['/catalog'].split('"cities"')[1]);
    expect(a.version).toBe(b.version); // the cities are for those who have signed in
  }, 60_000);
});
