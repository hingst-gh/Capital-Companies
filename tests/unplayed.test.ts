/** The company a new world is made with, which no account plays: what players and visitors are told of it, which is nothing, until somebody plays it. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { openingWorld, STARTER_NAME } from '../src/server/starter.ts';
import { runTick } from '../src/server/tick/run.ts';
import { fullRanks, publicView } from '../src/server/views/index.ts';
import type { RankBoard } from '../src/shared/api.ts';
import { players } from './rankWorld.ts';

const T0 = Date.parse('2030-01-01T06:00:00Z'), LIMITS = { read: 1e6, order: 1e6, trade: 1e6, join: 1e6, signedOut: 1e6 };
let lite: PGlite, db: Db, dir: string, clock: number, app: ReturnType<typeof createApp>, unowned: string, computers: number;
const now = (): Date => new Date(clock);
async function ask(method: string, path: string, as?: string, body?: unknown): Promise<any> {
  const r = await app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { ...(as ? { [DEV_HEADER]: as } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }) } });
  expect(r.status, `${method} ${path}`).toBe(200);
  return r.json();
}
const world = async (): Promise<GameState> => (await loadWorld(db, 1)).state;
const counted = async (): Promise<number> => (await ask('GET', '/info')).companies;
const week = async (): Promise<void> => {
  const [due] = await db.query<{ at: Date }>("select cutoff_at as at from game.ticks where status <> 'published' order by number limit 1");
  clock = Math.max(clock, +due.at);
  expect((await runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: async (t) => { clock = Math.max(clock, +t); } })).status).toBe('published');
};
async function joined(name: string): Promise<{ as: string; id: string }> {
  const [{ id: as }] = await db.query<{ id: string }>('insert into game.accounts default values returning id');
  return { as, id: (await ask('POST', '/join', as, { name })).companyId };
}
/** The people's companies in a player's list, and on each board the companies and the total. */
async function told(as: string) {
  const { view } = await ask('GET', '/me', as), { boards } = await ask('GET', '/ranks', as) as { boards: RankBoard[] };
  return {
    people: view.companies.filter((c: { kind: string }) => c.kind === 'human').map((c: { id: string }) => c.id).sort(), computers: view.companies.filter((c: { kind: string }) => c.kind === 'computer').length,
    wealth: boards.find((b) => b.id === 'wealth')?.top.map((r) => r.companyId).sort(), total: boards.find((b) => b.id === 'wealth')?.total,
    everywhere: JSON.stringify([view, boards]),
  };
}

beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'unplayed-')); });
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });
beforeEach(async () => {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  const s = openingWorld(1);
  [unowned, computers] = [E.keyOf(s), E.computersOf(s).length];
  await createWorld(db, 1, s);
  clock = T0 - 330_000;
  await openFirstTick(db, 1, { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) });
  app = createApp({ db, worldId: 1, allowedOrigin: null, now, limits: LIMITS, ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1) });
});

