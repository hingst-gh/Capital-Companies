/** The way from a company to its world, and the world's companies in a fixed order. */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { RECIPES } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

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
    const s = E.newGame(1), other = E.blankCompany(s, 'Second', 'FOOD_BEV_HOSPITALITY'), rivals = s.rivals!;
    delete other.ai;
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
    const s = E.newGame(1), other = E.blankCompany(s, 'Second', 'FOOD_BEV_HOSPITALITY');
    delete other.ai;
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

  it('finds a company by its key and gives its name', () => {
    const s = E.newGame(1), r = s.rivals![2];
    s.companyName = 'Hill & Sons';
    expect(E.companyByKey(s, E.keyOf(r))).toBe(r);
    expect(E.companyByKey(s, E.keyOf(s))).toBe(s);
    expect(E.companyByKey(s, 'nobody')).toBeUndefined();
    expect(E.nameOf(s)).toBe('Hill & Sons');
    expect(E.nameOf(r)).toBe(r.ai!.name);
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
    expect(copy.ai!.name).toBe(s.rivals![1].ai!.name);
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
