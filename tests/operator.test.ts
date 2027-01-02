/** The operator's commands: copies of a world, sending every player back to the join page, a new world. */
import { execFileSync } from 'node:child_process';
import { randomInt, randomUUID } from 'node:crypto';
import { mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { accountsForFounders } from '../src/db/accounts.ts';
import { openPg, pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { submitOrder } from '../src/db/orders.ts';
import { lockWorld, openFirstTick } from '../src/db/ticks.ts';
import { createWorld, loadWorld, toRows } from '../src/db/worldRows.ts';
import { K, touchTuning } from '../src/data/constants.ts';
import { LAND } from '../src/data/land.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { lendToAbsent } from '../src/engine/absence.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { joinAccount } from '../src/server/join.ts';
import { Refused, runCommand } from '../src/server/operator/commands.ts';
import type { Command, Options, Outcome } from '../src/server/operator/commands.ts';
import { worldHash } from '../src/server/operator/copies.ts';
import { restartEconomy } from '../src/server/operator/economy.ts';
import { playersHold, removePlayers } from '../src/server/operator/players.ts';
import { rejoin } from '../src/server/rejoin.ts';
import { settingOf } from '../src/server/operator/trial.ts';
import { planRebalance, rebalanceOf, rebalanceStep, seedOf } from '../src/server/tick/rebalance.ts';
import { grownWorld, openingWorld, STARTER_NAME } from '../src/server/starter.ts';
import { runTick } from '../src/server/tick/run.ts';
import { byName, copy as copyOf, packed, pair } from './freezeWorld.ts';
import { peopleAtPlay } from './manyPeople.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const T0 = Date.parse('2030-01-01T06:00:00Z'), OPEN = { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) };
let lite: PGlite, db: Db, dir: string, clock: number;
const now = (): Date => new Date(clock);
const op = (c: Command, o: Partial<Options> = {}): Promise<Outcome> => runCommand(db, c, { worldId: 1, now, ...o });
const sure = (c: Command): Promise<Outcome> => op(c, { confirm: 'world-1' });
const world = async (): Promise<GameState> => (await loadWorld(db, 1)).state;
const hash = async (): Promise<string> => worldHash(await world());
const accounts = (): Promise<Record<string, unknown>[]> => db.query('select * from game.accounts order by id');
/** Every table of the game and of sign-in but the operator's own two, as text. */
async function everything(but: string[] = []): Promise<Record<string, string>> {
  const tables = await db.query<{ s: string; t: string }>(`select table_schema as s, table_name as t from information_schema.tables where table_schema in ('game', 'auth') order by 1, 2`), out: Record<string, string> = {};
  for (const { s, t } of tables) if (!['world_copies', 'operator_log', ...but].includes(t)) out[t] = JSON.stringify(await db.query(`select x::text as x from ${s}."${t}" x order by 1`));
  return out;
}
const week = async (): Promise<void> => { const r = await runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: null }); if (r.status !== 'published') throw new Error(JSON.stringify(r)); };
const signUp = async (): Promise<string> => (await db.query<{ id: string }>('insert into game.accounts default values returning id'))[0].id;
const order = async (a: { id: string; companyId: string }, type: string, args: Record<string, unknown>) => {
  const [f] = await db.query<{ id: string }>('select founder_id as id from game.accounts where id = $1', [a.id]);
  const r = await submitOrder(db, { worldId: 1, founderId: f.id, companyId: a.companyId, clientId: randomUUID(), type, args }, now());
  if (!r.ok) throw new Error(r.error);
};
/** Leaves a company without cash, so that the government lends for its debts when it freezes. */
const spend = (c: GameState): void => E.post(c.ledger, { paidIn: c.ledger.cash, cash: -c.ledger.cash }, c.cf, 'financing');

/** Ann and Ben, whose companies and founders hold each other's shares and bonds and some of a computer-run company's. Made once, for it takes two years of the game. */
let PAIR: GameState;
beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'operator-')); PAIR = pair(); }, 120_000);
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });
beforeEach(async () => {
  await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations');
  await migrate(db);
  clock = T0 - 3_600_000;
});
interface Step { tick: number; text: string }
let busyWeeks: Step[] | undefined;
/**
 * Three people who do all that the game lets them for 160 weeks, with a listing, a takeover and a shop among it: the world after every step of some of its
 * weeks. It is played once for all tests. Its players weigh only these products when they build: weighing all of them, and shops above all, took most of a
 * minute and changed nothing in the deals between people. The shop is built for them.
 */
function busy(weeks: (tick: number) => boolean): GameState[] {
  if (!busyWeeks) {
    const all: Step[] = [], MAKE: ProductId[] = ['M4', 'M6', 'M13', 'M27', 'T9', 'T10'];
    let shop = false;
    const { done } = peopleAtPlay(160, (s) => {
      if (!shop && s.tick === 10) { shop = true; expect(E.build(E.humansOf(s)[1], 'C4', 0)).toBeNull(); }
      if (s.tick % 9 === 0 || s.tick % 20 === 5) all.push({ tick: s.tick, text: packed(s) });
    }, 5, undefined, (id) => MAKE.includes(id));
    // All of it did happen
    for (const deal of ['bond', 'bondOrder', 'call', 'shares', 'sell', 'soldLand', 'survey', 'listed', 'ipo', 'takeover', 'dividend', 'birchBuys', 'failed']) expect([deal, done[deal] > 0]).toEqual([deal, true]);
    busyWeeks = all;
  }
  return busyWeeks.filter((x) => weeks(x.tick)).map((x) => { const s = JSON.parse(x.text) as GameState; E.linkRealm(s); return s; });
}
async function start(w = copyOf(PAIR)): Promise<{ id: string; companyId: string }[]> {
  await createWorld(db, 1, w);
  await openFirstTick(db, 1, OPEN);
  const order = ['Ann', 'Ben'].map((n) => byName(w, n).id), players = (await accountsForFounders(db, 1)).sort((a, b) => order.indexOf(a.companyId) - order.indexOf(b.companyId));
  await db.query(`update game.accounts set joined_at = now(), last_seen_at = $1, last_seen_tick = ${w.tick}, wipe_count = 1, last_wipe_at = $1, last_wipe_tick = 7`, [now()]);
  await db.query(`insert into auth."user" ("id", "name", "email", "emailVerified") select id, '', id || '@example.com', true from game.accounts`);
  return players;
}

