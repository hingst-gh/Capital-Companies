/** The world as rows in a database: what is written, what is skipped, and that a world played through the database is the same world. */
import { randomInt } from 'node:crypto';
import { copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { openPg, pgliteDb } from '../src/db/client.ts';
import { accountsForFounders } from '../src/db/accounts.ts';
import type { Db } from '../src/db/client.ts';
import { migrate, migrationRefusal, shippedMigrations } from '../src/db/migrate.ts';
import { createWorld, fromRows, loadWorld, saveWorld, toRows } from '../src/db/worldRows.ts';
import { normalMachines } from '../src/engine/company.ts';
import * as E from '../src/engine/index.ts';
import { applyOrder } from '../src/server/orders/registry.ts';
import type { GameState } from '../src/engine/index.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
/** The same with every object's fields in name order, for worlds that hold equal values but gained their fields in a different order. */
const canonical = (s: GameState): string => JSON.stringify(E.packState(s), (_k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) : v));
const saved = (file: string): GameState => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/saves/${file}`, import.meta.url))).toString()) as GameState;
/** One week as a bot manager plays it. */
function playWeek(s: GameState, manage: (s: GameState) => void): void {
  manage(s);
  for (const f of s.facilities) if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
  E.advanceTick(s);
}
function played(seed: number, weeks: number): GameState {
  const s = E.newGame(seed), manage = E.strategies.manager(true);
  for (let t = 0; t < weeks; t++) playWeek(s, manage);
  return s;
}

let lite: PGlite, db: Db;
beforeAll(async () => { lite = await PGlite.create(); db = pgliteDb(lite); });
afterAll(async () => { await lite.close(); });
beforeEach(async () => { await lite.exec('drop schema if exists game cascade; drop schema if exists auth cascade; drop table if exists schema_migrations'); await migrate(db); });

describe('migrations', () => {
  const tables = async (): Promise<string[]> => (await db.query<{ table_name: string }>("select table_name from information_schema.tables where table_schema = 'game' order by 1")).map((r) => r.table_name);

  it('run once, and a second run does nothing', async () => {
    expect(await tables()).toEqual(['accounts', 'companies', 'deals', 'founders', 'operator_log', 'orders', 'rebalances', 'snapshots', 'ticks', 'week_records', 'world_copies', 'worlds']);
    await createWorld(db, 1, E.newGame(1));
    expect(await migrate(db)).toEqual([]);
    expect((await loadWorld(db, 1)).state.tick).toBe(0);
    expect(await db.query('select name from schema_migrations')).toHaveLength(readdirSync(new URL('../src/db/migrations/', import.meta.url)).length);
  });

  it('keep state as text the database does not rearrange', async () => {
    const cols = await db.query<{ data_type: string }>("select data_type from information_schema.columns where table_schema = 'game' and column_name = 'state'");
    expect(cols).toHaveLength(3);
    for (const c of cols) expect(c.data_type).toBe('json');
  });

  it('remembers what ran for a user with a schema of its own name, such as "game"', async () => {
    await lite.exec('create schema postgres; set search_path to "$user", public'); // as a server has it: the user here is called postgres
    try { expect(await migrate(db)).toEqual([]); } finally { await lite.exec('drop schema postgres cascade; set search_path to public'); }
  });

  it('tell whether the database and this version go together', async () => {
    const all = shippedMigrations();
    expect(await migrationRefusal(db)).toBeNull();
    await db.query(`insert into public.schema_migrations (name, sha256) values ('999_later.sql', 'x')`);
    expect(await migrationRefusal(db)).toMatch(/newer than this version.*999_later\.sql/);
    expect(await migrationRefusal(db, { newer: 'ok' })).toBeNull();
    // Only up to 008, which the server once took for enough.
    await lite.exec('drop schema game cascade; drop schema auth cascade; drop table public.schema_migrations');
    for (const newer of ['ok', 'refuse'] as const) expect(await migrationRefusal(db, { newer })).toMatch(/not up to date: 001_world\.sql, .*Run: npm run db:migrate/);
    const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
    try {
      for (const f of all.slice(0, 8)) copyFileSync(new URL(`../src/db/migrations/${f}`, import.meta.url), join(dir, f));
      expect((await migrate(db, dir)).at(-1)).toBe('008_google_and_passkeys.sql');
    } finally { rmSync(dir, { recursive: true }); }
    expect(await migrationRefusal(db)).toBe(`The database is not up to date: ${all.slice(8).join(', ')} has not run. Run: npm run db:migrate`);
    expect(await migrate(db)).toEqual(all.slice(8));
    expect(await migrationRefusal(db)).toBeNull();
  });

  it('run in order, undo a broken file whole, and refuse one that was edited after it ran', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'migrations-'));
    try {
      writeFileSync(join(dir, '002_b.sql'), 'alter table m_test add column b int; insert into m_test values (1, 2);');
      writeFileSync(join(dir, '001_a.sql'), 'create table m_test (a int);');
      await lite.exec('truncate schema_migrations');
      expect(await migrate(db, dir)).toEqual(['001_a.sql', '002_b.sql']);
      writeFileSync(join(dir, '003_c.sql'), 'insert into m_test values (3, 4); insert into nowhere values (1);');
      await expect(migrate(db, dir)).rejects.toThrow(/003_c\.sql/);
      expect(await db.query('select * from m_test')).toHaveLength(1);
      rmSync(join(dir, '003_c.sql'));
      writeFileSync(join(dir, '001_a.sql'), 'create table m_test (a bigint);');
      await expect(migrate(db, dir)).rejects.toThrow(/001_a\.sql.*changed/);
    } finally {
      rmSync(dir, { recursive: true });
      await lite.exec('drop table if exists m_test');
    }
  });
});

describe('a world as rows', () => {
  it('comes back the same to the byte: new, played, alone and from an old save', () => {
    const worlds = [E.newGame(1), played(2, 30), E.newGame(3, { rivals: false }), E.upgradeSave(saved('v0-week-60.json.gz'))];
    for (const s of worlds) {
      const before = packed(s), rows = toRows(s), back = fromRows(rows);
      expect(packed(back)).toBe(before);
      expect(packed(s)).toBe(before);
      expect(toRows(back)).toEqual(rows);
      for (const c of E.companiesOf(back)) { expect(E.worldOf(c)).toBe(back); expect(c.market).toBe(back.market); expect(c.capital).toBe(back.capital); }
    }
  });

  it('keeps land searches, the public list and land for sale, each in the row of whom it belongs to', () => {
    const s = E.newGame(1, { personalCash: 90_000_000_00, injection: 80_000_000_00 }), other = s.rivals!.slice().sort((a, b) => b.ledger.cash - a.ledger.cash)[0];
    s.surveyLimit = 5;
    expect(E.surveyLand(s, 0, 'M1', 4)).toBeNull();
    E.advance(s, 20);
    const [a, b] = E.surveyFinds(s);
    expect(E.reviewSurvey(s, [{ id: a.id, tenure: 'buy' }, { id: b.id, tenure: 'buy' }])).toBeNull(); // the other two go on the public list
    expect(E.askForPlot(s, s.plots![0].id, 50_000_00)).toBeNull();
    expect(E.buyFromCompany(other, s, s.plots![0].id)).toBeNull();
    expect(E.askForPlot(s, s.plots![0].id, 60_000_00)).toBeNull();
    expect(E.surveyLand(s, 0, 'E1', 3)).toBeNull();
    expect(s.listed).toHaveLength(2);
    expect(s.surveys!.some((x) => x.fee! > 0)).toBe(true);
    expect(s.ledger.surveys).not.toBe(0);
    expect(s.plots![0]).toMatchObject({ ask: 60_000_00, find: { recipe: 'M1' } });
    expect(other.plots!.at(-1)).toMatchObject({ from: E.keyOf(s), paid: 50_000_00, find: { recipe: 'M1' } });
    const rows = toRows(s), back = fromRows(rows), text = (r: { text: string }): Record<string, unknown> => JSON.parse(r.text);
    expect(packed(back)).toBe(packed(s));
    const { shared } = text(rows.world) as { shared: Record<string, unknown> }, mine = text(rows.companies[0]), person = text(rows.founders[0]);
    for (const k of ['ground', 'listed', 'nextListedId', 'usualIdle', 'owners']) { expect(shared[k]).toBeDefined(); expect(mine).not.toHaveProperty(k); }
    for (const k of ['surveys', 'plots']) expect(mine[k]).toBeDefined();
    expect(person.surveyLimit).toBe(5);
    expect(mine).not.toHaveProperty('surveyLimit');
    E.advance(s, 10); E.advance(back, 10);
    expect(packed(back) === packed(s)).toBe(true);
  });

  it('keeps what was sourced and made between two weeks with the company, and the first days and the record of wipes with the founder', () => {
    const s = E.newGame(1);
    E.advance(s, 3);
    expect(E.build(s, 'M4', 0)).toBeNull();
    expect(E.finishNow(s, { kind: 'building', id: s.facilities[0].id })).toBeNull();
    expect(E.setMachineWant(s, s.facilities[0].id, 3)).toBeNull();
    expect(E.sourceNow(s)).toBeNull();
    s.account = { wipes: 1, lastWipeTick: 2 };
    expect(s.early).toBeDefined();
    expect(s.ahead!.length).toBeGreaterThan(0);
    const rows = toRows(s), back = fromRows(rows), text = (r: { text: string }): Record<string, unknown> => JSON.parse(r.text);
    expect(packed(back)).toBe(packed(s));
    const { shared } = text(rows.world) as { shared: Record<string, unknown> }, mine = text(rows.companies[0]), person = text(rows.founders[0]);
    for (const k of ['early', 'ahead']) { expect(mine[k]).toBeDefined(); expect(person).not.toHaveProperty(k); expect(shared).not.toHaveProperty(k); }
    expect(person.account).toEqual({ wipes: 1, lastWipeTick: 2 });
    expect((person.founder as { welcomeUntil: number }).welcomeUntil).toBe(s.founder!.welcomeUntil);
    expect(mine).not.toHaveProperty('account');
    E.advance(s, 3); E.advance(back, 3);
    expect(packed(back) === packed(s)).toBe(true);
  });

  it('keeps the limit on what automations may borrow, and what they borrowed, with the company', () => {
    const s = E.newGame(1);
    expect(E.setAutoCredit(s, 5000_00)).toBeNull();
    E.advance(s, 2);
    expect(s.creditWeek).toBeDefined();
    const rows = toRows(s), back = fromRows(rows), text = (r: { text: string }): Record<string, unknown> => JSON.parse(r.text);
    expect(packed(back)).toBe(packed(s));
    const { shared } = text(rows.world) as { shared: Record<string, unknown> }, mine = text(rows.companies[0]), person = text(rows.founders[0]);
    expect([mine.autoCredit, mine.creditWeek]).toEqual([5000_00, s.creditWeek]);
    for (const k of ['autoCredit', 'creditWeek']) { expect(person).not.toHaveProperty(k); expect(shared).not.toHaveProperty(k); }
    E.advance(s, 3); E.advance(back, 3);
    expect(packed(back) === packed(s)).toBe(true);
  });

  it('keeps shares in thousandths, bond offers, standing orders, bonds companies hold and past takeovers', () => {
    // A saved game with a takeover and a founder who holds shares and a bond, in which another player's company now sells the player's a bond.
    const s = E.upgradeSave(saved('v4-week-123.json.gz')), book = s.capital!, other = s.rivals!.slice().sort((a, b) => b.ledger.cash - a.ledger.cash)[0], key = E.keyOf(other);
    E.post(s.ledger, { cash: 90_000_000_00, revenue: -90_000_000_00 }, s.cf, 'operating');
    for (const c of [s, other]) { c.credit = E.newCreditFile(s.tick); c.credit.grade = 3; }
    other.kind = 'human';
    const order = { minCouponBp: 100, worstGrade: 5 as const, minFace: 0, maxFace: 10_000_000_00, maxTerm: 240, limit: 300_000_00, perIssuer: 300_000_00 };
    expect(E.setBondOrder(s, order)).toBeNull();
    expect(E.issueBond(other, { face: 1_000_000_00, termTicks: 240, couponBp: 700, mode: 'partial' })).toBeNull();
    book.pool.weekLeft = 0; // the investors have nothing left for it this week
    E.settleOffers(s, s.tick);
    const listing = book.listings.find((x) => x.key !== E.keyOf(s) && x.key !== key)!;
    listing.issued = { tick: s.tick, n: 1234 };
    E.assertCapitalConserved(s);
    const rows = toRows(s), back = fromRows(rows), text = (r: { text: string }): Record<string, unknown> => JSON.parse(r.text);
    expect(packed(back)).toBe(packed(s));
    expect(rows.world.schema).toBe(E.SAVE_SCHEMA);
    const { shared } = text(rows.world) as { shared: Record<string, unknown> }, mine = text(rows.companies[0]), person = text(rows.founders[0]);
    // The book is everybody's, the order and the bonds are the company's, and the founder's own securities are the founder's.
    expect(shared.capital).toEqual(JSON.parse(JSON.stringify(book)));
    expect(back.capital!.offers).toMatchObject([{ issuer: key, size: 1_000_000_00, face: 700_000_00 }]);
    expect(back.capital!.bonds.at(-1)!.held.companies).toEqual({ [E.keyOf(s)]: 300_000_00 });
    expect(back.capital!.takeovers).toHaveLength(1);
    expect(back.capital!.listings.find((x) => x.key === listing.key)!.issued).toEqual({ tick: s.tick, n: 1234 });
    expect(mine.bondOrder).toEqual({ ...order, spent: 300_000_00 });
    expect(Object.values(mine.bondsOwned as object)).toEqual([{ face: 300_000_00, cost: 300_000_00 }]);
    expect((mine.ledger as Record<string, number>).bondsHeld).toBe(300_000_00);
    expect(person.personal).toEqual(JSON.parse(JSON.stringify(s.personal)));
    expect(Object.keys(s.personal.portfolio!.shares).length).toBeGreaterThan(0);
    for (const k of ['bondOrder', 'bondsOwned']) expect(shared).not.toHaveProperty(k);
    // Loading a world stored in today's shape converts nothing again, and it plays on the same.
    E.advance(s, 13); E.advance(back, 13);
    expect(packed(back) === packed(s)).toBe(true);
    E.assertCapitalConserved(back);
  });

  it('has one row for the world, one for each company and one for each founder', () => {
    const s = played(1, 5), rows = toRows(s);
    expect(rows.companies.map((c) => c.id)).toEqual(E.companiesOf(s).map(E.keyOf));
    expect(rows.companies.map((c) => c.kind)).toEqual(['human', ...s.rivals!.map(() => 'computer')]);
    expect(rows.founders.map((f) => [f.id, f.companyId])).toEqual([[rows.companies[0].founderId, rows.companies[0].id]]);
    for (const c of rows.companies) for (const shared of ['market', 'cities', 'econ', 'gov', 'owners', 'capital', 'haul', 'rivals', 'tick']) expect(Object.keys(JSON.parse(c.text))).not.toContain(shared);
    expect(JSON.parse(rows.world.text).shared.owners).toEqual(s.owners); // the purses of the cities' company owners belong to everybody
    const mine = Object.keys(JSON.parse(rows.companies[0].text));
    expect(mine).not.toContain('personal');
    expect(mine).not.toContain('founder');
  });

  it('holds several people, also when two companies have the same name', () => {
    const s = E.newGame(1), others = ['Second', 'Third'].map((n) => E.blankCompany(s, n));
    others[0].name = E.nameOf(s);
    s.rivals!.splice(1, 0, others[0]); s.rivals!.push(others[1]);
    others[1].personal.cash = 77;
    for (const c of others) c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
    E.linkRealm(s); // lists their shares
    const rows = toRows(s), back = fromRows(rows);
    expect(packed(back)).toBe(packed(s));
    expect(rows.founders.map((f) => [f.id, f.companyId])).toEqual([s, ...others].map((c) => [c.founder!.id, c.id]));
    expect(E.humansOf(back).map((c) => c.personal.cash)).toEqual([s.personal.cash, 0, 77]);
  });

  it('refuses two companies with one id, a world without ids, and one from a newer version', () => {
    const s = E.newGame(1);
    s.rivals![3].id = s.rivals![5].id;
    expect(() => toRows(s)).toThrow(/two companies/i);
    const rows = toRows(E.newGame(1));
    rows.world.schema = E.SAVE_SCHEMA + 1;
    expect(() => fromRows(rows)).toThrow(/newer version/);
  });

  it('brings a world stored in an older shape up to date', () => {
    const old = E.newGame(1);
    old.schema = 3;
    const rows = toRows(old);
    expect(rows.world.schema).toBe(3);
    expect(fromRows(rows).schema).toBe(E.SAVE_SCHEMA);
    expect(() => toRows(saved('v0-week-60.json.gz'))).toThrow(/no id/);
  });
});

describe('saving and loading', () => {
  it('plays 200 weeks through the database exactly as in memory', async () => {
    const weeks = 200, inMemory = played(1, weeks);
    const manage = E.strategies.manager(true);
    await createWorld(db, 1, E.newGame(1));
    for (let t = 0; t < weeks; t++) {
      const { state, saved: at } = await loadWorld(db, 1);
      playWeek(state, manage);
      await saveWorld(db, state, at);
    }
    const end = await loadWorld(db, 1);
    expect(end.state.tick).toBe(weeks);
    expect(end.state.facilities.length).toBeGreaterThan(1);
    expect(end.saved.version).toBe(weeks + 1);
    // Field order is left out: a company wound up on the way leaves some objects with the same values listed in another order.
    expect(canonical(end.state) === canonical(inMemory)).toBe(true); // a plain comparison: a diff of two megabytes helps nobody
  }, 180_000);

  it('writes only the rows that changed and counts the versions up', async () => {
    const first = await createWorld(db, 1, played(1, 5));
    const versions = async (): Promise<Record<string, number>> => Object.fromEntries((await db.query<{ id: string; version: number }>('select id, version from game.companies')).map((r) => [r.id, r.version]));
    const { state, saved: at } = await loadWorld(db, 1);
    expect(at).toEqual(first.saved);
    expect(at.version).toBe(1);

    const same = await saveWorld(db, state, at);
    expect(same.written).toEqual({ world: false, companies: [], founders: [], closed: [] });
    expect(same.saved.version).toBe(2);

    const one = state.rivals![2], id = E.keyOf(one);
    one.parTicks++;
    const next = await saveWorld(db, state, same.saved);
    expect(next.written).toEqual({ world: false, companies: [id], founders: [], closed: [] });
    const now = await versions();
    expect(now[id]).toBe(2);
    expect(Object.values(now).filter((v) => v === 1)).toHaveLength(state.rivals!.length);

    // A week in which nothing happened to a company leaves its row alone: the date is the world's.
    for (const c of E.companiesOf(state)) c.tick++;
    state.personal.cash++;
    const quiet = await saveWorld(db, state, next.saved);
    expect(quiet.written).toEqual({ world: true, companies: [], founders: [state.founder!.id], closed: [] });
    const back = await loadWorld(db, 1);
    expect(back.saved).toEqual(quiet.saved);
    expect(back.saved.version).toBe(4);
    expect(packed(back.state)).toBe(packed(state));
  });

  it('keeps the row of a company that is gone, but not the company', async () => {
    const s = played(1, 3), { saved: at } = await createWorld(db, 1, s), gone = s.rivals!.splice(1, 1)[0];
    const { written, saved: after } = await saveWorld(db, s, at);
    expect(written.closed).toEqual([E.keyOf(gone)]);
    expect(await db.query("select id from game.companies where status = 'closed'")).toEqual([{ id: E.keyOf(gone) }]);
    expect(packed((await loadWorld(db, 1)).state)).toBe(packed(s));
    s.rivals!.push(gone); // and a closed row can come back
    await saveWorld(db, s, after);
    expect(packed((await loadWorld(db, 1)).state)).toBe(packed(s));
  });

  it('lets people\'s companies swap names and take one that has come free, whatever order their rows are written in', async () => {
    const s = E.newGame(1), [a, b] = ['Second', 'Third'].map((n) => E.blankCompany(s, n));
    s.name = 'First';
    for (const c of [a, b]) c.history.push({ tick: 0, ledger: { ...c.ledger }, cf: { ...c.cf } });
    s.rivals!.push(a, b);
    E.linkRealm(s);
    let at = (await createWorld(db, 1, s)).saved;
    const rename = async (...to: [GameState, string][]): Promise<void> => { for (const [c, name] of to) expect(applyOrder(c, { type: 'renameCompany', args: { name } })).toBeNull(); at = (await saveWorld(db, s, at)).saved; };
    const names = async (): Promise<string[]> => (await db.query<{ name: string }>("select name from game.companies where kind = 'human' order by id")).map((r) => r.name);
    const order = [s, a, b].map((c) => c.id).sort(), inOrder = (...n: string[]): string[] => order.map((id) => n[[s, a, b].findIndex((c) => c.id === id)]);
    await rename([b, 'Free'], [s, 'THIRD'], [b, 'first']); // the last takes the name the first has just given up
    expect(await names()).toEqual(inOrder('THIRD', 'Second', 'first'));
    await rename([s, 'Spare'], [a, 'Third'], [b, 'Second'], [s, 'First']);
    expect(await names()).toEqual(inOrder('First', 'Third', 'Second'));
    expect(packed((await loadWorld(db, 1)).state)).toBe(packed(s));
    // One that is taken is refused like any order; the database would not have it either.
    expect(applyOrder(a, { type: 'renameCompany', args: { name: 'FIRST' } })).toMatch(/already has this name/);
    a.name = 'FIRST';
    await expect(saveWorld(db, s, at)).rejects.toThrow(/companies_human_name/);
  });

  it('moves the account on to the new founder when a player wipes everything', async () => {
    const s = played(1, 3), { saved: at } = await createWorld(db, 1, s), [account] = await accountsForFounders(db, 1), was = [s.id, s.founder!.id];
    expect(applyOrder(s, { type: 'wipeAccount', args: { confirmName: E.nameOf(s) } })).toBeNull();
    const { written, saved: after } = await saveWorld(db, s, at);
    expect(written.closed).toEqual([was[0]]);
    expect(written.founders).toEqual([s.founder!.id]);
    expect(was).not.toContain(s.id); expect(was).not.toContain(s.founder!.id);
    expect(await accountsForFounders(db, 1)).toEqual([{ id: account.id, companyId: s.id }]); // and nobody new for the old founder
    expect(await db.query('select founder_id, wipe_count, last_wipe_at is not null as at, welcome_until from game.accounts')).toEqual([{ founder_id: s.founder!.id, wipe_count: 1, at: true, welcome_until: s.founder!.welcomeUntil }]);
    const back = await loadWorld(db, 1);
    expect(packed(back.state)).toBe(packed(s));
    expect(back.saved).toEqual(after);
    E.advance(s, 1);
    await saveWorld(db, s, after);
    // Any other way to lose a founder is a fault.
    s.founder = E.newFounder('f9');
    await expect(saveWorld(db, s, (await loadWorld(db, 1)).saved)).rejects.toThrow(/no longer in the world/);
  });

  it('leaves the last world in place when a save fails halfway', async () => {
    const s = played(1, 5);
    await createWorld(db, 1, s);
    const { state, saved: at } = await loadWorld(db, 1), before = packed(state);
    E.advanceTick(state);
    const failing: Db = { query: db.query, tx: (work) => db.tx((q) => work({ query: (sql, params) => (/insert into game\.founders/.test(sql) ? q.query('select 1 / 0') : q.query(sql, params)) })) };
    await expect(saveWorld(failing, state, at)).rejects.toThrow(/division by zero/);
    const back = await loadWorld(db, 1);
    expect(packed(back.state)).toBe(before);
    expect(back.saved).toEqual(at);
    await saveWorld(db, state, at); // the same save goes through afterwards
    expect(packed((await loadWorld(db, 1)).state)).toBe(packed(state));
  });

  it('refuses to save over a world somebody else has saved since, or to found one twice', async () => {
    const { saved: at } = await createWorld(db, 1, E.newGame(1));
    const a = await loadWorld(db, 1), b = await loadWorld(db, 1);
    a.state.parTicks = 5;
    await saveWorld(db, a.state, a.saved);
    b.state.parTicks = 6;
    await expect(saveWorld(db, b.state, b.saved)).rejects.toThrow(/changed since/);
    expect((await loadWorld(db, 1)).state.parTicks).toBe(5);
    await expect(createWorld(db, 1, E.newGame(2))).rejects.toThrow(/already/);
    await expect(loadWorld(db, 9)).rejects.toThrow(/no world 9/i);
    expect(at.version).toBe(1);
  });

  it('notices a row that was altered behind its back', async () => {
    await createWorld(db, 1, E.newGame(1));
    await db.query("update game.companies set state = '{}'::json where kind = 'human'");
    await expect(loadWorld(db, 1)).rejects.toThrow(/does not match/);
  });

  it('keeps worlds apart', async () => {
    const one = E.newGame(1), two = E.newGame(2);
    await createWorld(db, 1, one);
    await createWorld(db, 2, two);
    expect(packed((await loadWorld(db, 1)).state)).toBe(packed(one));
    expect(packed((await loadWorld(db, 2)).state)).toBe(packed(two));
  });
});

/** Against a real server: TEST_DATABASE_URL=... npx vitest run tests/db.test.ts. It must be a database for tests; the world it makes is removed again. */
describe.skipIf(!process.env.TEST_DATABASE_URL)('on a real Postgres', () => {
  it('migrates, saves, loads and rolls back', async () => {
    const pg = openPg(process.env.TEST_DATABASE_URL!), id = randomInt(1_000_000, 2_000_000_000);
    try {
      await migrate(pg);
      expect(await migrate(pg)).toEqual([]);
      const s = played(1, 10);
      await createWorld(pg, id, s);
      const { state, saved: at } = await loadWorld(pg, id);
      expect(packed(state)).toBe(packed(s));
      E.advanceTick(state);
      await expect(pg.tx(async (q) => { await q.query('update game.worlds set tick = 0 where id = $1', [id]); throw new Error('stop'); })).rejects.toThrow('stop');
      await saveWorld(pg, state, at);
      const back = await loadWorld(pg, id);
      expect(packed(back.state)).toBe(packed(state));
      expect(back.saved.version).toBe(2);
    } finally {
      await pg.query('delete from game.worlds where id = $1', [id]);
      await pg.close();
    }
  });
});

describe('the browser game', () => {
  it('never reaches the database or server code', () => {
    const src = new URL('../src/', import.meta.url).pathname;
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !/^(db|server)\//.test(f));
    expect(files.length).toBeGreaterThan(40);
    // `shared/api.ts` names their types and has no code (`iface.test.ts`). The live app takes the types of the server's answers from it.
    expect(files.filter((f) => f !== 'shared/api.ts' && /from '(pg|hono[^']*|@hono\/[^']*|@electric-sql\/[^']*|[^']*\/(db|server)\/[^']*)'/.test(readFileSync(join(src, f), 'utf8')))).toEqual([]);
    // Only types come from it, so that nothing it may hold one day ends up in the browser.
    for (const f of files) for (const [line] of readFileSync(join(src, f), 'utf8').matchAll(/^.* from '[^']*\/shared\/[^']*';$/gm)) expect(line, f).toMatch(/^(import|export) type /);
  });
});
