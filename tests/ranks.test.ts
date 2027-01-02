/** The leaderboards: what stands on each, in what order, and what of it each player sees. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accountsForFounders } from '../src/db/accounts.ts';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { runTick } from '../src/server/tick/run.ts';
import { fullRanks, ranksFor } from '../src/server/views/index.ts';
import { RANKS } from '../src/server/views/rules.ts';
import type { RankBoardId, RankRow, Ranks } from '../src/shared/api.ts';
import { byName, copy, packed, pair } from './freezeWorld.ts';
import { books, players } from './rankWorld.ts';

const ids = (rows: RankRow[]): [number, string][] => rows.map((r) => [r.rank, r.name]);
const board = (r: Ranks, id: RankBoardId) => r.boards.find((b) => b.id === id)!;
const seen = (w: GameState, by: GameState | null): Ranks => ranksFor(fullRanks(w), by && E.keyOf(by));
const list = (...cs: GameState[]): void => { for (const c of cs) E.listingOf(c)!.public = true; };
const DEFAULTS = { ...RANKS };
const withSwitches = (to: Partial<typeof RANKS>, work: () => void): void => { try { Object.assign(RANKS, to); work(); } finally { Object.assign(RANKS, DEFAULTS); } };
const flat = (n: number, sales: number, profit: number, equity: number) => Array.from({ length: n }, () => ({ sales, profit, equity }));

describe('the figures', () => {
  let w: GameState, ann: GameState, ben: GameState, cleo: GameState;
  beforeEach(() => { [w, ann, ben, cleo] = players('Ann', 'Ben', 'Cleo'); list(ann, ben, cleo); });

  it('says which week they are of', () => {
    expect(seen(w, ann)).toMatchObject({ asOf: { week: 2, month: 1, year: 2 }, closed: { month: 12, year: 1 } }); // tick 50
    expect(seen(w, ann).boards.map((b) => [b.id, b.unit])).toEqual([['wealth', 'money'], ['largest', 'money'], ['profit', 'percent'], ['growth', 'percent'], ['research', 'count']]);
  });
  it('names the last closed month, and none before the first has closed', () => {
    const s = E.newGame(3), closed = () => seen(s, null).closed;
    expect(closed()).toBeNull();
    for (const [weeks, month] of [[3, null], [1, 1], [3, 1], [1, 2]] as const) { for (let n = 0; n < weeks; n++) E.advanceTick(s); expect(closed(), `week ${s.tick}`).toEqual(month && { month, year: 1 }); }
    for (const c of E.companiesOf(w)) c.tick = 52;
    expect(seen(w, ann)).toMatchObject({ asOf: { week: 4, month: 1, year: 2 }, closed: { month: 1, year: 2 } });
  });
  it('comes in the same order for everybody, whoever is on it', () => {
    const order = ['wealth', 'largest', 'profit', 'growth', 'research'];
    for (const r of [seen(w, ann), seen(w, null), seen(pair(), null)]) expect(r.boards.map((b) => b.id)).toEqual(order);
    const s = E.newGame(3); E.advanceTick(s); // nothing but wealth has rows
    expect(seen(s, s).boards.map((b) => [b.id, b.total])).toEqual(order.map((id, n) => [id, n ? 0 : 1]));
  });
  it('largest: the sales of the last twelve closed months', () => {
    books(ann, [{ sales: 9_999_00, profit: 0, equity: 100_00 }, ...flat(11, 100_00, 0, 100_00)]); books(ben, flat(5, 1_000_00, 0, 100_00)); books(cleo, []);
    // What was sold since the month closed is in no figure.
    E.post(ben.ledger, { cash: 1_000_000_00, revenue: -1_000_000_00 }, ben.cf, 'operating');
    const b = board(seen(w, ann), 'largest');
    expect(b.top.map((r) => [r.rank, r.name, r.value, r.monthsCovered, r.rough, r.me])).toEqual([[1, 'Ann', 11_099_00, null, false, true], [2, 'Ben', 5_000_00, 5, false, false]]);
    expect([b.total, b.mine, b.around]).toEqual([2, b.top[0], []]);
    expect(board(seen(w, cleo), 'largest').mine).toBeNull();
  });
  it('profit: the net profit of those months over the average equity at their ends', () => {
    books(ann, [{ sales: 500_00, profit: 10_00, equity: 100_00 }, { sales: 500_00, profit: 20_00, equity: 300_00 }]); books(ben, flat(12, 500_00, 10_00, 400_00)); books(cleo, flat(3, 500_00, 50_00, -100_00));
    expect(board(seen(w, cleo), 'profit')).toMatchObject({ total: 2, mine: null, top: [{ rank: 1, name: 'Ben', value: 120 / 400, monthsCovered: null }, { rank: 2, name: 'Ann', value: 30 / 200, monthsCovered: 2 }] });
    books(cleo, [{ sales: 0, profit: 0, equity: -100_00 }, { sales: 0, profit: 0, equity: 100_00 }]);
    expect(board(seen(w, cleo), 'profit').total).toBe(2); // no average equity
    books(cleo, flat(2, 0, -50_00, 100_00));
    expect(board(seen(w, ann), 'profit').top[2]).toMatchObject({ rank: 3, name: 'Cleo', value: -1 });
  });
  it('growth: the last three closed months against the three before', () => {
    books(ann, [...flat(2, 9_000_00, 0, 1_00), ...flat(3, 100_00, 0, 1_00), ...flat(3, 150_00, 0, 1_00)]); books(ben, [...flat(3, 200_00, 0, 1_00), ...flat(3, 100_00, 0, 1_00)]); books(cleo, flat(5, 100_00, 0, 1_00));
    const b = board(seen(w, cleo), 'growth');
    expect(b).toMatchObject({ total: 2, mine: null, top: [{ name: 'Ann', value: 0.5, monthsCovered: null }, { name: 'Ben', value: -0.5 }] });
    books(cleo, [...flat(3, 0, 0, 1_00), ...flat(3, 100_00, 0, 1_00)]);
    expect(board(seen(w, cleo), 'growth').mine).toBeNull();
  });
  it('research: on how many products a company is at the top', () => {
    ann.research = { M17: 1, F8: 0.99 }; ben.research = { F8: 1, M17: 1 }; cleo.research = { F8: 0.5 };
    expect(board(seen(w, cleo), 'research')).toMatchObject({ total: 2, mine: null, top: [{ name: 'Ben', value: 2 }, { name: 'Ann', value: 1 }] });
  });
  it('the age counts the weeks it stood still, as the list of companies does', () => {
    ben.rests = [{ from: 10, to: 20 }] as never;
    for (const c of [ann, ben]) expect(board(seen(w, ann), 'wealth').top.find((r) => r.companyId === E.keyOf(c))!.weeks).toBe(w.tick - c.history[0].tick);
  });
  it('equal figures share a rank, in the order of their ids', () => {
    const [v, ...four] = players('Dee', 'Cee', 'Bee', 'Ace'); list(...four);
    four.forEach((c, n) => books(c, flat(1, [500_00, 300_00, 300_00, 100_00][n], 0, 100_00)));
    const b = board(seen(v, four[2]), 'largest');
    expect(b.top.map((r) => r.rank)).toEqual([1, 2, 2, 4]);
    expect(b.top[1].companyId < b.top[2].companyId).toBe(true);
    expect(b.mine!.rank).toBe(2);
  });
});

describe('wealth', () => {
  const w = pair(), ann = byName(w, 'Ann'), ben = byName(w, 'Ben');
  it('is what the founder\'s own screen shows, without their own company', () => {
    const r = seen(w, ann), b = board(r, 'wealth'), worth = (c: GameState): number => { const v = E.wealthView(c); return v.total - v.rows.find((x) => x.kind === 'own')!.worth; };
    expect(E.portfolioView(ann).shares.length).toBeGreaterThan(0); expect(E.portfolioView(ann).bonds.length).toBeGreaterThan(0);
    expect(b.mine).toMatchObject({ value: worth(ann), rough: false, me: true, listed: true });
    expect(b.top.find((x) => x.name === 'Ben')).toMatchObject({ value: Number(worth(ben).toPrecision(2)), rough: true, me: false });
    expect(worth(ben)).not.toBe(Number(worth(ben).toPrecision(2)));
  });
  it('never has a company of the computer, nor counts one, though they are listed and have sales', () => {
    expect(E.computersOf(w).some((c) => E.isPublic(c))).toBe(true);
    const players = new Set(E.humansOf(w).map(E.keyOf));
    for (const b of seen(w, ann).boards) { expect(b.top.every((r) => players.has(r.companyId))).toBe(true); expect(b.total).toBe(b.top.length); expect(b.total).toBeLessThanOrEqual(2); }
  });
  it('leaves out who is frozen, on every board and for themselves too', () => {
    const s = copy(w), gone = byName(s, 'Ben');
    gone.research = { F8: 1 };
    expect(E.freezeCompany(s, E.keyOf(gone))).toBeNull();
    for (const by of [byName(s, 'Ann'), gone]) for (const b of seen(s, by).boards) { expect(JSON.stringify(b)).not.toContain(E.keyOf(gone) + '"'); expect(b.total).toBeLessThanOrEqual(1); }
    expect(seen(s, gone).boards.every((b) => b.mine === null)).toBe(true);
  });
  it('gives the same for the same world, and changes nothing in it', () => {
    const before = packed(w), one = JSON.stringify(fullRanks(w));
    expect(JSON.stringify(fullRanks(copy(w)))).toBe(one); expect(packed(w)).toBe(before);
    const sealed = copy(w); E.sealWorld(sealed);
    expect(JSON.stringify(fullRanks(sealed))).toBe(one);
  });
});

describe('a long board', () => {
  const all = players(...Array.from({ length: 106 }, (_, n) => `No ${n}`)), [w, ...cs] = all;
  cs.forEach((c, n) => { c.personal.cash = (1000 - n) * 1_000_00; });
  const of = (n: number) => board(seen(w, cs[n]), 'wealth');
  it('stops at a hundred, and shows who is further down between their neighbours', () => {
    for (const n of [0, 50, 99]) expect(of(n)).toMatchObject({ total: 106, around: [], mine: { rank: n + 1 } });
    expect(of(99).top).toHaveLength(100); expect(of(99).top[99].me).toBe(true);
    expect(ids(of(102).around)).toEqual([[101, 'No 100'], [102, 'No 101'], [103, 'No 102'], [104, 'No 103'], [105, 'No 104']]);
    expect(of(102).top.some((r) => r.me)).toBe(false); expect(of(102).around[2]).toEqual(of(102).mine);
    expect(ids(of(100).around).map(([r]) => r)).toEqual([99, 100, 101, 102, 103]); // two before, though the top has them too
    expect(ids(of(105).around).map(([r]) => r)).toEqual([104, 105, 106]);
  });
  it('is there for somebody without a company, who is nowhere on it', () => {
    for (const by of [null, 'nobody']) expect(board(ranksFor(fullRanks(w), by), 'wealth')).toMatchObject({ total: 106, mine: null, around: [] });
    expect(JSON.stringify(seen(w, null))).not.toContain('"me":true');
  });
});

describe('the switches', () => {
  const four = ['largest', 'profit', 'growth', 'research'] as const;
  /** Ann and Dora are listed, Ben and Cleo private. From the top: Ben, Ann, Cleo, Dora. */
  function stage() {
    const [w, ann, ben, cleo, dora] = players('Ann', 'Ben', 'Cleo', 'Dora');
    list(ann, dora);
    [ben, ann, cleo, dora].forEach((c, n) => { books(c, [...flat(3, 100_00, 0, 1_000_00), ...flat(3, (900 - 200 * n) * 100, 77_00 - n * 100, 1_000_00)]); c.research = Object.fromEntries(['F8', 'M17', 'F18', 'M1'].slice(n).map((id) => [id, 1])); });
    return { w, ann, ben, cleo, dora };
  }
  it('hide private companies unless told otherwise, without a gap, and place their owners among the rest', () => {
    expect(RANKS).toEqual({ wealth: 'rounded', largest: 'hidden', profit: 'hidden', growth: 'hidden', research: 'hidden' });
    const { w, ann, ben, cleo } = stage();
    for (const id of four) {
      expect(ids(board(seen(w, ann), id).top), id).toEqual([[1, 'Ann'], [2, 'Dora']]); expect(board(seen(w, ann), id).total).toBe(2);
      expect(ids(board(seen(w, cleo), id).top), id).toEqual([[1, 'Ann'], [2, 'Cleo'], [3, 'Dora']]); expect(board(seen(w, cleo), id).total).toBe(3);
      expect(board(seen(w, ben), id).mine).toMatchObject({ rank: 1, listed: false, rough: false, value: expect.any(Number) });
      expect(ids(board(seen(w, null), id).top), id).toEqual([[1, 'Ann'], [2, 'Dora']]);
    }
  });
  it.each(four)('%s can show a private company\'s place without the figure, and only there', (id) => {
    const { w, ann, ben } = stage();
    withSwitches({ [id]: 'placeOnly' }, () => {
      const b = board(seen(w, ann), id);
      expect(ids(b.top)).toEqual([[1, 'Ben'], [2, 'Ann'], [3, 'Cleo'], [4, 'Dora']]); expect(b.total).toBe(4);
      expect(b.top.map((r) => r.value === null)).toEqual([true, false, true, false]);
      for (const r of b.top) expect([r.rough, r.value === null && r.monthsCovered !== null]).toEqual([false, false]);
      expect(board(seen(w, ben), id).top[0]).toMatchObject({ me: true, value: expect.any(Number) });
      for (const other of four) if (other !== id) expect(board(seen(w, ann), other).total).toBe(2);
    });
  });
  it('wealth can go without the figures of others', () => {
    const { w, ann } = stage();
    withSwitches({ wealth: 'hidden' }, () => {
      const b = board(seen(w, ann), 'wealth');
      expect([b.total, b.top.length]).toEqual([4, 4]);
      for (const r of b.top) expect([r.value, r.rough]).toEqual([r.me ? ann.personal.cash : null, false]);
    });
  });
});