describe('every command that changes the world', () => {
  const COMMANDS: Command[] = [{ do: 'reset players' }, { do: 'reset world', seed: 4 }, { do: 'reset economy', weeks: 1 }, { do: 'copy restore', name: 'old', players: 'keep' }, { do: 'copy restore', name: 'old', players: 'detach' }];
  it('shows what it would do and changes nothing, refuses a wrong name, keeps a copy first, and is undone by it to the last row', async () => {
    const [ann, ben] = await start();
    await op({ do: 'copy save', name: 'old' });
    await order(ann, 'renameCompany', { name: 'Ann & Co' });
    await week();
    const [{ waiter }] = [{ waiter: await signUp() }];
    await order(ben, 'renameCompany', { name: 'Ben & Co' });
    // The timetable and the version of the world move on, and when a player was last here is not taken back. The records for the report start anew.
    const before = await everything(['worlds', 'snapshots', 'week_records']), was = await hash();
    for (const c of COMMANDS) {
      const all = await everything(), copies = await db.query('select name from game.world_copies');
      const dry = await op(c);
      expect(dry.done).toBe(false);
      expect(dry.text).toContain('Nothing has changed');
      await expect(op(c, { confirm: 'world-2' })).rejects.toThrow(/called "world-1", not "world-2"/);
      expect(await everything()).toEqual(all);
      expect(await db.query('select name from game.world_copies')).toEqual(copies);

      const did = await sure(c);
      expect(did.done).toBe(true);
      expect(did.copy).toMatch(/^auto-20300101t050000-before-/);
      expect(did.text).toContain('The world is sound');
      // What was shown is what was done.
      for (const line of dry.text.split('\n\n')[0].split('\n').slice(1, c.do === 'reset economy' ? undefined : -1)) expect(did.text).toContain(line);
      expect(did.hash).toBe(await hash());
      expect(did.hash).not.toBe(was);
      E.assertSound(await world());
      expect((await db.query<{ n: number }>('select count(*)::int as n from auth."user"'))[0].n).toBe(2);

      await sure({ do: 'copy restore', name: did.copy!, players: 'keep' });
      expect(await hash()).toBe(was);
      const after = await everything(['worlds', 'snapshots', 'week_records']);
      for (const t of Object.keys(before)) expect(after[t], `${c.do}: ${t}`).toBe(before[t]);
    }
    expect((await db.query('select founder_id from game.accounts where id = $1', [waiter]))[0]).toEqual({ founder_id: null });
    const { text } = await op({ do: 'log' });
    for (const c of COMMANDS) expect(text).toContain(`${c.do}, week ${E.companiesOf(PAIR)[0].tick + 1}, undone by auto-`);
    await week();
    E.assertSound(await world());
  });

  it('refuses while a week is being resolved, unless the job has long died', async () => {
    await start();
    await op({ do: 'copy save', name: 'old' });
    await db.query(`update game.ticks set status = 'closed', started_at = $1`, [now()]);
    const all = await everything();
    for (const c of [...COMMANDS, { do: 'rebalance' }, { do: 'rebalance stop' }, { do: 'copy save', name: 'new' }, { do: 'copy delete', name: 'old' }] as Command[]) await expect(sure(c)).rejects.toThrow(Refused);
    expect(await everything()).toEqual(all);
    clock += 11 * 60_000;
    await sure({ do: 'reset players' });
  });

  it('goes by the name the world was given', async () => {
    await start();
    expect((await op({ do: 'name', name: 'live' })).done).toBe(false);
    await sure({ do: 'name', name: 'live' });
    await expect(sure({ do: 'reset world' })).rejects.toThrow(/called "live"/);
    await op({ do: 'reset world' }, { confirm: 'live' });
    await expect(op({ do: 'reset players' }, { confirm: 'world-1' })).rejects.toThrow(/called "live"/);
    await expect(op({ do: 'reset world', seed: 0 })).rejects.toThrow(/whole number/);
    await expect(op({ do: 'reset players' }, { worldId: 3 })).rejects.toThrow(/no world 3/);
  });
});

