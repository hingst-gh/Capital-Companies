/** The way from a company to its world, and the world's companies in a fixed order. */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { RECIPES } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { busyRealm } from '../scripts/busyRealm.ts';
import { peopleAtPlay } from './manyPeople.ts';

const packed = (s: GameState): string => JSON.stringify(E.packState(s));
const saved = (file: string): GameState => JSON.parse(gunzipSync(readFileSync(new URL(`./fixtures/saves/${file}`, import.meta.url))).toString()) as GameState;

describe('the companies of a world', () => {
  it('lists the player first, then the computer-run companies as they joined', () => {
    const s = E.newGame(1);
    expect(s.rivals!.length).toBeGreaterThan(1);
    const all = E.companiesOf(s);
    expect(all.length).toBe(s.rivals!.length + 1);
    [s, ...s.rivals!].forEach((c, i) => expect(all[i]).toBe(c));
    expect(E.humansOf(s)).toHaveLength(1);
    expect(E.humansOf(s)[0]).toBe(s);
    expect(E.computersOf(s).every((c, i) => c === s.rivals![i])).toBe(true);
    expect(E.hasComputers(s)).toBe(true);
  });

  it('puts every person before every computer-run company, wherever they stand in the state', () => {
    const s = E.newGame(1), other = E.blankCompany(s, 'Second'), rivals = s.rivals!;
    s.rivals = [rivals[0], other, ...rivals.slice(1)];
    const order = [s, other, ...rivals];
    expect(E.companiesOf(s).map((c) => order.indexOf(c))).toEqual(order.map((_, i) => i));
    expect(E.worldOf(other)).toBe(s);
  });

  it('works alone', () => {
    const s = E.newGame(1, { rivals: false });
    expect(E.companiesOf(s)).toHaveLength(1);
    expect(E.computersOf(s)).toEqual([]);
    expect(E.hasComputers(s)).toBe(false);
    expect(E.worldOf(s)).toBe(s);
  });

  it('shows a second person the same machines on offer as the first', () => {
    const s = E.newGame(1), other = E.blankCompany(s, 'Second');
    E.advance(s, 3);
    const maker = s.rivals![0], machine = RECIPES.F18.maintenanceOemId;
    E.policyOf(maker, machine).sell = true;
    maker.inv[machine] = { qty: 9_000_000, cost: 0, quality: 60 };
    E.addBlock(other, 'F18', 0, 1);
    s.rivals!.push(other);
    for (const k of ['tick', 'policy'] as const) Object.assign(other, { [k]: structuredClone(s[k]) });
    const offered = (c: GameState): string[] => E.inputOffers(c, machine, 0).filter((o) => o.kind === 'company').map((o) => o.from);
    expect(offered(s)).toContain(E.nameOf(maker));
    expect(offered(other)).toEqual(offered(s));
    expect(E.machineQuote(other, other.facilities[0])).toEqual(E.machineQuote(s, other.facilities[0]));
  });

  it('finds a company by its id and gives its name', () => {
    const s = E.newGame(1), r = s.rivals![2];
    s.name = 'Hill & Sons';
    expect(E.companyById(s, E.keyOf(r))).toBe(r);
    expect(E.companyById(s, E.keyOf(s))).toBe(s);
    expect(E.companyById(s, 'nobody')).toBeUndefined();
    expect(E.nameOf(s)).toBe('Hill & Sons');
    expect(E.nameOf(r)).toBe(r.name);
  });
});

describe('a copy of a world to try things on', () => {
  const freeze = (x: unknown): void => { if (typeof x === 'object' && x !== null && !Object.isFrozen(x)) { Object.freeze(x); Object.values(x).forEach(freeze); } };
  /** Nothing may write to the figures of a closed month any more: a write to something frozen throws. */
  const freezeBooks = (s: GameState): void => { for (const c of E.companiesOf(s)) for (const h of c.history) Object.values(h).forEach(freeze); };
  const text = (s: GameState): string => JSON.stringify(E.packState(s));
  it('is the same to the byte, and nothing done to it reaches the world', () => {
    const { s } = peopleAtPlay(60), before = text(s), copy = E.trialWorld(s);
    expect(text(copy)).toBe(before);
    for (const c of E.humansOf(s)) expect(E.keyOf(E.trialWorld(c))).toBe(E.keyOf(c));
    E.advance(copy, 12);
    expect(text(copy)).not.toBe(before);
    expect(text(s)).toBe(before);
  });
  it('can share the books of closed months, because the game never changes them', () => {
    let weeks = 0;
    expect(() => { peopleAtPlay(200, freezeBooks); busyRealm(180, (s) => { weeks++; freezeBooks(s); }); }).not.toThrow();
    expect(weeks).toBe(180);
  }, 120_000);
});

