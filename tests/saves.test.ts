/** Saved games carry a numbered shape. Every fixture was written by the game as it was in the shape its name gives (v0: before the number existed; v2: ore stocks and single surveys; v4: the last with whole shares; v5: before the welcome boost; v6: the last that knew companies by name; v7: the first with ids and sales by month; v8: the last in which only a company without debts could be frozen; v9: the last in which a founder's own cash paid none of them; v10: the last in which stores followed sales and cafés held weeks of supplies; v11: the last in which the company's own cash paid none of its debts; v12: the last that did not count what a person's company bought; v13: the last that did not count what changed hands in a month; v14: the last in which a building made one product for life; v15: the last without a market for used machines; v16: the last without a reserve for restart grants; v17: the last without research; v18: the last in which labs made something to sell; v19: the last in which goods did not age; v20: the last without licences on research; v21: the last without executives; v22: the last before synthetic rubber, premium inputs and the count of what a maker ever licensed (v22-late: another of that shape, for the start of store prestige); v24: the last with luxury fashion as a product of its own, one of them with labs at work and executives, before research could change hands), and must stay as it is. */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_KEY, SAVE_KEY, openGame } from '../src/app/device.ts';
import { K } from '../src/data/constants.ts';
import { SHARE } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const DIR = new URL('./fixtures/saves/', import.meta.url), FILES = readdirSync(DIR).sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
const textOf = (file: string): string => gunzipSync(readFileSync(new URL(file, DIR))).toString();
const read = (file: string): GameState => JSON.parse(textOf(file)) as GameState;
const packed = (s: GameState): string => JSON.stringify(E.packState(s));

function sound(s: GameState): void {
  for (const c of E.companiesOf(s)) E.assertBalanced(c.ledger);
  E.assertCapitalConserved(s);
  expect(E.findBadNumbers(s)).toEqual([]);
}