describe('reset players', () => {
  it('takes everybody out and leaves the economy, whatever they held of each other and of it', async () => {
    const w = copyOf(PAIR), old = E.humansOf(w), ids = old.map(E.keyOf), founders = old.map((c) => c.founder!.id), ai = (s: GameState) => E.companiesOf(s).filter((c) => c.ai).map((c) => [c.id, c.ledger, c.facilities.length]);
    const was = structuredClone({ ai: ai(w), price: w.market.price, people: w.cities!.map((c) => c.people), tick: w.tick, contributed: w.capital!.pool.contributed });
    const gone = removePlayers(w);
    E.assertSound(w); E.assertIds(w);
    expect([gone.companies, gone.founders]).toEqual([ids, founders]);
    expect({ ai: ai(w), price: w.market.price, people: w.cities!.map((c) => c.people), tick: w.tick, contributed: w.capital!.pool.contributed }).toEqual(was);
    const [seat, ...others] = E.humansOf(w);
    expect(others).toEqual([]);
    expect(ids).not.toContain(seat.id);
    expect([seat.facilities, seat.personal.cash + seat.ledger.cash, seat.account]).toEqual([[], K.startingPersonalCash, { wipes: 0 }]);
    // No share, bond, lane, terminal or loan of anybody who left.
    expect(w.capital!.bonds.filter((b) => ids.includes(b.issuer) || b.held.personal || b.held.companies)).toEqual([]);
    expect(w.capital!.listings.filter((x) => ids.includes(x.key) || x.held.personal || x.held.founder && x.key !== seat.id)).toEqual([]);
    expect([...w.haul!.lanes, ...w.haul!.terminals ?? []].filter((x) => ids.includes(x.owner))).toEqual([]);
    expect(ids.map((id) => w.gone![id])).toEqual(['Ann', 'Ben']);
    // Nobody paid for what the founders held, so the investors have at least what they had.
    expect(gone.poolCash).toBeGreaterThanOrEqual(0);
    for (let i = 0; i < 12; i++) { E.advanceTick(w); E.assertSound(w); }
  });

  it('pays back or writes off what the government lent, and holds after every step of a busy world', () => {
    const w = copyOf(PAIR);
    for (const c of E.humansOf(w)) { c.personal.cash = 0; expect(E.freezeCompany(w, c.id)).toBeNull(); } // a founder with money would pay the debts
    E.advanceTick(w);
    // One of them has lost what it was lent, so that not all comes back.
    const poor = byName(w, 'Ben'), all = 900_000_000_00;
    lendToAbsent(poor, 'tax', all, w.tick); E.post(poor.ledger, { cash: -all, sga: all }, poor.cf, 'operating'); E.assertSound(w);
    const lent = -E.humansOf(w).reduce((a, c) => a + c.ledger.absenceLoan, 0), gone = removePlayers(w);
    expect(lent).toBeGreaterThan(0);
    expect(gone.absenceRepaid + gone.absenceLost).toBe(lent);
    expect([gone.absenceRepaid > 0, gone.absenceLost > 0]).toEqual([true, true]);
    E.assertSound(w);
    const steps = busy((tick) => tick % 9 === 0);
    expect(steps.length).toBeGreaterThan(50);
    // Among them are worlds with a player's public company, and with a player's open shop.
    expect(steps.some((c) => E.humansOf(c).some(E.isPublic))).toBe(true);
    expect(steps.some((c) => E.humansOf(c).some((x) => x.facilities.some((f) => f.recipe === 'C4' && f.buildTicksLeft === 0)))).toBe(true);
    for (const c of steps) { removePlayers(c); E.assertSound(c); E.advanceTick(c); E.assertSound(c); }
  });

  it('winds up a frozen company like the others, pays the government for what it holds of players, and leaves it what it holds of computer-run companies', () => {
    const w = copyOf(PAIR), ann = byName(w, 'Ann'), ben = { id: byName(w, 'Ben').id }, held = (k: 'n' | 'face', of: Record<string, { n?: number; face?: number }>, key: string): number => of[key]?.[k] ?? 0;
    ann.personal.cash = 0; spend(ann);
    expect(E.freezeCompany(w, ann.id)).toBeNull();
    for (let i = 0; i < 2; i++) E.advanceTick(w);
    const a = w.gov!.absence!, his = w.capital!.bonds.find((b) => b.issuer === ben.id)!.id, hold = playersHold(w);
    expect([hold.frozen, held('n', a.shares, ben.id) > 0, held('face', a.bonds, String(his)) > 0]).toEqual([1, true, true]);
    expect([hold.sharesHeld.government > 0, hold.bondsHeld.government, hold.govOfComputers.shares > 0]).toEqual([true, a.bonds[his].face, true]);
    const was = structuredClone(a), owed = -ann.ledger.absenceLoan, gone = removePlayers(w), now = w.gov!.absence!;
    E.assertSound(w);
    expect([now.shares[ben.id], now.bonds[his]]).toEqual([undefined, undefined]);
    const left = { ...was.shares }; delete left[ben.id];
    expect(now.shares).toEqual(left);
    expect(Object.keys(left).length).toBeGreaterThan(0);
    expect(gone.govPaid).toBe(now.sold - was.sold);
    expect(gone.govPaid).toBeGreaterThan(0);
    expect(owed).toBeGreaterThan(0);
    expect(gone.absenceRepaid + gone.absenceLost).toBe(owed);
    expect(Object.values(now.lent).reduce((x, y) => x + y, 0) + now.interest - now.repaid - now.writtenOff).toBe(0);
    expect(E.humansOf(w).some((c) => c.frozen || c.absence || c.absenceLoan)).toBe(false);
    const [key] = Object.keys(left);
    for (let i = 0; i < 4; i++) { E.advanceTick(w); E.assertSound(w); }
    expect(w.gov!.absence!.shares[key]?.n ?? 0).toBeLessThan(left[key].n);
  });

  it('shows what becomes of a frozen world, cancels a rejoin that waits, and is undone to the same world and government record', async () => {
    const w = copyOf(PAIR);
    byName(w, 'Ann').personal.cash = 0; spend(byName(w, 'Ann'));
    expect(E.freezeCompany(w, byName(w, 'Ann').id)).toBeNull();
    E.advanceTick(w);
    const [ann] = await start(w), [{ founder }] = await db.query<{ founder: string }>('select founder_id as founder from game.accounts where id = $1', [ann.id]);
    expect(await rejoin(db, { worldId: 1, companyId: ann.companyId, founderId: founder, accountId: ann.id }, now())).toMatchObject({ rejoining: true });
    const was = await hash(), record = structuredClone((await world()).gov!.absence), hold = playersHold(w), { text } = await op({ do: 'reset players' }), usd = (n: number): string => `$${Math.round(n / 100).toLocaleString('en-US')}`;
    expect(text).toMatch(/\(1 frozen, 2 listed\)/);
    expect(text).toMatch(/1 of them from players of frozen companies who asked to rejoin/);
    expect(text).toContain(`the government ${usd(hold.sharesHeld.government)}`);
    expect(text).toContain(`the government ${usd(hold.bondsHeld.government)}`);
    expect(text).toContain(`Of computer-run companies it holds shares worth ${usd(hold.govOfComputers.shares)}`);
    expect(text).toContain(`Of ${usd(hold.absenceLoans)} lent while players were away`);
    const did = await sure({ do: 'reset players' });
    expect(await db.query(`select status from game.orders where type = 'wakeCompany'`)).toEqual([{ status: 'cancelled' }]);
    await week();
    await sure({ do: 'copy restore', name: did.copy!, players: 'keep' });
    expect(await hash()).toBe(was);
    const back = await world();
    expect(back.gov!.absence).toEqual(record);
    expect(byName(back, 'Ann')).toMatchObject({ frozen: true, absence: { since: PAIR.tick } });
    expect(await db.query(`select status from game.orders where type = 'wakeCompany'`)).toEqual([{ status: 'queued' }]);
    await week();
    expect(byName(await world(), 'Ann').frozen).toBeFalsy();
    await sure({ do: 'reset world' });
    expect((await world()).gov?.absence).toBeUndefined();
    await week();
    E.assertSound(await world());
  });

  it('gives the same world each time', async () => {
    const [a, b] = [copyOf(PAIR), copyOf(PAIR)];
    removePlayers(a); removePlayers(b);
    expect(worldHash(a)).toBe(worldHash(b));
    await start();
    expect((await sure({ do: 'reset players' })).hash).toBe(worldHash(a));
    await sure({ do: 'copy restore', name: (await db.query<{ name: string }>('select name from game.world_copies'))[0].name, players: 'keep' });
    expect((await sure({ do: 'reset players' })).hash).toBe(worldHash(a));
  });

  it('sends accounts to the join page as new, keeps the promise to who waits, and cancels orders', async () => {
    const [ann] = await start(), waiter = await signUp();
    await order(ann, 'renameCompany', { name: 'Ann & Co' });
    await db.query(`update game.accounts set world_id = 1, join_name = 'Cleo', join_asked_at = $2 where id = $1`, [waiter, now()]);
    await sure({ do: 'reset players' });
    const app = createApp({ db, worldId: 1, allowedOrigin: 'https://play.example.com', now, ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1) });
    const r = await app.request('/me', { headers: { [DEV_HEADER]: ann.id } });
    expect([r.status, (await r.json() as any).error.code]).toEqual([409, 'no_company']);
    expect((await accounts()).find((a) => a.id === ann.id)).toMatchObject({ world_id: null, founder_id: null, wipe_count: 0, last_wipe_tick: null, joined_at: null, welcome_until: null, last_seen_tick: null });
    expect(await db.query('select status from game.orders')).toEqual([{ status: 'cancelled' }]);

    // The old name is free, the ids are new, and the first days and the starting money are those of anybody who joins.
    const joined = await joinAccount(db, 1, ann.id, 'Ann', now);
    if (!joined.ok || joined.waiting) throw new Error(JSON.stringify(joined));
    const c = E.companyById(await world(), joined.companyId)!;
    expect(E.companiesOf(PAIR).map(E.keyOf)).not.toContain(c.id);
    expect([c.personal.cash + c.ledger.cash, c.founder!.welcomeUntil]).toEqual([K.startingPersonalCash, PAIR.tick + K.welcomeTicks]);
    expect(E.wipePreview(c).refusal).toBeNull();
    await week();
    expect(E.humansOf(await world()).map(E.nameOf).sort()).toEqual(['Ann', 'Cleo', STARTER_NAME]);
  });
});