describe('ids', () => {
  it('have one form for every company, and say who runs it', () => {
    const s = E.newGame(1), other = E.blankCompany(s, 'Second');
    s.rivals!.push(other);
    E.assertIds(s);
    expect(s.id).toBe('c1');
    expect(E.companiesOf(s).every((c) => c.kind === (c.ai ? 'computer' : 'human'))).toBe(true);
    expect([s.founder!.id, other.founder!.id]).toEqual(['f1', 'f2']);
  });
  it('are never given twice, also when a company goes and its place is taken', () => {
    const s = E.newGame(1), first = s.rivals![0], old = first.id, last = s.nextCompanyId!;
    E.windUpRival(s, first, s.tick);
    expect(first.id).toBe(`c${last}`);
    expect(E.companyById(s, old)).toBeUndefined();
    expect(E.nameOfId(s, old)).not.toBe(E.nameOf(first));
    const gone = s.rivals!.pop()!;
    E.removeCompany(s, gone);
    expect(E.blankCompany(s, 'New').id).toBe(`c${last + 1}`);
    E.resetCompany(s);
    expect([s.id, s.founder!.id]).toEqual(['c1', 'f1']);
  });
  it('are new after a complete wipe, and the old ones stay with what ended', () => {
    const s = E.newGame(1);
    s.name = 'Hill & Sons';
    E.advance(s, 2);
    const seen = new Set(E.companiesOf(s).map((c) => c.id)), first = s.founder!.id;
    expect(E.wipeAccount(s, { confirmName: 'Hill & Sons' })).toBeNull();
    expect(seen.has(s.id)).toBe(false);
    expect(E.nameOfId(s, 'c1')).toBe('Hill & Sons');
    expect(s.founder).toMatchObject({ id: 'f2', replaces: first });
    expect(E.listingOf(s, s.id)).toBeDefined(); expect(E.listingOf(s, 'c1')).toBeUndefined();
    E.assertIds(s); E.assertCapitalConserved(s);
    const second = s.id;
    s.account!.lastWipeTick = -1000;
    expect(E.wipeAccount(s, { confirmName: E.nameOf(s) })).toBeNull();
    expect([second, ...seen]).not.toContain(s.id);
    expect(s.founder).toMatchObject({ id: 'f3', replaces: 'f2' });
    E.advance(s, 2);
    E.assertIds(s);
  });
  it('leave a new founder a name nobody else has', () => {
    const s = E.newGame(1), other = E.blankCompany(s, 'Second Street');
    s.rivals!.push(other);
    expect(E.renameCompany(s, 'Hill & Sons')).toBeNull();
    expect(E.renameCompany(other, E.DEFAULT_COMPANY_NAME)).toBeNull();
    expect(E.freeName(s, E.DEFAULT_COMPANY_NAME, s)).toBe(`${E.DEFAULT_COMPANY_NAME} 2`);
  });
  it('keep two companies of one name apart', () => {
    const play = (same: boolean): GameState => {
      const s = E.newGame(1, { personalCash: 5_000_000_00 }), [a, b] = s.rivals!;
      if (same) s.name = b.name = a.name;
      for (let t = 0; t < 30; t++) {
        E.advanceTick(s);
        if (t === 3) expect(E.buyShares(s, b.id, 100)).toBeNull();
      }
      expect(Object.keys(s.personal.portfolio!.shares)).toEqual([b.id]);
      expect(E.listingOf(s, a.id)!.held.personal).toBe(0);
      for (const c of [s, a, b]) { expect(E.companyById(s, c.id)).toBe(c); E.assertBalanced(c.ledger); }
      E.assertCapitalConserved(s);
      return s;
    };
    const [x, y] = [play(true), play(false)];
    expect(E.nameOf(x.rivals![0])).toBe(E.nameOf(x.rivals![1]));
    expect(E.companiesOf(x).map((c) => c.ledger)).toEqual(E.companiesOf(y).map((c) => c.ledger));
    expect(x.market).toEqual(y.market);
  });
});

describe('the name of a person\'s company', () => {
  const world = (): { s: GameState; other: GameState } => {
    const s = E.newGame(1), other = E.blankCompany(s, 'Second Street');
    s.rivals!.push(other);
    expect(E.renameCompany(s, 'Hill & Sons')).toBeNull();
    return { s, other };
  };
  it('cannot be one another person\'s company has, capitals or not', () => {
    const { s, other } = world(), before = E.cloneWorld(s);
    for (const name of ['Hill & Sons', 'HILL & SONS', ' hill & sons ']) expect(E.renameCompany(other, name)).toMatch(/already has this name/);
    expect(E.renameCompany(s, 'second street')).toMatch(/already/);
    expect(s).toEqual(before);
    // Letters whose capital the database and JavaScript may see differently.
    for (const [a, b] of [['ΟΔΟΣ Αθήνα', 'οδος αθήνα'], ['Große Straße', 'GROẞE STRAẞE'], ['İzmir Co', 'izmir co'], ['\u00c5ngström', 'A\u030angström']]) {
      expect(E.renameCompany(s, a), a).toBeNull();
      expect(E.renameCompany(other, b), b).toMatch(/already/);
    }
  });
  it('can be one\'s own again in other capitals, one that has come free, or that of a computer-run company', () => {
    const { s, other } = world();
    expect(E.renameCompany(s, 'HILL & SONS')).toBeNull();
    expect(E.renameCompany(s, 'Third Avenue')).toBeNull();
    expect(E.renameCompany(other, 'Hill & Sons')).toBeNull();
    expect(E.renameCompany(other, E.nameOf(s.rivals![0]))).toBeNull();
  });
  it('is refused for a new company too', () => {
    const { s } = world(), next = s.nextCompanyId;
    expect(E.humanNameRefusal(s, 'hill & sons')).toMatch(/already/);
    expect(() => E.blankCompany(s, 'hill & sons')).toThrow(/already/);
    expect(s.nextCompanyId).toBe(next);
    expect(E.humanNameRefusal(s, 'Fresh Name')).toBeNull();
  });
});