describe('a company that no account plays', () => {
  it('is no rival, on no board and in no count, and the players are', async () => {
    expect(computers).toBeGreaterThan(0);
    expect(await counted()).toBe(computers);
    const ann = await joined('Ann & Co'), ben = await joined('Ben & Co'), both = [ann.id, ben.id].sort();
    for (const after of ['joining', 'a week']) {
      if (after === 'a week') await week();
      expect(await counted(), after).toBe(computers + 2);
      for (const { as } of [ann, ben]) {
        const t = await told(as);
        expect([t.people, t.computers], after).toEqual([both, computers]);
        expect(t.everywhere.includes(`"${unowned}"`), after).toBe(false);
        if (after === 'a week') expect([t.wealth, t.total]).toEqual([both, 2]);
      }
    }
    expect(E.humansOf(await world()).map(E.keyOf)).toContain(unowned); // it is still in the world
  });
  it('is there for everybody at once when somebody claims it in development', async () => {
    const ann = await joined('Ann & Co'), cleo = randomUUID();
    await week();
    expect(await told(ann.as)).toMatchObject({ people: [ann.id], wealth: [ann.id], total: 1 });
    expect((await ask('POST', '/dev/claim', cleo)).companyId).toBe(unowned);
    const both = [ann.id, unowned].sort();
    for (const as of [ann.as, cleo]) expect(await told(as)).toMatchObject({ people: both, wealth: both, total: 2 });
    expect(await counted()).toBe(computers + 2);
    const { version } = (await db.query<{ version: number }>('select version from game.worlds'))[0];
    await ask('POST', '/dev/claim', cleo); // changes nothing any more
    expect((await db.query<{ version: number }>('select version from game.worlds'))[0].version).toBe(version);
    await week();
    expect((await told(ann.as)).people).toEqual(both);
  });
  it('is not what a player has after a wipe: the new company is listed and ranked in place of the old', async () => {
    const ann = await joined('Ann & Co'), ben = await joined('Ben & Co'), { life } = (await ask('GET', '/me', ann.as)).view.me.company;
    await ask('POST', '/orders', ann.as, { name: 'wipeAccount', args: { life, confirmName: 'Ann & Co' }, clientId: randomUUID() });
    await week();
    const { id } = (await ask('GET', '/me', ann.as)).view.me.company, both = [id, ben.id].sort();
    expect(id).not.toBe(ann.id);
    expect(await told(ben.as)).toMatchObject({ people: both, wealth: both, total: 2 });
    expect(await counted()).toBe(computers + 2);
  });
  it('leaves the name My Company to the players', async () => {
    const nameOf = async (as: string): Promise<string> => (await ask('GET', '/me', as)).view.me.company.name;
    const wipe = async (as: string): Promise<void> => {
      const { life, name } = (await ask('GET', '/me', as)).view.me.company;
      await ask('POST', '/orders', as, { name: 'wipeAccount', args: { life, confirmName: name }, clientId: randomUUID() });
      await week();
    };
    expect(E.nameOf(await world())).toBe(STARTER_NAME);
    E.assertSound(await world());
    const ann = await joined('Ann & Co'), ben = await joined('Ben & Co');
    await wipe(ann.as);
    expect(await nameOf(ann.as)).toBe('My Company');
    await wipe(ben.as); // now another player has it
    expect(await nameOf(ben.as)).toBe('My Company 2');
  });
  it('lets somebody join as My Company, and has an ordinary name once it is claimed', async () => {
    const ann = await joined('My Company'), cleo = randomUUID();
    await ask('POST', '/dev/claim', cleo);
    expect((await ask('GET', '/me', cleo)).view.me.company).toMatchObject({ id: unowned, name: 'My Company 2' });
    expect((await ask('GET', '/me', ann.as)).view.me.company.name).toBe('My Company');
  });
  it('is called My Company when it is claimed and no player has that name', async () => {
    const cleo = randomUUID();
    await ask('POST', '/dev/claim', cleo);
    expect((await ask('GET', '/me', cleo)).view.me.company.name).toBe('My Company');
    await week();
    E.assertSound(await world());
  });
  it('has no store in the list of a city', () => {
    const [w, ann, ben] = players('Ann', 'Ben'), stores = (played?: Set<string>): unknown[] => publicView(w, played).cities[0].stores;
    for (const c of [ann, ben]) {
      E.post(c.ledger, { cash: 50_000_000_00, paidIn: -50_000_000_00 }, c.cf, 'financing');
      expect(E.build(c, 'C5', 0)).toBeNull();
      const f = c.facilities.find((x) => x.recipe === 'C5')!; f.buildTicksLeft = 0; f.prestige = { now: c === ann ? 50 : 60 };
    }
    const row = (prestige: number) => ({ store: 'C5', company: null, standard: null, prestige });
    expect(stores()).toEqual([row(60), row(50)]);
    expect(stores(new Set([E.keyOf(ben)]))).toEqual([row(60)]);
  });
  it('stays in the list while the boards name it, but on no leaderboard', () => {
    const [w, ann, ben] = players('Ann', 'Ben'), played = new Set([E.keyOf(ben)]), names = (): unknown[] => publicView(w, played).companies.map((c) => c.name);
    expect(names()).toEqual(['Ben']);
    E.listingOf(ann)!.public = true;
    expect(names()).toEqual(['Ann', 'Ben']);
    for (const b of fullRanks(w, played).boards) expect(b.rows.map((r) => r.name)).not.toContain('Ann');
    expect(fullRanks(w, played).boards.find((b) => b.id === 'wealth')!.rows).toHaveLength(1);
  });
});