describe('copies', () => {
  it.each([8, 9])('bring a save of shape %i up to date when they are put back, and players can be reset in it', async (shape) => {
    const old = JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/saves/v${shape}-late.json.gz`, import.meta.url))).toString()) as GameState, rows = toRows(old);
    expect(rows.world.schema).toBe(shape);
    await createWorld(db, 1, E.newGame(1));
    await openFirstTick(db, 1, OPEN);
    // The rows as the older version wrote them.
    await db.query('delete from game.founders'); await db.query('delete from game.companies');
    await db.query('update game.worlds set tick = $1, schema_no = $4, state = $2::json, hash = $3', [rows.world.tick, rows.world.text, rows.world.hash, shape]);
    for (const c of rows.companies) await db.query('insert into game.companies (world_id, id, founder_id, kind, name, state, hash) values (1, $1, $2, $3, $4, $5::json, $6)', [c.id, c.founderId, c.kind, c.name, c.text, c.hash]);
    for (const f of rows.founders) await db.query('insert into game.founders (world_id, id, company_id, state, hash) values (1, $1, $2, $3::json, $4)', [f.id, f.companyId, f.text, f.hash]);
    await op({ do: 'copy save', name: 'old' });
    expect((await op({ do: 'copy list' })).text).toMatch(new RegExp(`^old: .*save number ${shape},`));
    await sure({ do: 'reset world', seed: 3 });
    await sure({ do: 'copy restore', name: 'old', players: 'detach' });
    expect((await db.query('select schema_no, tick from game.worlds'))[0]).toEqual({ schema_no: E.SAVE_SCHEMA, tick: old.tick });
    expect(await hash()).toBe(worldHash(E.upgradeSave(old)));
    await week();
    expect(E.humansOf(await world()).some((c) => c.frozen)).toBe(true);
    await sure({ do: 'reset players' });
    expect(E.humansOf(await world()).length).toBe(1);
    await week();
    E.assertSound(await world());
  });

  it('ask what becomes of the players, and give companies back only to accounts that had them', async () => {
    const [ann, ben] = await start();
    await op({ do: 'copy save', name: 'two' });
    await db.query('update game.accounts set founder_id = null, world_id = null where id = $1', [ben.id]);
    await db.query('delete from game.accounts where id = $1', [ben.id]);
    const late = await signUp(), joined = await joinAccount(db, 1, late, 'Late', now);
    expect(joined.ok).toBe(true);
    const asked = await op({ do: 'copy restore', name: 'two' });
    expect(asked.text).toMatch(/Choose one:\n--keep-players: 1 account get back.*; 1 who play now.*; 1 company of people in the copy have no account/);
    await expect(sure({ do: 'copy restore', name: 'two' })).rejects.toThrow(/--keep-players or --detach-players/);
    await sure({ do: 'copy restore', name: 'two', players: 'keep' });
    expect((await accounts()).map((a) => [a.id, a.founder_id]).sort()).toEqual([[ann.id, byName(PAIR, 'Ann').founder!.id], [late, null]].sort());
    await sure({ do: 'copy restore', name: 'two', players: 'detach' });
    expect((await accounts()).every((a) => a.founder_id === null && a.world_id === null)).toBe(true);
    expect(E.humansOf(await world()).map(E.nameOf)).toEqual(['Ann', 'Ben']);
  });

  it('have names of their own, hold no address of anybody, and go only when confirmed', async () => {
    await start();
    await op({ do: 'copy save', name: 'mature' });
    await expect(op({ do: 'copy save', name: 'mature' })).rejects.toThrow(/already/);
    await expect(op({ do: 'copy save', name: 'auto-x' })).rejects.toThrow(/auto-/);
    await expect(op({ do: 'copy save', name: 'No Spaces' })).rejects.toThrow(/small letters/);
    const [{ data }] = await db.query<{ data: Uint8Array }>('select data from game.world_copies'), text = gunzipSync(data).toString();
    expect(text).not.toContain('example.com');
    expect((await op({ do: 'copy delete', name: 'mature' })).done).toBe(false);
    expect((await op({ do: 'copy list' })).text).toMatch(/^mature: .*\n1 copy/);
    await sure({ do: 'copy delete', name: 'mature' });
    expect((await op({ do: 'copy list' })).text).toBe('No copies');
    await expect(op({ do: 'copy restore', name: 'mature' })).rejects.toThrow(/no copy/);
  });

  it('that were damaged are not put back', async () => {
    await start();
    await op({ do: 'copy save', name: 'bad' });
    await db.query(`update game.world_copies set sha256 = 'x'`);
    const was = await hash();
    await expect(sure({ do: 'copy restore', name: 'bad', players: 'keep' })).rejects.toThrow(/damaged/);
    expect(await hash()).toBe(was);
  });
});

/** Runs something with other settings, and puts them back. */
async function withSettings<T>(change: () => void, run: () => T | Promise<T>): Promise<T> {
  const k = structuredClone(K), base = structuredClone(LAND.districts);
  change(); touchTuning();
  try { return await run(); } finally { Object.assign(K, k); Object.assign(LAND.districts, base); touchTuning(); }
}
const morePeople = (): void => { K.cities.realmPopulation *= 1.2; };
const people = (w: GameState): number => w.cities!.flatMap((c) => c.people).reduce((a, b) => a + b, 0);
/** Without what the tick job notes of each account. */
const bare = (w: GameState): string => { const c = copyOf(w); for (const h of E.humansOf(c)) delete h.account; return worldHash(c); };
/** Ann away and frozen without money, so that the government holds what was hers. */
function annAway(): GameState {
  const w = copyOf(PAIR);
  byName(w, 'Ann').personal.cash = 0;
  expect(E.freezeCompany(w, byName(w, 'Ann').id)).toBeNull();
  E.advanceTick(w);
  return w;
}

describe('rebalance', () => {
  it('has nothing to do in a world whose settings have not changed, and knows its seed', async () => {
    const w = copyOf(PAIR), seed = seedOf(w, []);
    expect(seed).not.toBeNull();
    expect(seedOf(w, [seed! + 1])).toBe(seed);
    for (let i = 0; i < 4; i++) { expect(planRebalance(w, seed)).toEqual({}); E.advanceTick(w); }
    await start();
    expect((await op({ do: 'rebalance' })).text).toContain('Nothing to do');
    const all = await everything();
    await expect(sure({ do: 'rebalance' })).rejects.toThrow(/nothing to rebalance/);
    await expect(op({ do: 'rebalance', seed: seed! + 1 })).rejects.toThrow(/not made from the seed that was given/);
    await expect(op({ do: 'rebalance', over: 0 })).rejects.toThrow(/--over/);
    await expect(sure({ do: 'rebalance stop' })).rejects.toThrow(/No rebalance/);
    expect(await everything()).toEqual(all);
  });

  it('takes its steps with the weeks, one each, keeps books and frozen companies, and arrives', () => withSettings(() => { morePeople(); LAND.districts.commercial.ref *= 1.5; }, async () => {
    const w = annAway();
    await start(w);
    const all = await everything(), was = await hash(), dry = await op({ do: 'rebalance', over: 3, weeks: 4 });
    expect(dry.text).toMatch(/People: general \+20\.0%, skilled \+20\.0%, degreed \+20\.0%/);
    expect(dry.text).toMatch(/2 players: /);
    await expect(op({ do: 'rebalance' }, { confirm: 'x' })).rejects.toThrow(/called "world-1"/);
    expect(await everything()).toEqual(all);
    const did = await sure({ do: 'rebalance', over: 3 });
    for (const line of dry.text.split('\n\n')[0].split('\n').slice(1)) expect(did.text).toContain(line);
    expect(await hash()).toBe(was); // it starts with the next week
    await expect(sure({ do: 'rebalance' })).rejects.toThrow(/under way: 0 of 3/);
    // By hand, and by the tick job.
    const { plan } = (await rebalanceOf(db, 1))!, hand = copyOf(w), sizes = [people(w)], price = w.cities![0].districts!.commercial!.base;
    for (let k = 1; k <= 3; k++) {
      expect((await rebalanceOf(db, 1))?.done).toBe(k - 1);
      rebalanceStep(hand, plan, k, 3); E.assertSound(hand); E.advanceTick(hand);
      await week();
      const now = await world();
      expect(bare(now)).toBe(bare(hand));
      E.assertSound(now);
      sizes.push(people(now));
    }
    expect(await rebalanceOf(db, 1)).toBeNull();
    for (let k = 1; k <= 3; k++) expect(sizes[k] / sizes[k - 1]).toBeGreaterThan(1.03);
    expect(hand.cities![0].districts!.commercial!.base).toBe(Math.round(price * 1.5));
    expect(byName(hand, 'Ann').frozen).toBe(true);
    const left = planRebalance(hand, seedOf(hand, []));
    expect([left.people, left.cities]).toEqual([undefined, undefined]);
    expect((await op({ do: 'log' })).text).toMatch(/rebalance \(tick job\), week \d+\n  Week \d+ was resolved with step 3 of 3, the last/);
    await week();
    await sure({ do: 'copy restore', name: did.copy!, players: 'keep' });
    expect(await hash()).toBe(was);
  }), 60_000);

  it('opens and closes sites and asks other prices when a recipe changes, and the investors pay for it', () => {
    const w = copyOf(PAIR), sites = (id: string): number => E.companiesOf(w).filter((c) => c.ai).flatMap((c) => c.facilities).filter((f) => f.recipe === id).reduce((a, f) => a + (f.count ?? 1), 0);
    const [more, fewer] = (Object.keys(E.realmSiteNeeds(w)) as ProductId[]).filter((id) => sites(id) >= 10), from = [sites(more), sites(fewer)], put = w.capital!.pool.contributed;
    const plan = { sites: { [more]: { from: from[0], to: from[0] + 7 }, [fewer]: { from: from[1], to: from[1] - 5 } }, asks: [more] };
    for (let k = 1; k <= 3; k++) { rebalanceStep(w, plan, k, 3); E.assertSound(w); }
    expect([sites(more), sites(fewer)]).toEqual([from[0] + 7, from[1] - 5]);
    expect(w.capital!.pool.contributed).toBeGreaterThan(put);
    for (let i = 0; i < 4; i++) { E.advanceTick(w); E.assertSound(w); }
  });

  it('goes into a copy and comes back with it, can be ended, and ends with a new world', () => withSettings(morePeople, async () => {
    await start();
    await sure({ do: 'rebalance', over: 5 });
    await week();
    await op({ do: 'copy save', name: 'half' });
    const half = await rebalanceOf(db, 1);
    expect(half).toMatchObject({ done: 1, weeks: 5 });
    await sure({ do: 'reset players' });
    expect(await rebalanceOf(db, 1)).toEqual(half);
    await sure({ do: 'rebalance stop' });
    expect(await rebalanceOf(db, 1)).toBeNull();
    await sure({ do: 'copy restore', name: 'half', players: 'keep' });
    expect(await rebalanceOf(db, 1)).toEqual(half);
    const { text } = await sure({ do: 'reset economy' });
    expect(text).toContain('ends after 1 of 5 steps');
    expect(await rebalanceOf(db, 1)).toBeNull();
    await sure({ do: 'copy restore', name: 'half', players: 'detach' });
    await sure({ do: 'reset world' });
    expect(await rebalanceOf(db, 1)).toBeNull();
  }), 60_000);

  it('never costs a week: a step that fails ends it, and a week that is held for another reason keeps it', async () => {
    await start();
    const bad = { jobs: [[1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1], [1, 1, 1]] }, set = (plan: object) => db.query(`insert into game.rebalances (world_id, plan, weeks) values (1, $1::json, 2)`, [JSON.stringify(plan)]);
    await set(bad);
    const alone = copyOf(PAIR);
    E.advanceTick(alone);
    await week();
    expect(bare(await world())).toBe(bare(alone));
    expect(await rebalanceOf(db, 1)).toBeNull();
    expect((await op({ do: 'log' })).text).toMatch(/could not be resolved with step 1 of 2, so the rebalance ended there/);

    await set({ people: [1.1, 1.1, 1.1] });
    const [{ state }] = await db.query<{ state: string }>(`select state::text as state from game.companies where kind = 'computer' order by id limit 1`), spoilt = JSON.parse(state) as { ledger: { cash: number } };
    spoilt.ledger.cash += 1;
    const text = JSON.stringify(spoilt), [{ id }] = await db.query<{ id: string }>(`select id from game.companies where kind = 'computer' order by id limit 1`);
    const { createHash } = await import('node:crypto');
    const write = (t: string) => db.query('update game.companies set state = $2::json, hash = $3 where id = $1', [id, t, createHash('sha256').update(t).digest('hex')]);
    await write(text);
    const r = await runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: null }).catch((e) => e);
    expect(r.status).toBe('held');
    expect((await rebalanceOf(db, 1))!.done).toBe(0);
    // The week is held, and the operator may still set things right.
    await write(state);
    await sure({ do: 'reset economy' });
    await week();
    E.assertSound(await world());
  }, 60_000);
});

describe('reset economy', () => {
  it('starts computer-run companies again around the players, and pays for what was held of the old ones', async () => {
    const w = annAway(), seed = seedOf(w, []), old = E.companiesOf(w).filter((c) => c.ai).map(E.keyOf), hold = playersHold(w), gov = structuredClone(w.gov!.absence!);
    const own = (s: GameState) => E.humansOf(s).map((c) => ({ id: c.id, frozen: !!c.frozen, facilities: c.facilities.map(({ wageRate: _, ...f }) => f), plots: c.plots, skills: c.founder, debts: [c.ledger.revolver, c.ledger.absenceLoan, c.ledger.taxLoan, c.ledger.taxesPayable], stock: c.ledger.inventory }));
    const was = structuredClone(own(w)), cash = E.humansOf(w).map((c) => c.personal.cash + c.ledger.cash).reduce((a, b) => a + b, 0), again = copyOf(w);
    expect(hold.sharesOfComputers + hold.bondsOfComputers + hold.companyBondsOfComputers).toBeGreaterThan(0);
    expect(hold.govOfComputers.shares).toBeGreaterThan(0);
    const out = restartEconomy(w, seed);
    E.assertSound(w); E.assertIds(w); E.assertCapitalConserved(w);
    expect(own(w)).toEqual(was);
    expect([out.gone, out.come]).toEqual([old.length, E.companiesOf(w).filter((c) => c.ai).length]);
    expect(out.come).toBeGreaterThan(5);
    // Nothing of the old companies is left but their names.
    expect(JSON.stringify([w.capital!.bonds.map((b) => b.issuer), w.capital!.listings.map((x) => x.key), w.haul!.lanes.map((l) => l.owner), E.humansOf(w).map((c) => Object.keys(c.personal.portfolio?.shares ?? {}))]).match(/c\d+/g)?.filter((id) => old.includes(id)) ?? []).toEqual([]);
    for (const id of old) expect(w.gone![id]).toBeTruthy();
    // To the cent: what founders and companies were paid is what they have more, and the same for the government.
    expect(E.humansOf(w).map((c) => c.personal.cash + c.ledger.cash).reduce((a, b) => a + b, 0) - cash).toBe(out.paid.founders + out.paid.companies);
    const g = w.gov!.absence!;
    expect(g.sold + g.income - gov.sold - gov.income).toBe(out.paid.government);
    expect(out.paid.government).toBeGreaterThan(0);
    expect(Object.keys(g.shares).filter((k) => old.includes(k))).toEqual([]);
    expect(byName(w, 'Ann').frozen).toBe(true);
    expect(planRebalance(w, seed)).toEqual({});
    restartEconomy(again, seed);
    expect(worldHash(again)).toBe(worldHash(w));
    for (let i = 0; i < 24; i++) { E.advanceTick(w); E.assertSound(w); }
  });

  it('holds wherever a busy world is, and without a seed', () => {
    const steps = busy((tick) => tick % 20 === 5);
    expect(steps.length).toBeGreaterThan(6);
    for (const c of steps) { restartEconomy(c, null); E.assertSound(c); E.assertIds(c); E.advanceTick(c); E.advanceTick(c); E.assertSound(c); }
  }, 120_000);

  it('shows who gains and loses, keeps accounts and orders, and the next week is resolved', async () => {
    const [ann] = await start(annAway()), before = await accounts();
    await order({ ...ann }, 'renameCompany', { name: 'Ann & Co' }).catch(() => undefined);
    const waiting = await db.query('select * from game.orders'), { text } = await op({ do: 'reset economy', weeks: 2 });
    expect(text).toMatch(/Who gains and who loses, 2 weeks on/);
    expect(text).toMatch(/\(1 frozen, which stay so\)/);
    expect(text).toMatch(/--confirm world-1$/);
    await sure({ do: 'reset economy' });
    expect(await accounts()).toEqual(before);
    expect(await db.query('select * from game.orders')).toEqual(waiting);
    await week();
    E.assertSound(await world());
  });
});

describe('compare', () => {
  it('tries a setting, a rebalance and an economy reset on a copy or the world, and writes nothing', async () => {
    await start();
    await op({ do: 'copy save', name: 'then' });
    await week();
    const all = await everything(), k = JSON.stringify(K), log = (await op({ do: 'log' })).text;
    const tax = await op({ do: 'compare', name: 'then', weeks: 2, set: ['K.otherEmployersShare=0.3'] });
    expect(tax.done).toBe(false);
    expect(tax.text).toMatch(new RegExp(`^Compared from copy "then", week ${PAIR.tick},`));
    expect(tax.text).toMatch(/Ann \(c\d+, founder f\d+\): net worth .*company cash .*personal cash .*profit .*rating /);
    const big = await op({ do: 'compare', weeks: 3, with: 'rebalance', over: 2, set: [`K.cities.realmPopulation=${K.cities.realmPopulation * 2}`] });
    expect(big.text).toMatch(/^Compared from world "world-1", week \d+/);
    expect(Number(/People: .*\(\+([\d.]+)%\)/.exec(big.text)![1])).toBeGreaterThan(80);
    expect((await op({ do: 'compare', name: 'then', weeks: 1, with: 'reset economy' })).text).toContain('With reset economy.');
    expect((await op({ do: 'compare', name: 'then', weeks: 2, set: ['K.otherEmployersShare=0.3'] })).text).toBe(tax.text);
    await expect(op({ do: 'compare' })).rejects.toThrow(/Say what to compare/);
    await expect(op({ do: 'compare', name: 'none', with: 'rebalance' })).rejects.toThrow(/no copy/);
    await expect(op({ do: 'compare', set: ['K.nothing=1'] })).rejects.toThrow(/no number K.nothing/);
    for (const bad of ['process.exit=1', 'K.__proto__.x=1', 'K.cities.realmPopulation=much', 'K.cities=1']) expect(typeof settingOf(bad)).toBe('string');
    expect(await everything()).toEqual(all);
    expect(JSON.stringify(K)).toBe(k);
    expect((await op({ do: 'log' })).text).toBe(log);
  }, 60_000);
});

describe('reset world', () => {
  it('is a new world of its seed, keeps sign-ins and the timetable, and can be joined', async () => {
    const [ann] = await start(), version = async () => (await db.query<{ version: number }>('select version from game.worlds'))[0].version, was = await version();
    await sure({ do: 'reset world', seed: 9 });
    expect((await op({ do: 'log' })).text).not.toMatch(/seed 9/);
    expect(await hash()).toBe(worldHash(openingWorld(9)));
    expect(await version()).toBeGreaterThan(was); // or a server would go on showing the old world
    expect(await db.query(`select number, status, resolves_at as at from game.ticks`)).toEqual([{ number: 1, status: 'open', at: OPEN.resolvesAt }]);
    expect((await joinAccount(db, 1, ann.id, 'My Company', now)).ok).toBe(true);
    await week();
    expect((await world()).tick).toBe(1);
  });
  it('can be played forward before anybody joins', async () => {
    const [ann] = await start();
    await expect(sure({ do: 'reset world', grow: 201 })).rejects.toThrow('--grow takes a whole number of weeks from 0 to 200');
    expect((await op({ do: 'reset world', seed: 9, grow: 5 })).text).toMatch(/from today's settings and the seed that was given, played 5 weeks forward without players: week 5, .*becomes week 6\./s);
    await sure({ do: 'reset world', seed: 9, grow: 5 });
    expect(await hash()).toBe(worldHash(grownWorld(9, 5)));
    expect(await db.query(`select number, status, resolves_at as at from game.ticks`)).toEqual([{ number: 6, status: 'open', at: OPEN.resolvesAt }]);
    expect((await joinAccount(db, 1, ann.id, 'My Company', now)).ok).toBe(true);
    await week();
    expect((await world()).tick).toBe(6);
  });
});

describe('nobody else', () => {
  /** All files that loading one of them loads. */
  function loads(from: string, seen = new Set<string>()): Set<string> {
    if (seen.has(from)) return seen;
    seen.add(from);
    for (const [, path] of readFileSync(from, 'utf8').matchAll(/(?:from|import\(|import)\s*'(\.[^']+)'/g)) { const to = resolve(dirname(from), path); if (/\.tsx?$/.test(to)) loads(to, seen); }
    return seen;
  }
  it('reaches these commands: not the server, not the tick job, not a page', () => {
    for (const entry of ['src/server/http/main.ts', 'src/server/http/app.ts', 'src/server/tick/main.ts', 'src/app/main.tsx', 'src/live/main.tsx']) {
      const files = [...loads(ROOT + entry)];
      expect(files.length, entry).toBeGreaterThan(5);
      expect(files.filter((f) => f.includes('/server/operator/')), entry).toEqual([]);
    }
    const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(d, e.name)) : [join(d, e.name)]));
    for (const f of walk(ROOT + 'src').filter((x) => /\.tsx?$/.test(x) && !x.includes('/server/operator/'))) expect(readFileSync(f, 'utf8'), f).not.toMatch(/operator\/(commands|copies|economy|players|trial|main)/);
  });
  it('has a route or an order for them', async () => {
    const app = createApp({ db, worldId: 1, allowedOrigin: 'https://play.example.com', now, ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1) });
    expect(app.routes.map((r) => r.path).filter((p) => /operator|copy|copies|reset|restore/i.test(p))).toEqual([]);
  });
  it('the command line explains itself and needs a database', () => {
    const run = (...args: string[]): string => { try { return execFileSync('node', [ROOT + 'src/server/operator/main.ts', ...args], { encoding: 'utf8', stdio: 'pipe', env: { ...process.env, DATABASE_URL: '' } }); } catch (e) { return (e as { stderr: string }).stderr; } };
    expect(run()).toMatch(/^Usage: npm run operator/);
    expect(run('reset', 'players', '--seed', '3')).toMatch(/Only reset world/);
    expect(run('reset', 'players', '--grow', '3')).toMatch(/Only reset world takes --grow/);
    expect(run('reset', 'players', '--weeks', '3')).toMatch(/--weeks/);
    expect(run('compare', '--with', 'luck')).toMatch(/--with takes/);
    expect(run('rebalance', 'stop', '--over', '2')).toMatch(/Only rebalance/);
    expect(run('compare', 'a', 'b')).toMatch(/^Usage/);
    expect(run('copy', 'restore', 'x', '--keep-players', '--detach-players')).toMatch(/Choose one/);
  });
});

/** Two connections at once. Against a real server: TEST_DATABASE_URL=... npx vitest run tests/operator.test.ts. The world is removed again. */
describe.skipIf(!process.env.TEST_DATABASE_URL)('on a real Postgres', () => {
  it('refuses at once while the tick job has the world, and undoes to the same world', async () => {
    const pg = openPg(process.env.TEST_DATABASE_URL!), id = randomInt(1_000_000, 2_000_000_000), o = { worldId: id, confirm: `world-${id}` };
    try {
      await migrate(pg);
      await createWorld(pg, id, copyOf(PAIR));
      await openFirstTick(pg, id, { cutoffAt: new Date(Date.now() + 60_000), resolvesAt: new Date(Date.now() + 90_000) });
      await accountsForFounders(pg, id);
      const was = worldHash((await loadWorld(pg, id)).state);
      await pg.tx(async (q) => { await lockWorld(q, id); await expect(runCommand(pg, { do: 'reset players' }, o)).rejects.toThrow(/being resolved/); });
      const did = await runCommand(pg, { do: 'reset players' }, o);
      await runCommand(pg, { do: 'copy restore', name: did.copy!, players: 'keep' }, o);
      expect(worldHash((await loadWorld(pg, id)).state)).toBe(was);
    } finally {
      await pg.query('update game.accounts set world_id = null, founder_id = null where world_id = $1', [id]);
      await pg.query('delete from game.worlds where id = $1', [id]);
      await pg.query('delete from game.world_copies where world_id = $1', [id]); await pg.query('delete from game.operator_log where world_id = $1', [id]);
      await pg.close();
    }
  });
});