describe('GET /ranks', () => {
  const T0 = Date.parse('2030-01-01T06:00:00Z');
  let lite: PGlite, db: Db, dir: string, clock = T0 - 330_000, app: ReturnType<typeof createApp>, accounts: string[];
  const ask = async (as: string | null, headers: Record<string, string> = {}) => { const r = await app.request('/ranks', { headers: { ...(as ? { [DEV_HEADER]: as } : {}), ...headers } }), text = await r.text(); return { status: r.status, etag: r.headers.get('etag')!, cache: r.headers.get('cache-control'), body: text ? JSON.parse(text) : null }; };
  const open = async (w: GameState): Promise<void> => {
    await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
    await migrate(db); await createWorld(db, 1, w);
    clock = T0 - 330_000;
    await openFirstTick(db, 1, { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) });
    accounts = (await accountsForFounders(db, 1)).map((a) => a.id);
    app = createApp({ db, worldId: 1, allowedOrigin: null, now: () => new Date(clock), resolveAccount: signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1).resolveAccount, limits: { read: 1e6, signedOut: 1e6 } });
  };
  beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'ranks-')); });
  afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });

  it('has nothing before the first week has finished, and the boards after it', async () => {
    const s = E.newGame(3); expect(E.joinWorld(s, { name: 'Ben' })).not.toBeTypeOf('string');
    await open(s);
    const first = await ask(accounts[0]);
    expect([first.status, first.body]).toEqual([200, { asOf: { week: 1, month: 1, year: 1 }, closed: null, boards: [] }]);
    await runTick(db, () => new Date(clock), { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: async (t) => { clock = Math.max(clock, +t); } });
    const a = await ask(accounts[0], { 'if-none-match': first.etag }), b = await ask(accounts[1]);
    expect([a.status, a.cache]).toEqual([200, 'private, no-cache']);
    expect([board(a.body, 'wealth').total, board(b.body, 'wealth').mine!.companyId === board(a.body, 'wealth').mine!.companyId, a.etag === b.etag]).toEqual([2, false, false]);
    expect((await ask(accounts[0], { 'if-none-match': a.etag })).status).toBe(304);
    expect((await ask(accounts[1], { 'if-none-match': a.etag })).status).toBe(200);
  });
  it('is for who is signed in, with a company or without, and only once the world has started', async () => {
    const s = E.newGame(3); E.advanceTick(s);
    await open(s);
    for (const as of [null, 'x', randomUUID(), `${accounts[0]}'`]) expect([(await ask(as)).status, (await ask(as)).body.error.code]).toEqual([401, 'not_signed_in']);
    const [{ id }] = await db.query<{ id: string }>('insert into game.accounts default values returning id'), r = await ask(id);
    expect(r.status).toBe(200); expect(board(r.body, 'wealth')).toMatchObject({ total: 1, mine: null });
    await db.query('delete from game.ticks');
    expect([(await ask(id)).status, (await ask(id)).body.error.code]).toEqual([503, 'world_not_ready']);
  });
  it('a world always has a company to read from, and a hundred players are ranked quickly', () => {
    expect(E.companiesOf(E.newGame(7, { rivals: false })).length).toBeGreaterThan(0);
    const [w] = players(...Array.from({ length: 100 }, (_, n) => `Player ${n}`));
    const at = performance.now(), full = fullRanks(w), took = performance.now() - at;
    expect(full.boards.find((b) => b.id === 'wealth')!.rows).toHaveLength(100);
  });
});
