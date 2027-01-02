/** Research that changes hands: sales between players, what the books make of them, and what becomes of research when a company ends. */
import { beforeAll, describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { RECIPES } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { fromRows, toRows } from '../src/db/worldRows.ts';
import { applyOrder } from '../src/server/orders/registry.ts';
import { playerView } from '../src/server/views/index.ts';
import { byName, packed } from './freezeWorld.ts';

const GOOD: ProductId = 'M17', OTHER: ProductId = 'F18', LAB: ProductId = 'T14', R = K.research, LIFE = R.boughtLifeYears * K.ticksPerYear;
const ok = (r: unknown): void => { if (typeof r === 'string') throw new Error(r); };
const siteOf = (c: GameState, id: ProductId) => c.facilities.find((f) => f.recipe === id)!;
const level = (c: GameState, id: ProductId = GOOD): number => c.research?.[id] ?? 0;
/** Hands out levels as they are, and what was spent on them, with the bar set afterwards. */
function give(s: GameState, id: ProductId, levels: Record<string, number>, spent = 50_000_000_00): void {
  for (const [name, x] of Object.entries(levels)) { const c = byName(s, name); c.research = { ...c.research, [id]: x }; c.researchSpent = { ...c.researchSpent, [id]: spent }; }
  E.resettleResearch(E.worldOf(s));
}
const tick = (s: GameState, n = 1): void => { for (let i = 0; i < n; i++) { E.advanceTick(s); E.assertSound(s); } };
const cash = (c: GameState, to: number): void => { const d = to - c.ledger.cash; E.post(c.ledger, { cash: d, paidIn: -d }, c.cf, 'financing'); };
const offer = (s: GameState, name: string, price: number, id: ProductId = GOOD): void => ok(E.offerResearch(byName(s, name), id, price));
const buy = (s: GameState, name: string, from: string, price: number, id: ProductId = GOOD, credit?: number): string | null => E.buyResearch(byName(s, name), id, E.keyOf(byName(s, from)), { price, credit });
const bid = (s: GameState, name: string, cents: number | null, lot = s.researchLots![0].id): string | null => E.bidResearch(byName(s, name), lot, cents);
const news = (c: GameState): string[] => c.exceptions.map((e) => e.text);
/** Ends a company the way a reset between two weeks does. */
const close = (s: GameState, name: string): void => ok(E.resetCompany(byName(s, name)));
/** A company goes under at the end of the coming week. */
const fail = (s: GameState, name: string): void => { ok(E.resetCompany(byName(s, name), { forced: true })); };

/** Ann and Ben have a lab on the good, and Cat and Dan make it. Eve has nothing. */
let PLAYED: GameState;
beforeAll(() => {
  const s = E.newGame(4, { personalCash: 90_000_000_00, injection: 60_000_000_00, spans: 1000 });
  s.name = 'Ann';
  for (const name of ['Ben', 'Cat', 'Dan', 'Eve']) { ok(E.joinWorld(s, { name })); cash(byName(s, name), 60_000_000_00); }
  for (const [name, ids] of Object.entries({ Ann: [LAB, GOOD], Ben: [LAB], Cat: [GOOD], Dan: [GOOD] }) as [string, ProductId[]][]) for (const id of ids) {
    const c = byName(s, name); ok(E.build(c, id, 0)); const f = siteOf(c, id); ok(E.setMachineWant(c, f.id, Math.min(E.machineRoom(f), Math.round(E.normalMachines(id, 1)))));
    if (id === LAB) ok(E.setResearch(c, f.id, GOOD));
    if (id === GOOD) E.policyOf(c, GOOD).stockWeeks = 1e9;
  }
  E.advance(s, 24);
  give(s, GOOD, { Ann: 1, Ben: 0.6 });
  PLAYED = s;
}, 180_000);
const world = (): GameState => E.cloneWorld(PLAYED);

describe('a sale between two companies', () => {
  it('moves the price, leaves the seller with nothing and the buyer with the higher of the two, and settles the bar and the stock once', () => {
    const s = world(), ann = byName(s, 'Ann'), cat = byName(s, 'Cat'); give(s, GOOD, { Cat: 0.3 });
    for (const c of [ann, cat, byName(s, 'Dan')]) { c.inv[GOOD] = { qty: 1000, cost: 50_00, quality: 70, rp: 20 }; E.post(c.ledger, { inventory: 50_00, disposal: -50_00 }); }
    offer(s, 'Ann', 700_000_01);
    const before = [ann, cat].map((c) => c.ledger.cash), stock = (c: GameState) => JSON.stringify(c.inv[GOOD]), goods = [stock(ann), stock(cat), stock(byName(s, 'Dan'))];
    expect(stock(cat)).toContain('"rp"');
    expect(buy(s, 'Cat', 'Ann', 700_000_01)).toBeNull();
    expect([ann, cat].map((c, n) => c.ledger.cash - before[n])).toEqual([700_000_01, -700_000_01]);
    expect([level(ann), level(cat), level(byName(s, 'Ben'))]).toEqual([0, 1, 0.6]); // not 1.3, and the bar stands where it stood
    // The bar stands where it stood, so nothing that was made before is worth less. Where it moves, `settleResearch` ages all stock once.
    expect([stock(ann), stock(cat), stock(byName(s, 'Dan'))]).toEqual(goods);
    expect(ann.facilities.find((f) => f.recipe === LAB)!.researching).toBe(GOOD);
    expect([ann.researchOffers, ann.researchSpent, E.researchOffers(cat, GOOD)]).toEqual([undefined, undefined, []]);
    E.assertSound(s); tick(s);
    expect(level(ann)).toBeGreaterThan(0); expect(level(ann)).toBeLessThan(0.1); // its lab begins again
    expect(news(ann)).toContain(`Our research on ${RECIPES[GOOD].name} was sold`); expect(JSON.stringify(ann.exceptions)).not.toContain('Cat');
  });
  it('takes the seller\'s license offer with it, and is on the operators\' list', () => {
    const s = world(), ann = byName(s, 'Ann'); s.deals = { open: true, list: [] } as never;
    E.policyOf(ann, GOOD).royalty = 90; E.policyOf(ann, GOOD).pendingRoyalty = 95; offer(s, 'Ann', 5_000_00);
    expect(E.licenceOffers(byName(s, 'Cat'), GOOD)).toHaveLength(1);
    ok(buy(s, 'Cat', 'Ann', 5_000_00));
    expect([ann.policy[GOOD]!.royalty, ann.policy[GOOD]!.pendingRoyalty, E.licenceOffers(byName(s, 'Cat'), GOOD)]).toEqual([undefined, undefined, []]);
  });
  it('is refused when it is pointless, dearer than was seen, gone, or cannot be paid', () => {
    const s = world(), cat = byName(s, 'Cat'), ann = byName(s, 'Ann'), same = (say: RegExp, run: () => string | null): void => { const was = packed(s); expect(run()).toMatch(say); expect(packed(s)).toBe(was); };
    same(/No longer for sale/, () => buy(s, 'Cat', 'Ann', 1e9));
    offer(s, 'Ann', 500_000_00); offer(s, 'Ben', 100_000_00);
    same(/has gone up to \$500,000/, () => buy(s, 'Cat', 'Ann', 499_999_99));
    same(/is as good/, () => buy(s, 'Ann', 'Ben', 100_000_00));
    same(/already ours/, () => buy(s, 'Ann', 'Ann', 500_000_00));
    for (const bad of [0.5, -1, NaN, '5', null] as never[]) expect(buy(s, 'Cat', 'Ann', bad), String(bad)).toEqual(expect.any(String));
    for (const id of [LAB, 'E3', 'X9', 4] as never[]) { expect(buy(s, 'Cat', 'Ann', 1e9, id)).toEqual(expect.any(String)); expect(E.offerResearch(ann, id, 5)).toEqual(expect.any(String)); }
    for (const bad of [0, -5, NaN, '5', undefined] as never[]) expect(E.offerResearch(ann, GOOD, bad)).toEqual(expect.any(String));
    same(/no research/i, () => E.offerResearch(byName(s, 'Dan'), GOOD, 100));
    cash(cat, 499_000_00);
    same(/short|credit|cash/i, () => buy(s, 'Cat', 'Ann', 500_000_00)); // never on credit unless the player says so
    cash(cat, 500_000_00); ok(E.offerResearch(ann, GOOD, 400_000_00));
    ok(buy(s, 'Cat', 'Ann', 500_000_00)); expect(cat.ledger.cash).toBe(100_000_00); // a cheaper offer is taken at what it asks
    ok(E.offerResearch(byName(s, 'Ben'), GOOD, null)); expect(byName(s, 'Ben')).not.toHaveProperty('researchOffers');
  });
  it('leaves out computer-run and frozen companies on both sides', () => {
    const s = world(), bot = s.rivals!.find((c) => c.ai)!, key = E.keyOf(byName(s, 'Ann'));
    offer(s, 'Ann', 100_00);
    expect(E.buyResearch(bot, GOOD, key, { price: 100_00 })).toMatch(/Only a player/); expect(E.offerResearch(bot, GOOD, 5)).toMatch(/Only a player/);
    bot.research = { [GOOD]: 1 }; bot.researchOffers = { [GOOD]: 5 };
    expect(E.buyResearch(byName(s, 'Cat'), GOOD, E.keyOf(bot), { price: 5 })).toBe('No longer for sale');
    delete bot.research; delete bot.researchOffers;
    ok(E.freezeCompany(E.worldOf(s), key));
    expect([buy(s, 'Cat', 'Ann', 100_00), E.researchOffers(byName(s, 'Cat'), GOOD)]).toEqual(['No longer for sale', []]);
    expect(E.offerResearch(byName(s, 'Ann'), GOOD, 5)).toMatch(/stands still/);
    offer(s, 'Ben', 5); ok(E.freezeCompany(E.worldOf(s), E.keyOf(byName(s, 'Cat')))); expect(buy(s, 'Cat', 'Ben', 5)).toMatch(/stands still/);
  });
  it('lets the buyer license what it bought, as far as its own lab covers', () => {
    const s = world(), ben = byName(s, 'Ben'), cat = byName(s, 'Cat');
    offer(s, 'Ann', 100_00); ok(buy(s, 'Ben', 'Ann', 100_00));
    expect(E.setRoyalty(cat, GOOD, 50)).toMatch(/lab/); ok(E.setRoyalty(ben, GOOD, 50)); ok(E.setLicenceLimits(cat, GOOD, { maxRoyalty: 60 }));
    tick(s, 2);
    const w = cat.licences![GOOD]!; expect(w.used[0]).toMatchObject({ from: E.keyOf(ben), quality: 100, royalty: 50 });
    expect(ben.royalties![GOOD]!.week!.used).toBeLessThanOrEqual(ben.royalties![GOOD]!.week!.cover); expect(ben.royalties![GOOD]!.week!.cover).toBe(E.coverageOf(ben, GOOD));
  });
});

describe('the books', () => {
  it('carry bought research at its price, write it off in equal parts and lower the tax by them; the seller\'s gain is taxed', () => {
    const s = world(), cat = byName(s, 'Cat'), ann = byName(s, 'Ann'), P = 1_000_000_00, tax = ann.tax.ytdPretax, gain = ann.ledger.disposal, twin = E.cloneWorld(s);
    offer(s, 'Ann', P); ok(buy(s, 'Cat', 'Ann', P));
    expect([cat.ledger.research, cat.researchBook, ann.tax.ytdPretax - tax, ann.ledger.disposal - gain]).toEqual([P, { [GOOD]: { cost: P, book: P } }, P, -P]);
    const dep = cat.ledger.depreciation, off = Math.ceil(P / LIFE); tick(s); tick(twin);
    expect(cat.ledger.research).toBe(P - off);
    expect(cat.ledger.depreciation - dep - (byName(twin, 'Cat').ledger.depreciation - dep)).toBeGreaterThanOrEqual(off);
    expect(E.statementsBetween({ ledger: PLAYED.ledger, cf: PLAYED.cf, tick: 0 } as never, { ledger: cat.ledger, cf: cat.cf, tick: s.tick } as never).balance.research).toBe(P - off);
    cat.researchBook![GOOD]!.book = off - 5; E.post(cat.ledger, { research: off - 5 - cat.ledger.research, disposal: cat.ledger.research - off + 5 }); tick(s);
    expect([cat.ledger.research, cat.researchBook]).toEqual([0, undefined]); // the last part is what is left
  });
  it('set what is left against the price when it is sold on, and lose it when better is bought', () => {
    const s = world(), cat = byName(s, 'Cat'); offer(s, 'Ben', 300_000_00); ok(buy(s, 'Cat', 'Ben', 300_000_00)); tick(s, 3);
    const book = cat.ledger.research, was = [cat.ledger.disposal, cat.tax.ytdPretax]; offer(s, 'Cat', 250_000_00);
    ok(buy(s, 'Dan', 'Cat', 250_000_00)); expect([cat.ledger.research, cat.ledger.disposal - was[0], cat.tax.ytdPretax - was[1]]).toEqual([0, book - 250_000_00, 250_000_00 - book]);
    const dan = byName(s, 'Dan'), loss = dan.ledger.disposal; offer(s, 'Ann', 900_00); ok(buy(s, 'Dan', 'Ann', 900_00));
    expect([dan.ledger.research, dan.ledger.disposal - loss, dan.researchSpent![GOOD]]).toEqual([900_00, 250_000_00, 250_000_00 + 900_00]); E.assertSound(s);
  });
});

describe('when a company ends', () => {
  const worth = (c: GameState) => E.researchWorth(c);
  it('the government pays for its research once, as a part of what the company sells for', () => {
    const s = world(), ann = byName(s, 'Ann'), p = E.resetPreview(ann), none = E.cloneWorld(s); byName(none, 'Ann').research = {}; const q = E.resetPreview(byName(none, 'Ann'));
    expect(p.research).toBe(Math.floor(R.salvageShare * E.replacementCost(s, 1))); expect(p.research).toBeGreaterThan(0);
    expect([p.proceeds - q.proceeds, q.research]).toEqual([p.research, 0]); expect(p.tax).toBeGreaterThan(q.tax);
    const own = ann.personal.cash; close(s, 'Ann');
    expect(ann.personal.cash + ann.ledger.cash - own).toBe(p.payout); expect(s.gov!.researchBought).toBe(p.research); E.assertSound(s);
    expect([ann.research, ann.researchSpent, ann.researchBook, ann.ledger.research]).toEqual([undefined, undefined, undefined, 0]);
  });
  it('by the level alone: the same for two companies whatever else they have, and whatever others know, ask or bid', () => {
    const s = world(); give(s, GOOD, { Cat: 0.6 }); give(s, OTHER, { Ann: 1, Ben: 0.6 }); const ben = byName(s, 'Ben');
    const [a, b] = E.researchWorths(ben).map((x) => x.cents); expect(a).toBe(b); expect(worth(byName(s, 'Cat'))).toBe(a);
    const was = worth(ben); cash(ben, 5); offer(s, 'Ann', 1e11); give(s, GOOD, { Dan: 0.9, Cat: 0.2 }); expect(worth(ben)).toBe(was);
    offer(s, 'Ben', 900_000_000_00); expect(worth(ben)).toBe(was);
    close(s, 'Dan'); for (const n of ['Cat', 'Eve']) ok(bid(s, n, 50_000_000_00)); expect(worth(ben)).toBe(was);
    ben.researchBook = { [GOOD]: { cost: 9, book: 9 } }; expect(worth(ben)).toBe(was); // and bought research does not count twice
  });
  it('never more than the same part of what the company spent on it', () => {
    const s = world(), ann = byName(s, 'Ann'); ann.researchSpent = { [GOOD]: 1000_00 }; expect(worth(ann)).toBe(Math.floor(R.salvageShare * 1000_00));
    delete ann.researchSpent; expect(worth(ann)).toBe(0);
    give(s, GOOD, { Ann: 0.004, Ben: 1 }); expect(E.researchWorths(ann)).toEqual([]);
  });
  it('lenders come first in a wind-up', () => {
    const s = world(), ann = byName(s, 'Ann'), part = worth(ann); ann.inv = {}; cash(ann, 0);
    const p0 = E.resetPreview(ann, 0, {}, true), owe = p0.proceeds - Math.floor(part / 2); // debts that reach into what the research brings
    E.post(ann.ledger, { sga: owe, revolver: -owe }, ann.cf, 'operating'); E.post(ann.ledger, { inventory: -ann.ledger.inventory, sga: ann.ledger.inventory });
    const p = E.resetPreview(ann, 0, {}, true); expect(p.research).toBe(part); expect(p.proceeds).toBeLessThanOrEqual(part); expect(p.shortfall).toBe(0);
    E.post(ann.ledger, { sga: part, revolver: -part }, ann.cf, 'operating'); const broke = E.resetPreview(ann, 0, {}, true);
    expect([broke.research, broke.proceeds, broke.payout]).toEqual([part, 0, 0]); expect(broke.shortfall).toBeGreaterThan(0);
    expect(E.waterfallOf(ann).pot).toBeGreaterThanOrEqual(part);
  });
  it('a wipe of the account pays nothing for it, and it is auctioned all the same', () => {
    const s = world(), ann = byName(s, 'Ann'), plain = E.cloneWorld(s); delete byName(plain, 'Ann').research;
    expect(E.wipePreview(ann).windUp.research).toBe(0);
    ok(E.wipeAccount(ann, { confirmName: E.nameOf(ann) })); ok(E.wipeAccount(byName(plain, 'Ann'), { confirmName: 'Ann' }));
    expect([s.gov!.researchBought, ann.ledger.cash + ann.personal.cash]).toEqual([undefined, plain.ledger.cash + plain.personal.cash]); expect(s.researchLots).toHaveLength(1);
  });
  it('a takeover brings bought research along only where it is the better', () => {
    const s = world(), cat = byName(s, 'Cat'), dan = byName(s, 'Dan'); offer(s, 'Ben', 400_000_00); ok(buy(s, 'Dan', 'Ben', 400_000_00)); dan.researchSpent![OTHER] = 77;
    give(s, OTHER, { Cat: 1, Dan: 0.5 }, 1000); dan.researchBook![OTHER] = { cost: 50_000_00, book: 50_000_00 }; E.post(dan.ledger, { research: 50_000_00, cash: -50_000_00 }, dan.cf, 'investing');
    const bought = E.joinBoughtResearch(E.trialWorld(cat), E.trialWorld(dan)); expect(bought).toEqual([{ id: GOOD, cost: 400_000_00, book: 400_000_00 }]);
    E.takeOver(s, cat, dan); E.assertSound(s);
    expect([level(cat), level(cat, OTHER)]).toEqual([0.6, 1]); expect(Object.keys(cat.researchBook ?? {})).not.toContain(OTHER);
    expect(cat.ledger.research).toBe(cat.researchBook?.[GOOD]?.book ?? 0); expect(cat.ledger.research).toBeLessThanOrEqual(400_000_00);
    expect(cat.researchSpent).toMatchObject({ [GOOD]: 400_000_00, [OTHER]: 1000 });
  });
});

describe('the government\'s auction', () => {
  /** Ann's company closes, and its research is up for auction. */
  const auction = (): GameState => { const s = world(); give(s, GOOD, { Ann: 1, Ben: 0.95, Cat: 0.1 }); close(s, 'Ann'); return s; };
  const run = (s: GameState): void => { while (s.researchLots) tick(s); };
  it('is open for its weeks, tells product and quality only, and does not hold the bar up', () => {
    const s = auction(), lot = s.researchLots![0]; expect(level(byName(s, 'Ben'))).toBe(1); // the bar is set without it
    expect(Object.keys(lot).sort()).toEqual(['closes', 'id', 'least', 'level', 'product']); expect(lot.level).toBeGreaterThan(1); expect(E.lotQuality(lot)).toBe(100);
    let weeks = 0; while (s.researchLots) { tick(s); weeks += s.researchLots ? 1 : 0; } expect(weeks).toBe(R.auctionTicks);
    const t = world(); E.auctionResearch(byName(t, 'Ann'), true); expect(t.researchLots![0].closes).toBe(t.tick + R.auctionTicks); // in a week that is being worked out, all see it right after
  });
  it('goes to the highest bid that can be paid, which goes to the government and into the books', () => {
    const s = auction(), least = s.researchLots![0].least, cat = byName(s, 'Cat'), dan = byName(s, 'Dan'), eve = byName(s, 'Eve');
    expect(bid(s, 'Cat', least - 1)).toMatch(/lowest bid/); expect(bid(s, 'Ben', least)).toMatch(/is as good/); expect(E.bidResearch(s.rivals!.find((c) => c.ai)!, 1, least)).toMatch(/Only a player/);
    expect(bid(s, 'Cat', least, 99)).toMatch(/is over/); for (const bad of [NaN, -1, '9', undefined] as never[]) expect(bid(s, 'Cat', bad)).toEqual(expect.any(String));
    ok(bid(s, 'Cat', least + 5)); ok(bid(s, 'Dan', least + 50_00)); ok(bid(s, 'Eve', 59_000_000_00)); const held = cat.ledger.cash; expect(held).toBe(byName(s, 'Cat').ledger.cash);
    tick(s, R.auctionTicks); cash(eve, 100); const had = dan.ledger.cash, theirs = cat.ledger.cash, twin = E.cloneWorld(s); delete twin.researchLots; for (const n of ['Cat', 'Dan', 'Eve']) delete byName(twin, n).researchBids;
    E.closeAuctions(s); expect([dan.ledger.cash - had, cat.ledger.cash - theirs, eve.ledger.cash]).toEqual([-(least + 50_00), 0, 100]);
    expect([s.gov!.researchSales, dan.ledger.research, dan.researchSpent![GOOD], E.researchQuality(dan, GOOD), s.researchLots, dan.researchBids, cat.researchBids]).toEqual([least + 50_00, least + 50_00, least + 50_00, 100, undefined, undefined, undefined]);
    E.assertSound(s); tick(s); expect(news(dan).join()).toMatch(/We won the research/); for (const c of [cat, eve]) expect(news(c).join()).toMatch(/went to another bid/);
    expect(JSON.stringify(eve.exceptions)).toContain('did not have the cash');
  });
  it('takes the earlier of equal bids, then the company that came first, in whatever order they are looked at', () => {
    const s = auction(), least = s.researchLots![0].least; ok(bid(s, 'Dan', least)); tick(s); ok(bid(s, 'Cat', least)); ok(bid(s, 'Dan', least)); run(s);
    expect([byName(s, 'Dan').ledger.research > 0, byName(s, 'Cat').ledger.research]).toEqual([true, 0]);
    const same = [['Cat', 'Dan'], ['Dan', 'Cat']].map((order) => { const t = auction(); for (const n of order) ok(bid(t, n, least)); run(t); return packed(t); }); expect(same[0]).toBe(same[1]);
    const t = auction(); ok(bid(t, 'Dan', least)); ok(bid(t, 'Cat', least)); ok(bid(t, 'Cat', least + 7)); ok(bid(t, 'Cat', null)); ok(bid(t, 'Dan', null)); expect(byName(t, 'Cat')).not.toHaveProperty('researchBids');
    run(t); expect(t.gov!.researchSales).toBeUndefined(); expect(['Cat', 'Dan'].map((n) => byName(t, n).ledger.research)).toEqual([0, 0]); // without a bid it is gone
  });
  it('skips a bidder who has caught up or stands still by the time it closes', () => {
    const s = auction(), least = s.researchLots![0].least; for (const [n, more] of [['Cat', 3], ['Dan', 2], ['Eve', 1]] as const) ok(bid(s, n, least + more)); tick(s, R.auctionTicks);
    give(s, GOOD, { Cat: 1 }); ok(E.freezeCompany(E.worldOf(s), E.keyOf(byName(s, 'Dan')))); tick(s);
    expect(['Cat', 'Dan', 'Eve'].map((n) => byName(s, n).ledger.research > 0)).toEqual([false, false, true]);
  });
  it('tells makers that it opened, and nobody of another\'s bid', () => {
    const s = auction(); tick(s); expect(news(byName(s, 'Cat')).join()).toMatch(/is up for auction/); expect(news(byName(s, 'Eve')).join()).not.toMatch(/auction/);
    const look = (n: string): string => JSON.stringify(playerView(byName(s, n))), before = ['Cat', 'Dan'].map(look); ok(bid(s, 'Eve', 23_456_789_12));
    expect(['Cat', 'Dan'].map(look)).toEqual(before); expect(look('Eve')).toContain('2345678912');
  });
  it('two players together cannot raise what one of them is paid: bids come after, and nobody buys their own back for less', () => {
    const s = world(), p = E.resetPreview(byName(s, 'Ann')).research; close(s, 'Ann'); expect(s.gov!.researchBought).toBe(p); ok(bid(s, 'Cat', 50_000_000_00)); run(s);
    expect([s.gov!.researchBought, s.gov!.researchSales]).toEqual([p, 50_000_000_00]); expect(E.bidResearch(byName(auction(), 'Ann'), 1, p - 1)).toMatch(/lowest bid/);
  });
});

describe('research is never worth more to end with than it cost', () => {
  /** Two founders who are the same but for a lab, in a realm with a far stronger one: what each has after closing. */
  function founders(product: ProductId, weeks: number, strong: number, freezes: boolean, cto = false): { labs: number; none: number; quality: number; paid: number } {
    const s = E.newGame(6, { rivals: false, personalCash: 30_000_000_00, injection: 20_000_000_00, spans: 200 }); s.name = 'Top';
    for (const n of ['Lab', 'Idle']) { ok(E.joinWorld(s, { name: n })); const c = byName(s, n); cash(c, 20_000_000_00); }
    const lab = byName(s, 'Lab'), idle = byName(s, 'Idle');
    if (strong) { s.research = { [product]: 1 }; lab.research = { [product]: 1 / strong }; E.resettleResearch(s); delete lab.research; }
    ok(E.build(lab, LAB, 0)); ok(E.setResearch(lab, siteOf(lab, LAB).id, product));
    const f = siteOf(lab, LAB); ok(E.setMachineWant(lab, f.id, Math.min(E.machineRoom(f), Math.round(E.normalMachines(LAB, 1)))));
    if (cto) for (const c of [lab, idle]) ok(E.setExecLevel(c, 'CTO', 1)); // the one who hurries the labs on
    for (let w = 0; w < weeks; w++) { E.advanceTick(s); for (const c of [lab, idle]) if (c.ledger.taxesDuePriorYear < 0) E.payTaxes(c); }
    if (freezes) { ok(E.freezeCompany(s, E.keyOf(s))); E.advanceTick(s); }
    const quality = E.researchQuality(lab, product), paid = E.researchWorth(lab); ok(E.resetCompany(lab)); ok(E.resetCompany(idle)); E.assertSound(s);
    const all = (c: GameState): number => c.personal.cash + c.ledger.cash;
    return { labs: all(lab), none: all(idle), quality, paid };
  }
  it.each([['M17', 12, 0, false], ['M17', 40, 0, false], ['F1', 60, 0, false], ['T15', 30, 2, false], ['M17', 30, 2, true], ['F18', 20, 5, true], ['F18', 60, 5, true]] as [ProductId, number, number, boolean][])('%s after %i weeks, the leader %i times ahead, freezing: %s', (product, weeks, strong, freezes) => {
    const r = founders(product, weeks, strong, freezes); expect(r.quality).toBeGreaterThan(0); expect(r.paid).toBeGreaterThan(0);
    if (freezes) expect(r.quality).toBe(100);
    expect(r.labs).toBeLessThan(r.none);
  }, 120_000);
  it('nor with a technology executive, whose pay does not count as spent on it', () => {
    const r = founders('M17', 30, 0, false, true), plain = founders('M17', 30, 0, false); expect(r.quality).toBeGreaterThanOrEqual(plain.quality); expect(r.paid).toBeGreaterThan(0); expect(r.labs).toBeLessThan(r.none);
  }, 120_000);
  it('a founder who resets and buys it back pays from the new company\'s cash alone, and has no more money than one whose research was worth nothing', () => {
    const all = (c: GameState): number => c.personal.cash + c.ledger.cash, IN = 40_000_000_00;
    const back = (has: boolean, spent: number, injection: number, offered?: number) => {
      const s = world(), ann = byName(s, 'Ann'); give(s, GOOD, { Ann: 1 }, spent); if (!has) { delete ann.research; E.resettleResearch(s); }
      const paid = E.researchWorth(ann); ok(E.resetCompany(ann, { injection })); const own = ann.personal.cash, [lot] = s.researchLots ?? [];
      if (lot) ok(bid(s, 'Ann', offered ?? lot.least, lot.id)); for (let w = 0; w <= R.auctionTicks; w++) tick(s);
      return { s, ann, paid, least: lot?.least ?? 0, own, sold: s.gov!.researchSales ?? 0 };
    };
    for (const spent of [50_000_000_00, 100_000_00]) { // what it is worth holds the payment down, or what was spent does
      const a = back(true, spent, IN), none = back(false, spent, IN); expect(a.paid).toBeGreaterThan(0); expect(a.sold).toBe(a.least); expect(a.sold).toBeGreaterThanOrEqual(a.paid);
      expect(level(a.ann)).toBeGreaterThan(0.99); expect(a.ann.personal.cash).toBe(a.own); expect(none.ann.ledger.cash - a.ann.ledger.cash).toBe(a.sold); // not a cent from the founder, nor from a credit line
      expect(a.ann.ledger.revolver).toBe(0); expect(all(a.ann)).toBeLessThanOrEqual(all(none.ann));
    }
    const poor = back(true, 50_000_000_00, 100_000_00); expect(poor.own).toBeGreaterThan(poor.least); expect([poor.sold, level(poor.ann)]).toEqual([0, 0]); // rich founder, poor company
  }, 120_000);
});

describe('over the weeks', () => {
  /** A sale, a reset and a failure, each with its auction, in sixty weeks. */
  function play(check: (s: GameState) => void = () => undefined): GameState {
    const s = world();
    for (let w = 1; w <= 60; w++) {
      if (w === 3) offer(s, 'Ann', 800_000_00);
      if (w === 5) ok(buy(s, 'Cat', 'Ann', 800_000_00));
      if (w === 15) close(s, 'Cat');
      if (w === 17 && s.researchLots) ok(bid(s, 'Dan', s.researchLots[0].least + 100));
      if (w === 30) fail(s, 'Dan');
      if (w === 32 && s.researchLots) ok(bid(s, 'Eve', s.researchLots[0].least));
      E.advanceTick(s); E.assertSound(s); check(s);
    }
    return s;
  }
  it('the books hold every week, and the same orders give the same world', () => {
    const s = play(), t = play(); expect(packed(s)).toBe(packed(t));
    expect(s.gov!.researchBought).toBeGreaterThan(0); expect(s.gov!.researchSales).toBeGreaterThan(0); expect(E.researchQuality(byName(s, 'Eve'), GOOD)).toBeGreaterThan(0);
  }, 180_000);
  it('offers and lots come through a save, the database and the copies, and reading writes nothing', () => {
    const s = world(); offer(s, 'Ben', 400_000_00); close(s, 'Ann'); ok(bid(s, 'Cat', 30_000_000_00)); tick(s); const on = E.cloneWorld(s); E.advance(on, 6);
    const loaded = E.importSave(E.exportSave(s)); if (typeof loaded === 'string') throw new Error(loaded);
    for (const c of [loaded, fromRows(toRows(s))]) { expect(packed(c)).toBe(packed(s)); E.advance(c, 6); expect(packed(c)).toBe(packed(on)); }
    const before = packed(s), sealed = E.cloneWorld(s), lot = s.researchLots![0].id; E.sealWorld(sealed); E.advance(E.trialWorld(s), 6);
    const both = (order: { type: string; args: Record<string, unknown> }): void => { const real = E.cloneWorld(s), run = (c: GameState): string => { ok(applyOrder(c, order as never)); return packed(c); }; expect(E.tryOn(byName(sealed, 'Dan'), run)).toBe(run(byName(real, 'Dan'))); };
    both({ type: 'buyResearch', args: { product: GOOD, seller: E.keyOf(byName(s, 'Ben')), price: 400_000_00 } }); both({ type: 'bidResearch', args: { lot, cents: 40_000_000_00 } });
    E.ownResearch(byName(sealed, 'Ben')); E.researchForSale(byName(sealed, 'Dan')); E.resetPreview(byName(sealed, 'Ben')); playerView(byName(sealed, 'Dan'));
    expect([packed(s), packed(sealed)]).toEqual([before, before]);
  });
  it('a world where nothing is sold keeps no trace of it but what was spent', () => {
    const s = world(); E.advance(s, 2); expect(packed(s)).not.toMatch(/researchOffers|researchBook|researchBids|researchNews|researchLots|nextResearchLotId|researchBought|researchSales/);
  });
});