describe('numbered saves', () => {
  it('has saves from before the number', () => {
    expect(FILES).toEqual(['v0-before-land.json.gz', 'v0-fresh.json.gz', 'v0-week-60.json.gz', 'v2-surveys.json.gz', 'v2-week-121.json.gz', 'v3-late.json.gz', 'v4-week-123.json.gz', 'v5-late.json.gz', 'v6-late.json.gz', 'v7-late.json.gz', 'v8-late.json.gz', 'v9-late.json.gz', 'v10-stores.json.gz', 'v11-late.json.gz', 'v12-late.json.gz', 'v13-stores.json.gz', 'v14-late.json.gz', 'v15-late.json.gz', 'v16-restart.json.gz', 'v17-late.json.gz', 'v18-labs.json.gz', 'v19-research.json.gz', 'v20-aging.json.gz', 'v21-late.json.gz', 'v22-apparel.json.gz', 'v22-late.json.gz', 'v22-licences.json.gz', 'v22-optional.json.gz', 'v22-tires.json.gz', 'v24-apparel.json.gz', 'v24-labs.json.gz']);
    for (const file of FILES) expect(read(file).schema).toBe(file.startsWith('v0') ? undefined : Number(/^v(\d+)/.exec(file)![1]));
    const old = read('v0-before-land.json.gz');
    expect(old.rivals).toBeUndefined();
    expect(old.capital).toBeUndefined();
    expect(old.facilities.length).toBeGreaterThan(0);
    expect(old.facilities.every((f) => !f.land)).toBe(true);
  });

  it.each(FILES)('brings %s up to date, and it plays on', (file) => {
    const s = E.upgradeSave(read(file)), from = s.tick;
    expect(s.schema).toBe(E.SAVE_SCHEMA);
    sound(s);
    E.advance(s, 50);
    expect(s.tick).toBe(from + 50);
    sound(s);
  }, 120_000);

  it.each(FILES)('keeps %s the same through saving and loading again', (file) => {
    const s = E.upgradeSave(read(file)), text = packed(s), again = E.upgradeSave(JSON.parse(text) as GameState);
    expect(packed(again)).toBe(text);
    expect(E.exportSave(E.importSave(E.exportSave(s)) as GameState)).toBe(E.exportSave(s));
    // The realm data that computer-run companies share comes back without an upgrade to do it.
    for (const r of again.rivals!) { expect(r.cities).toBe(again.cities); expect(r.capital).toBe(again.capital); }
    E.advance(s, 3); E.advance(again, 3);
    expect(packed(again)).toBe(packed(s));
  }, 120_000);

  it('gives an old save a founder whose first days ended at the usual tick, and an account that never wiped', () => {
    for (const file of FILES) {
      const s = E.upgradeSave(read(file));
      expect(s.founder!.welcomeUntil).toBe(K.welcomeTicks);
      expect({ ...s.account, grants: undefined }).toEqual({ wipes: 0 }); // the grant reserve has its own tests
      expect(E.welcomeLeft(s)).toBe(Math.max(0, K.welcomeTicks - s.tick));
    }
    expect(E.welcomeLeft(E.upgradeSave(read('v0-fresh.json.gz')))).toBeGreaterThan(0);
    expect(E.welcomeLeft(E.upgradeSave(read('v0-week-60.json.gz')))).toBe(0);
    // A save of the shape before, with a founder who has none of it.
    const last = E.newGame(1);
    last.schema = 5; delete last.founder!.welcomeUntil; delete last.account;
    E.upgradeSave(last);
    expect(last.schema).toBe(E.SAVE_SCHEMA);
    expect(last.founder!.welcomeUntil).toBe(K.welcomeTicks);
    expect(last.account).toEqual({ wipes: 0 });
  });

  it('counts purchases from the first month that begins after the change', () => {
    const s = E.upgradeSave(read('v12-late.json.gz')), c = E.humansOf(s)[0];
    expect([s.tick % 4 > 0, c.monthBought, c.absence!.spent]).toEqual([true, null, { lanes: 0, terminals: 0, tax: 0 }]);
    while (s.tick % 4) E.advance(s, 1);
    expect([c.history.at(-1)!.bought, c.monthBought]).toEqual([undefined, {}]);
    E.advance(s, 4);
    expect(c.history.at(-1)!.bought).toEqual({}); // it stands still
  }, 60_000);

  it('knows what part a company bought from the first month counted in full', () => {
    const s = E.upgradeSave(read('v13-stores.json.gz')), ids = () => (Object.keys(s.history.at(-1)!.bought ?? {}) as 'E3'[]).filter((id) => E.boughtShare(s, id));
    expect([s.tick % 4, s.monthTraded, Object.keys(s.monthBought!).length > 0, ids()]).toEqual([2, { now: null, closes: [] }, true, []]);
    E.advance(s, 2);
    expect([s.monthTraded, ids()]).toEqual([{ now: {}, closes: [] }, []]);
    E.advance(s, 4);
    expect(s.monthTraded!.closes.map((x) => x.tick)).toEqual([s.tick]);
    expect(ids().length).toBeGreaterThan(0);
    for (const id of ids()) expect(E.boughtShare(s, id)!.was).toBeNull();
    // At a month end the next month is counted, unless somebody has bought something since.
    for (const [bought, now] of [[{}, {}], [{ E3: 5 }, null]] as const) {
      const t = JSON.parse(packed(s)) as GameState;
      t.schema = 13; delete t.monthTraded; t.monthBought = { ...bought };
      expect(E.upgradeSave(t).monthTraded).toEqual({ now, closes: [] });
    }
  }, 60_000);

  it('leaves automations the whole credit line in a save from before there was a limit', () => {
    const last = E.newGame(1);
    last.schema = 7;
    E.upgradeSave(last);
    expect(last.schema).toBe(E.SAVE_SCHEMA);
    expect(last).not.toHaveProperty('autoCredit');
    expect(last).not.toHaveProperty('creditWeek');
    // One that has a limit keeps it, and what was borrowed under it.
    E.setAutoCredit(last, 5000_00);
    E.advance(last, 1);
    const back = E.upgradeSave(JSON.parse(packed(last)) as GameState);
    expect([back.autoCredit, back.creditWeek]).toEqual([5000_00, last.creditWeek]);
    expect(back.creditWeek).toBeDefined();
  });

  it('turns the surveys and ore of a save numbered 2 into a round that waits for its review', () => {
    type Old = { surveys: { expires?: number; ticksLeft: number }[]; cities: { ore: Record<string, { left: number }> }[]; ledger: Record<string, number> };
    const was = read('v2-surveys.json.gz') as unknown as Old, s = E.upgradeSave(read('v2-surveys.json.gz')), cash = s.ledger.cash;
    expect(was.surveys.map((x) => [x.ticksLeft, x.expires !== undefined])).toEqual([[0, true], [3, false]]);
    expect(was.cities.every((c) => Object.keys(c.ore).length > 0)).toBe(true);
    expect(was.ledger.surveys).toBeUndefined();
    sound(s);
    expect([cash, s.ledger.sga, s.ledger.surveys]).toEqual([was.ledger.cash, was.ledger.sga, 0]);
    for (const c of s.cities!) expect('ore' in c).toBe(false);
    for (const id of E.ORES) expect(E.averageFind(s, id)).toBe(1);
    // The land claimed before keeps its find. The offer and the search under way are one round.
    expect(s.plots![0].find).toMatchObject({ recipe: 'F1', grade: expect.any(Number) });
    expect(s.surveys!.map((x) => x.fee)).toEqual([0, 0]);
    expect(E.surveyLand(s, 0, 'F1')).toMatch(/under way/);
    for (let i = 0; i < 10; i++) { E.advance(s, 1); sound(s); }
    // Later than the offer would have lapsed, both are still there.
    E.advance(s, 10);
    const [a, b] = E.surveyFinds(s);
    expect([a.recipe, b.recipe]).toEqual(['M1', 'E1']);
    expect(E.reviewSurvey(s, [{ id: a.id, tenure: 'buy' }])).toBeNull();
    expect(s.listed!.map((x) => x.recipe)).toEqual(['E1']);
    expect(E.surveyLand(s, 0, 'F1', 3)).toBeNull();
    sound(s);
  }, 60_000);

  it.each(['v2-week-121.json.gz', 'v4-week-123.json.gz'])('counts the shares of %s in thousandths, and nobody\'s part or price changes', (file) => {
    // A listed company that sold a bond and took over another one, whose founder holds shares of two more and a bond.
    const old = read(file), was = old.capital!, s = read(file);
    expect(old.schema).toBe(Number(/^v(\d+)/.exec(file)![1]));
    expect(old.ledger.bondsHeld).toBeUndefined();
    E.upgradeSave(s);
    const idOf = (key: string): string => (key === 'you' ? s.id : (E.companiesOf(s).find((c) => c.name === key)?.id ?? Object.entries(s.gone ?? {}).find(([, n]) => n === key)![0]));
    expect(s.schema).toBe(E.SAVE_SCHEMA);
    sound(s);
    const now = s.capital!, mine = Object.entries(old.personal.portfolio!.shares);
    expect(now.listings.length).toBe(was.listings.length);
    was.listings.forEach((x, i) => {
      const y = now.listings[i];
      expect(y).toEqual({
        ...x, key: idOf(x.key), shares: x.shares * SHARE, held: { founder: x.held.founder * SHARE, pool: x.held.pool * SHARE, personal: x.held.personal * SHARE },
        ...(x.bought && { bought: { tick: x.bought.tick, by: Object.fromEntries(Object.entries(x.bought.by).map(([k, n]) => [idOf(k), n * SHARE])) } }),
      });
      for (const k of ['founder', 'pool', 'personal'] as const) expect(y.held[k] / y.shares).toBe(x.held[k] / x.shares);
      if (x.fair > 0 && x.pressure === 0) expect(E.perShare(y.fair, y.shares)).toBeCloseTo(x.fair / x.shares, 6);
    });
    expect(was.listings.some((x) => x.bought)).toBe(true);
    expect(mine.length).toBe(2);
    for (const [key, h] of mine) expect(s.personal.portfolio!.shares[idOf(key)]).toEqual({ n: h.n * SHARE, cost: h.cost });
    expect({ ...s.personal.portfolio!, shares: null }).toEqual({ ...old.personal.portfolio!, shares: null });
    const filed = <T extends { issuer: string }>(l: T[]): T[] => l.map((b) => ({ ...b, issuer: idOf(b.issuer) }));
    expect([now.pool, now.bonds, now.closed]).toEqual([was.pool, filed(was.bonds), filed(was.closed)]);
    // New accounts are open and empty in every ledger, past closes included; new lists are empty.
    for (const c of E.companiesOf(s)) for (const l of [c.ledger, ...c.history.map((h) => h.ledger)]) expect([l.bondsHeld, l.bondIncome]).toEqual([0, 0]);
    expect([now.offers, now.nextOfferId]).toEqual([[], 1]);
    // The takeover of then: cash to the investors, and new shares to the founder only.
    const then = was.takeovers![0] as unknown as { toPool: number; contributed: number; newShares: number; cash: number; credit: number; loan: number }, deal = now.takeovers![0];
    expect(deal).toMatchObject({ toFounder: 0, premium: 0, toOthers: then.toPool, exchanged: then.contributed, newShares: { founder: then.newShares * SHARE, pool: 0, personal: 0, others: 0 } });
    expect(deal.toFounder + deal.toOthers!).toBe(then.cash + then.credit + then.loan);
    expect(deal).not.toHaveProperty('toPool');
  });

  it.each(['v2-week-121.json.gz', 'v4-week-123.json.gz'])('converts %s once only', (file) => {
    const s = E.upgradeSave(read(file)), listings = structuredClone(s.capital!.listings), shares = structuredClone(s.personal.portfolio!.shares);
    expect(s.schema).toBe(E.SAVE_SCHEMA);
    const again = E.upgradeSave(JSON.parse(packed(s)) as GameState);
    expect(again.capital!.listings).toEqual(listings);
    expect(again.personal.portfolio!.shares).toEqual(shares);
    // One written by a test version, before the number but already in thousandths, says so in its book.
    const test = JSON.parse(packed(s)) as GameState;
    test.schema = 2;
    Object.assign(test.capital!, { unit: SHARE });
    E.upgradeSave(test);
    expect(test.capital!.listings).toEqual(listings);
    expect(test.capital).not.toHaveProperty('unit');
  });

  /** Every text in a save, field names included, with the way to it. */
  function* texts(x: unknown, at = ''): Generator<[string, string]> {
    if (typeof x === 'string') yield [at, x];
    else if (x && typeof x === 'object') for (const [k, v] of Object.entries(x)) { if (!Array.isArray(x)) yield [`${at}.(key)`, k]; yield* texts(v, `${at}.${k}`); }
  }
  /** Where a save still says 'you', or names a company anywhere but in its name, in the texts written for the player and in the list of what a freeze sold, which has the id beside it. */
  function namesLeft(s: GameState, names: Set<string>): string[] {
    return [...texts(JSON.parse(packed(s)))].filter(([at, x]) => (x === 'you' || names.has(x)) && !/^(\.rivals\.\d+)?\.name$|^\.gone\.c\d+$|^(\.rivals\.\d+)?\.exceptions\.\d+\.text$|\.absence\.sold\.(personal|company)\.\d+\.name$/.test(at)).map(([at, x]) => `${at}: ${x}`);
  }
  it.each(FILES)('files nothing in %s under a name, also after another year', (file) => {
    const old = read(file) as unknown as { rivals?: { name?: string; ai?: { name?: string } }[]; companyName?: string };
    const s = E.upgradeSave(read(file)), names = new Set([old.companyName, ...(old.rivals ?? []).map((r) => r.ai?.name ?? r.name)].filter((x) => x !== undefined));
    const all = (): Set<string> => new Set([...names, ...E.companiesOf(s).map(E.nameOf), ...Object.values(s.gone ?? {})]);
    expect(namesLeft(s, all())).toEqual([]);
    E.assertIds(s);
    E.advance(s, 48);
    expect(namesLeft(s, all())).toEqual([]);
    E.assertIds(s);
  }, 120_000);
  it('would notice a name or a \'you\' that is left', () => {
    const s = E.upgradeSave(read('v5-late.json.gz')), names = new Set(E.companiesOf(s).map(E.nameOf));
    s.capital!.bonds[0].issuer = 'you'; s.personal.portfolio!.shares[E.nameOf(s.rivals![0])] = { n: 1, cost: 1 };
    expect(namesLeft(s, names).length).toBe(2);
  });

  it.each(['v3-late.json.gz', 'v5-late.json.gz', 'v6-late.json.gz'])('puts an id in every book and record of %s that named a company', (file) => {
    const late = !file.startsWith('v3'), old = read(file), next = read(file);
    // Money on its way to a company is there only within a week.
    for (const x of [old, next]) x.capital!.dues = [{ to: 'you', amount: 0 }] as unknown as NonNullable<GameState['capital']>['dues'];
    const upgraded = E.upgradeSave(next), s = upgraded, by = (id: string): string => (id === s.id ? 'you' : E.nameOfId(s, id));
    const records = (x: GameState, name: (key: string) => string) => ({
      bonds: x.capital!.bonds.map((b) => name(b.issuer)), closed: x.capital!.closed.map((b) => name(b.issuer)), listings: x.capital!.listings.map((l) => [name(l.key), Object.entries(l.bought?.by ?? {}).map(([k]) => name(k))]),
      takeovers: x.capital!.takeovers!.map((t) => [name(t.buyer), name(t.target)]), shares: Object.keys(x.personal.portfolio!.shares).map(name),
      lanes: x.haul!.lanes.map((l) => name(l.owner)), terminals: x.haul!.terminals!.map((l) => name(l.owner)), dues: x.capital!.dues!.map((d) => (d as { to?: string }).to).map((k) => name(k!)),
      ...(late ? {
        held: x.capital!.bonds.map((b) => Object.entries(b.held.companies ?? {}).map(([k, n]) => [name(k), n])).filter((l) => l.length), offers: x.capital!.offers!.map((o) => name(o.issuer)),
        sellers: [x, ...x.rivals!].flatMap((c) => (c.plots ?? []).filter((p) => p.from).map((p) => name(p.from!))),
        ...(file.startsWith('v6') ? { early: [x, ...x.rivals!].flatMap((c) => (c.early?.trades ?? []).map((t) => [name(t.buyer), name(t.seller)])) } : {}),
      } : { soldTo: x.founder!.resets.filter((r) => r.soldTo).map((r) => name(r.soldTo!)) }),
    });
    const was = records(old, (k) => k);
    expect(records(s, by)).toEqual(was);
    // The fixture holds something of every sort, so that none of this is empty talk.
    for (const [what, x] of Object.entries(was)) expect(x.length, what).toBeGreaterThan(0);
    for (const x of [was.bonds, was.closed, was.lanes, was.terminals, was.listings.map((l) => l[0]), was.takeovers.flat()]) expect(x).toContain('you');
    expect(Object.keys(s.gone!).length).toBeGreaterThan(0);
    // Every piece of land for sale has an offer id of its own, and nothing else has one.
    const plots = E.companiesOf(s).flatMap((c) => c.plots ?? []);
    if (late) expect(plots.some((p) => p.ask !== undefined)).toBe(true);
    for (const p of plots) expect(p.offerId !== undefined).toBe(p.ask !== undefined);
  });

  it('starts to count the sales of the month in an old save, and has none for the closes before', () => {
    const s = E.upgradeSave(read('v6-late.json.gz')), had = s.history.length;
    for (const c of E.companiesOf(s)) { expect(c.monthSales).toEqual({}); expect(c.history.every((h) => h.sales === undefined)).toBe(true); }
    E.advance(s, 4);
    expect(s.history.length).toBe(had + 1);
    for (const c of E.companiesOf(s)) expect(c.history.at(-1)!.sales).toBeDefined();
  });

  it('refuses a copy whose ids are missing, doubled or from another world', () => {
    const text = E.exportSave(E.newGame(1));
    for (const spoil of [(s: GameState) => { s.id = 'c2'; }, (s: GameState) => { s.id = 'you'; }, (s: GameState) => { s.rivals![0].id = 'c999'; }, (s: GameState) => { delete (s as { id?: string }).id; }]) {
      const file = JSON.parse(text) as { state: GameState };
      spoil(file.state);
      expect(E.importSave(JSON.stringify(file))).toMatch(/damaged/);
    }
  });

  it('gives a save from before the share market a book in thousandths, not converted again', () => {
    const s = E.upgradeSave(read('v0-before-land.json.gz'));
    expect(E.holdersOf(s)!.shares).toBe(1_000_000 * SHARE);
    for (const r of s.rivals!) expect(E.shareView(s, E.keyOf(r))!.mid).toBeLessThan(1000_00);
    for (const r of s.rivals!) expect(E.holdersOf(s, E.keyOf(r))!.shares).toBe(Math.max(1, Math.round(E.equity(r.ledger) / 25_00)) * SHARE);
  });

  it('fits a company with more shares than thousandths can count', () => {
    const old = read('v2-week-121.json.gz'), x = old.capital!.listings[0], by = 5e12 / x.shares;
    x.held.founder += 5e12 - x.shares; x.shares = 5e12; x.mid = 3; x.history = [{ tick: 120, mid: 3 / by, fair: 1 }];
    const part = x.held.pool / x.shares, h = structuredClone(x.history[0]);
    const y = E.upgradeSave(old).capital!.listings[0];
    sound(old);
    expect(y.shares).toBe(1e15);
    expect(y.held.pool / y.shares).toBe(part);
    expect([y.mid, y.history[0].mid]).toEqual([3 * 5, h.mid * 5]);
  });

  it('begins the count of licences used with the last week of them', () => {
    const was = read('v22-licences.json.gz'), w = was.licences!.M17!, sum = { units: w.used.reduce((n, u) => n + u.units, 0), paid: w.used.reduce((n, u) => n + u.paid, 0) }, s = E.upgradeSave(was);
    expect(s.licensedIn!.M17).toEqual({ ...sum, last: { tick: w.tick, ...sum } });
    expect(E.humansOf(E.upgradeSave(read('v21-late.json.gz'))).every((c) => !c.licensedIn || c.licences)).toBe(true);
  });
  it('gives a new game the current number', () => {
    expect(E.newGame(1).schema).toBe(E.SAVE_SCHEMA);
  });

  it('refuses a save from a newer version, and leaves it as it was', () => {
    const s = E.newGame(1);
    s.schema = E.SAVE_SCHEMA + 1;
    const text = packed(s);
    expect(() => E.upgradeSave(s)).toThrow(/newer version/);
    expect(packed(s)).toBe(text);
    expect(E.importSave(E.exportSave(s))).toMatch(/newer version/);
    // Even when its shape is one this version cannot read.
    expect(E.importSave(JSON.stringify({ game: 'capital-companies', format: 1, state: { schema: E.SAVE_SCHEMA + 1, companies: [] } }))).toMatch(/newer version/);
  });

  it.each([-1, 0.5, '1', null])('refuses a save numbered %s', (schema) => {
    const s = E.newGame(1);
    (s as { schema: unknown }).schema = schema;
    expect(() => E.upgradeSave(s)).toThrow(/damaged/);
    expect(E.importSave(E.exportSave(s))).toMatch(/damaged/);
  });
});