describe('the link to the world', () => {
  const linked = (s: GameState): void => { for (const c of E.companiesOf(s)) expect(E.worldOf(c)).toBe(s); };

  it('leads from every company to the same world: new, played, loaded and copied', () => {
    const s = E.newGame(1);
    linked(s);
    E.advance(s, 5);
    linked(s);
    linked(E.upgradeSave(JSON.parse(packed(s)) as GameState));
    const copy = E.cloneWorld(s);
    expect(copy).not.toBe(s);
    linked(copy);
    linked(s);
    const week = E.tryAdvanceTick(s);
    if (!week.ok) throw new Error(week.error);
    linked(week.state);
  });

  it('says so when a computer-run company has lost it', () => {
    const s = structuredClone(E.newGame(1));
    expect(() => E.worldOf(s.rivals![0])).toThrow(/not linked/);
    E.linkWorld(s);
    linked(s);
  });

  it('gives back the copy of the company that was asked for', () => {
    const s = E.newGame(1), copy = E.cloneWorld(s.rivals![1]);
    expect(copy).not.toBe(s.rivals![1]);
    expect(copy.id).toBe(s.rivals![1].id);
    expect(E.companiesOf(E.worldOf(copy))[2]).toBe(copy);
  });

  it('makes a copy that plays on exactly like the original', () => {
    const s = E.newGame(2);
    E.build(s, 'F18');
    E.advance(s, 10);
    const copy = E.cloneWorld(s), before = packed(s);
    E.advance(copy, 15);
    expect(packed(s)).toBe(before);
    E.advance(s, 15);
    expect(packed(copy)).toBe(packed(s));
  });

  it('leaves saves as they are, to the byte', () => {
    const s = E.upgradeSave(saved('v0-week-60.json.gz')), bare = structuredClone(s);
    expect(() => E.worldOf(bare.rivals![0])).toThrow();
    const before = packed(bare), whole = JSON.stringify(bare);
    E.linkWorld(bare);
    expect(packed(bare)).toBe(before);
    expect(JSON.stringify(bare)).toBe(whole);
    expect(packed(s)).toBe(before);
  });
});

describe('reading the shape of the state', () => {
  const src = new URL('../src/', import.meta.url);
  /** The files that make or change the shape themselves, and lines elsewhere that take a save apart or put it together. Nothing else may read `rivals`: ask `realm.ts`. */
  const SHAPE = ['engine/realm.ts', 'engine/migrate.ts', 'engine/state.ts', 'engine/rivals.ts'];
  const LINES: Record<string, string[]> = {
    'engine/tick.ts': ['return { ...s, trades: undefined, rivals: s.rivals?.map('],
    'db/worldRows.ts': ['for (const c of [host, ...(host.rivals ?? [])]) {', "if (Object.hasOwn(host, 'rivals')) host.rivals = others;"],
  };
  const DIRECT = /\.rivals\b|\[\s*['"`]rivals\b|\{[^{}]*\brivals\b[^{}]*\}\s*=[^=]/;

  it('knows a direct use when it sees one', () => {
    for (const x of ['s.rivals ?? []', 's?.rivals', "s['rivals']", 'const { rivals } = s;']) expect(x).toMatch(DIRECT);
    for (const x of ["import { addBlock } from './rivals.ts';", 'computersOf(s)']) expect(x).not.toMatch(DIRECT);
  });
  it('happens only where the shape is made or saved', () => {
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !SHAPE.includes(f));
    expect(files.length).toBeGreaterThan(50);
    const found = files.flatMap((f) => readFileSync(new URL(f, src), 'utf8').split('\n').map((x) => x.trim()).filter((x) => DIRECT.test(x)).map((x) => [f, x] as const));
    expect(found.filter(([f, x]) => !LINES[f]?.some((y) => x.startsWith(y))).map(([f, x]) => `${f}: ${x}`)).toEqual([]);
    expect(found).toHaveLength(Object.values(LINES).flat().length);
  });
});