describe('the save on the device', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  /** A device holding `save`; `full` is one with no room for anything more. */
  const device = (save?: string, full = false): Map<string, string> => {
    const kept = new Map<string, string>(save === undefined ? [] : [[SAVE_KEY, save]]);
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, v: string) => { if (full) throw new Error('QuotaExceededError'); kept.set(key, v); } });
    return kept;
  };

  it('keeps the old save, letter for letter, when it upgrades one', () => {
    const text = textOf('v0-fresh.json.gz'), kept = device(text), r = openGame(null);
    expect(r.game?.schema).toBe(E.SAVE_SCHEMA);
    expect(r.notice).toBeUndefined();
    expect(kept.get(BACKUP_KEY)).toBe(text);
    expect(kept.get(SAVE_KEY)).toBe(text);
    // The next visit finds a current save, and the backup stays the old one.
    kept.set(SAVE_KEY, packed(r.game!));
    expect(openGame(null).game?.schema).toBe(E.SAVE_SCHEMA);
    expect(kept.get(BACKUP_KEY)).toBe(text);
  });

  it('keeps it too when a game restored by the page would replace it', () => {
    const text = textOf('v0-fresh.json.gz'), kept = device(text), restored = E.newGame(7);
    expect(openGame(restored).game).toBe(restored);
    expect(kept.get(BACKUP_KEY)).toBe(text);
  });

  it('says so when there is no room for the backup', () => {
    device(textOf('v0-fresh.json.gz'), true);
    const r = openGame(null);
    expect(r.game?.schema).toBe(E.SAVE_SCHEMA);
    expect(r.notice).toMatch(/backup/);
  });

  it('opens nothing over a newer or damaged save', () => {
    const s = E.newGame(1);
    s.schema = E.SAVE_SCHEMA + 1;
    for (const [save, why] of [[packed(s), /newer version/], ['{"tick":3}', /damaged/]] as const) {
      const kept = device(save), r = openGame(null);
      expect(r.game).toBeNull();
      expect(r.refused).toMatch(why);
      expect(kept.get(SAVE_KEY)).toBe(save);
    }
    device(packed(s));
    expect(openGame(E.newGame(7)).refused).toMatch(/newer version/);
  });

  it('starts empty without a save or without storage', () => {
    device();
    expect(openGame(null)).toEqual({ game: null });
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', undefined);
    expect(openGame(null)).toEqual({ game: null });
  });
});
