import { describe, expect, it } from 'vitest';
import { ALL_PRODUCT_IDS } from '../src/data/recipes.ts';
import type { ProductId } from '../src/data/recipes.ts';
import { tunedRecipes } from '../src/data/balance.ts';
import { K } from '../src/data/constants.ts';
import { LAND, homeDistrict, landUnits } from '../src/data/land.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const rich = (seed = 1, rivals = false, cities?: number): GameState => E.newGame(seed, { personalCash: 90_000_000_00, injection: 80_000_000_00, rivals, cities });
function sound(s: GameState): void {
  E.assertBalanced(s.ledger);
  expect(s.ledger.surveys).toBe(total((s.surveys ?? []).map((x) => x.fee ?? 0)) + total((s.plots ?? []).map((p) => p.find?.fee ?? 0)));
  expect(s.ledger.land).toBe(E.holdingsOf(s).reduce((a, h) => a + h.land.cost, 0));
  expect(s.ledger.cash).toBe(s.cf.operating + s.cf.investing + s.cf.financing);
  for (const v of Object.values(s.ledger)) expect(Number.isSafeInteger(v)).toBe(true);
}
function total(p: readonly number[]): number { return p.reduce((a, b) => a + b, 0); }
/** Pretend the realm has dug and searched for this many times what it needs of a mineral. */
const strain = (s: GameState, id: ProductId, times: number): void => { const g = s.ground![id]!; g.taken = Math.round(g.need * times); };
/** The founder orders a round and waits for it. */
const round = (s: GameState, id: ProductId, plots = 1, city = 0): void => { expect(E.surveyLand(s, city, id, plots)).toBeNull(); E.advance(s, LAND.surveyWeeks); };

describe('surveys', () => {
  it('look for crops and deposits only, always on the Outskirts', () => {
    const s = rich();
    for (const id of ALL_PRODUCT_IDS) {
      if (E.canSurvey(id)) expect(homeDistrict(id)).toBe('outskirts');
      else expect(E.surveyLand(s, 0, id)).toMatch(/Only/);
    }
    expect(E.surveyLand(s, 99, 'M1')).toMatch(/No such city/);
    for (const n of [0, -1, 1.5]) expect(E.surveyLand(s, 0, 'M1', n)).toMatch(/how many/);
    expect(s.surveys).toBeUndefined();
    const poor = E.newGame(1, { personalCash: 100, injection: 100, rivals: false }), rng = poor.rng;
    expect(E.surveyLand(poor, 0, 'M1')).toMatch(/Not enough/);
    expect(poor.rng).toBe(rng);
  });
  it('throw the same dice as building unsurveyed, show nothing before they end, and building on the find throws none', () => {
    for (const id of ['M1', 'F1', 'R2'] as ProductId[]) {
      const a = rich(7), b = rich(7), c = rich(7);
      expect(E.build(a, id, 1)).toBeNull();
      for (const s of [b, c]) expect(E.surveyLand(s, 1, id)).toBeNull();
      expect(b.surveys).toEqual(c.surveys);
      expect(b.rng).toBe(a.rng);
      expect(E.reviewSurvey(b)).toMatch(/4 wk left/);
      E.advance(b, LAND.surveyWeeks - 1);
      expect(E.surveyFinds(b)).toEqual([]);
      E.advance(b, 1);
      expect(E.surveyFinds(b).length).toBe(1);
      expect(b.exceptions.some((x) => /Survey found/.test(x.text))).toBe(true);
      expect(E.reviewSurvey(b, [{ id: 1, tenure: 'buy' }])).toBeNull();
      expect(b.surveys).toEqual([]);
      const find = { ...b.plots![0].find! }, rng = b.rng;
      expect(E.build(b, id, undefined, { plotId: b.plots![0].id })).toBeNull();
      expect(b.rng).toBe(rng);
      const f = b.facilities[0], g = a.facilities[0];
      expect([f.city, f.site, f.reserve0, f.reserve]).toEqual([1, g.site, g.reserve0, g.reserve]);
      expect(f.site).toBe(find.grade);
      expect(f.reserve0).toBe(find.reserve);
      expect(f.land!.owned).toBeCloseTo(landUnits(id, 1), 9);
      expect(b.plots).toEqual([]);
      sound(b);
      E.advance(b, 12);
      sound(b);
    }
  });
  it('leave the dice of farmland and forests alone, and give a find to no other kind of building', () => {
    const s = rich(3), twin = { rng: s.rng } as GameState;
    strain(s, 'M2', 5);
    const grade = 0.3 + 0.7 * E.nextRandom(twin), size = K.reserveSizeSpread[0] + (K.reserveSizeSpread[1] - K.reserveSizeSpread[0]) * E.nextRandom(twin);
    E.build(s, 'R2', 0);
    expect(s.facilities[0].site).toBeCloseTo(grade, 12);
    expect(Math.abs(s.facilities[0].reserve0! - E.averageReserve('R2', 1) * size)).toBeLessThanOrEqual(1);
    expect(s.rng).toBe(twin.rng);
    E.build(s, 'F1', 0);
    expect(s.facilities[1].site).toBeCloseTo(0.3 + 0.7 * E.nextRandom(twin), 12);
    // Building something else on a find throws its own dice, and the fee of the find is written off.
    round(s, 'M1'); E.reviewSurvey(s, [{ id: 1, tenure: 'buy' }]);
    const rng = s.rng, sga = s.ledger.sga, fee = s.plots![0].find!.fee!;
    E.build(s, 'F5', undefined, { plotId: s.plots![0].id });
    expect(s.rng).not.toBe(rng);
    expect(s.ledger.sga - sga).toBe(fee);
    sound(s);
  });
  it('cost a step more for each plot of a round, up to the founder\'s limit', () => {
    const base = E.surveyCost('M1'), share = [1, 2.25, 3.75, 5.5, 7.5];
    share.forEach((x, i) => expect(Math.abs(E.surveyCost('M1', i + 1) - base * x)).toBeLessThanOrEqual(3));
    const s = rich(2);
    expect(E.surveyLimitOf(s)).toBe(3);
    expect(E.surveyQuote(s, 0, 'M1', 2)).toMatchObject({ cost: E.surveyCost('M1', 2), next: E.surveyCost('M1', 3) - E.surveyCost('M1', 2) });
    expect(E.surveyQuote(s, 0, 'M1', 3).next).toBeUndefined();
    expect(E.surveyLand(s, 0, 'M1', 4)).toMatch(/3 plots at most/);
    s.surveyLimit = 5;
    expect(E.surveyLand(s, 0, 'M1', 6)).toMatch(/5 plots at most/);
    expect(E.surveyLand(s, 0, 'M1', 5)).toBeNull();
    expect(s.surveys!.length).toBe(5);
    s.surveyLimit = 99;
    expect(E.surveyLimitOf(s)).toBe(5);
    expect(E.resetCompany(s)).toBeNull();
    expect(E.surveyLimitOf(s)).toBe(5);
  });
  it('allow one open round at a time, over all products and cities, until it is reviewed', () => {
    const s = rich(2);
    round(s, 'M1', 2);
    for (const [city, id] of [[0, 'M1'], [1, 'F1']] as [number, ProductId][]) expect(E.surveyLand(s, city, id)).toMatch(/Review/);
    // No limit on the time it takes: the finds just wait, and touch nothing.
    const cash = E.landPrice(s, 0, 'outskirts');
    E.advance(s, 100);
    expect(E.surveyFinds(s).length).toBe(2);
    expect(s.plots ?? []).toEqual([]);
    expect(s.listed ?? []).toEqual([]);
    expect(E.landPrice(s, 0, 'outskirts')).toBe(cash);
    expect(E.reviewSurvey(s)).toBeNull();
    expect(E.surveyLand(s, 1, 'F1')).toBeNull();
    expect(E.surveyLand(s, 1, 'F1')).toMatch(/under way/);
    sound(s);
  });
  it('hold their fee as an asset; two of five taken carry their part, three passed on become an expense', () => {
    for (const id of ['M1', 'F1'] as ProductId[]) {
      const s = rich(2), cash = s.ledger.cash, assets = E.totalAssets(s.ledger), worth = E.founderNetWorth(s);
      s.surveyLimit = 5;
      const cost = E.surveyQuote(s, 0, id, 5).cost;
      E.surveyLand(s, 0, id, 5);
      expect([cash - s.ledger.cash, s.ledger.surveys, s.ledger.sga, s.tax.ytdPretax]).toEqual([cost, cost, 0, 0]);
      expect(E.totalAssets(s.ledger)).toBe(assets); expect(E.founderNetWorth(s)).toBe(worth);
      for (const x of s.surveys!) expect(Math.abs(x.fee! - cost / 5)).toBeLessThan(5);
      sound(s);
      E.advance(s, LAND.surveyWeeks);
      const before = { ...s.ledger }, pre = s.tax.ytdPretax, [a, b, ...rest] = s.surveys!;
      const pay = E.reviewCost(s, [{ id: a.id, tenure: 'buy' }, { id: b.id, tenure: 'buy' }]);
      expect(E.reviewSurvey(s, [{ id: a.id, tenure: 'buy' }, { id: b.id, tenure: 'buy' }])).toBeNull();
      const off = total(rest.map((x) => x.fee ?? 0));
      expect(off).toBe(0); // written off and gone
      const lost = s.ledger.sga - before.sga;
      expect(lost).toBe(cost - s.ledger.surveys);
      expect(s.tax.ytdPretax - pre).toBe(-lost);
      expect(before.cash - s.ledger.cash).toBe(pay);
      expect(s.listed!.map((x) => x.grade)).toEqual(rest.map((x) => x.grade));
      expect(s.plots!.length).toBe(2);
      sound(s);
      // Built on, the fee sits with the deposit of a mine or the land of a farm.
      const fee = s.plots![0].find!.fee!, landCost = s.plots![0].cost;
      E.build(s, id, undefined, { plotId: s.plots![0].id });
      const f = s.facilities[0];
      if (id === 'M1') expect(f.depositCost).toBe(E.prospectCost(f) + fee); else expect(f.land!.cost).toBe(landCost + fee);
      expect(s.ledger.ppe).toBe(f.book);
      expect(s.ledger.surveys).toBe(s.plots![0].find!.fee);
      sound(s);
      // Giving the other plot back writes its part off.
      const other = s.plots![0].find!.fee!, sga = s.ledger.sga;
      E.sellPlot(s, s.plots![0].id);
      expect([s.ledger.sga - sga, s.ledger.surveys]).toEqual([other, 0]);
      sound(s);
    }
  });
  it('write a mine\'s survey fee down as it is dug, put a farm\'s into the building where the land is rented, and end with the company', () => {
    const s = rich(2);
    round(s, 'M1'); E.reviewSurvey(s, [{ id: 1, tenure: 'rent' }]);
    expect(s.plots![0].rented).toBeGreaterThan(0);
    E.build(s, 'M1', undefined, { plotId: 1 });
    const f = s.facilities[0];
    f.machineWant = E.normalMachines('M1', 1);
    E.advance(s, 30);
    const due = (f.depositCost! * (f.reserve0! - f.reserve!)) / f.reserve0!;
    expect(due).toBeGreaterThan(0);
    expect(s.ledger.depreciation).toBeGreaterThan(Math.floor(due));
    round(s, 'F1'); E.reviewSurvey(s, [{ id: 2, tenure: 'rent' }]);
    const fee = s.plots![0].find!.fee!, land = s.ledger.land, ppe = s.ledger.ppe;
    E.build(s, 'F1', undefined, { plotId: s.plots![0].id });
    expect(s.ledger.land).toBe(land);
    expect(s.ledger.ppe - ppe).toBe(s.facilities[1].book); expect(s.facilities[1].book).toBeGreaterThan(fee);
    sound(s);
    round(s, 'F1', 3);
    expect(s.ledger.surveys).toBeGreaterThan(0);
    expect(E.resetCompany(s)).toBeNull();
    expect(s.surveys).toEqual([]);
    sound(s);
  });
  it('take all the finds asked for or none', () => {
    const s = rich(2);
    round(s, 'F1', 3);
    const spare = s.ledger.cash - 1000_00;
    s.ledger.cash -= spare; s.ledger.dividends += spare; s.cf.financing -= spare;
    const before = JSON.stringify([s.ledger, s.surveys]);
    expect(E.reviewSurvey(s, [1, 2, 3].map((id) => ({ id, tenure: 'buy' as const })))).toMatch(/Not enough/);
    expect(E.reviewSurvey(s, [{ id: 9, tenure: 'buy' }])).toMatch(/No such/);
    expect(E.reviewSurvey(s, [{ id: 1, tenure: 'buy' }, { id: 1, tenure: 'buy' }])).toMatch(/No such/);
    expect(JSON.stringify([s.ledger, s.surveys])).toBe(before);
  });
  it('put a plot taken under the use-it rule, bought or rented', () => {
    for (const tenure of ['buy', 'rent'] as const) {
      const s = rich(2);
      round(s, 'M1');
      expect(E.reviewSurvey(s, [{ id: 1, tenure }])).toBeNull();
      expect(s.plots![0].rented > 0).toBe(tenure === 'rent');
      E.advance(s, 1);
      if (tenure === 'buy') expect(s.ledger.propertyTax).toBeGreaterThan(0); else expect(s.ledger.rent).toBeGreaterThan(0);
      E.advance(s, LAND.idleWeeks - 2);
      expect(s.plots!.length).toBe(1);
      E.advance(s, 1);
      expect(s.plots).toEqual([]);
      expect([s.ledger.land, s.ledger.surveys]).toEqual([0, 0]);
      sound(s);
    }
  });
  it('are released to the public list when the company is frozen', () => {
    const s = rich(2);
    round(s, 'M1', 3);
    const grades = s.surveys!.map((x) => x.grade), fees = s.ledger.surveys, sga = s.ledger.sga;
    s.frozen = true;
    E.advance(s, 1);
    expect(s.surveys).toEqual([]);
    expect(s.listed!.map((x) => x.grade)).toEqual(grades);
    expect(s.ledger.surveys).toBe(0);
    expect(s.ledger.sga - sga).toBeGreaterThanOrEqual(fees);
    sound(s);
    // One still under way is released when it comes in.
    s.frozen = false;
    E.surveyLand(s, 0, 'F1'); s.frozen = true;
    E.advance(s, LAND.surveyWeeks);
    expect(s.listed!.length).toBe(4);
    sound(s);
  });
  it('are never dearer than putting buildings up to look at the ground and selling them', () => {
    for (const id of ['M1', 'F1', 'R2'] as ProductId[]) for (const tenure of ['buy', 'rent'] as const) {
      const s = rich(1, false, 6), cash = s.ledger.cash;
      E.build(s, id, 1, { tenure });
      E.divest(s, s.facilities[0].id);
      // Even the fifth plot of a round costs no more.
      expect(cash - s.ledger.cash).toBeGreaterThan(E.surveyCost(id, 5) - E.surveyCost(id, 4));
      sound(s);
    }
    const s = rich(1);
    E.build(s, 'F1', 0); const f = s.facilities[0], owed = E.searchOwed(s, f);
    expect(owed).toBe(E.surveyCost('F1'));
    E.advance(s, LAND.unsurveyedWeeks);
    expect(E.searchOwed(s, f)).toBe(0);
  });
});

describe('the public list', () => {
  /** Another company's finds, as if it had passed them on. */
  const strangers = (s: GameState, n: number): void => { for (let i = 0; i < n; i++) E.listFind(s, { city: 1, recipe: 'M1', grade: 0.5 + i / 10, reserve: 1_000_000 + i }); };
  it('sells what others passed on at the normal land price, for a quarter', () => {
    const s = rich(3);
    strangers(s, 3);
    const lot = E.quoteLand(s, 1, 'outskirts', landUnits('M1', 1)), cash = s.ledger.cash;
    expect(E.takeListed(s, 3, 'buy')).toBeNull();
    expect(cash - s.ledger.cash).toBe(lot.cost);
    expect(s.plots![0].find).toEqual({ recipe: 'M1', grade: 0.7, reserve: 1_000_002 });
    expect(E.takeListed(s, 3, 'buy')).toMatch(/No longer/);
    expect(E.takeListed(s, 2, 'rent')).toBeNull();
    expect(s.plots![1].rented).toBeGreaterThan(0);
    sound(s);
    // The founder's next company finds the list as it was, and so does a save.
    expect(E.resetCompany(s)).toBeNull();
    expect(s.listed!.length).toBe(1);
    const back = E.upgradeSave(JSON.parse(JSON.stringify(E.packState(s))) as GameState);
    expect(back.listed).toEqual(s.listed);
    E.advance(s, LAND.listWeeks - 1);
    expect(s.listed!.length).toBe(1);
    E.advance(s, 1);
    expect(s.listed).toEqual([]);
  });
  it('sells the surveyor its own find back on the same terms as anyone', () => {
    const s = rich(3);
    round(s, 'F1'); const grade = s.surveys![0].grade;
    E.reviewSurvey(s);
    const lost = s.ledger.sga, lot = E.quoteLand(s, 0, 'outskirts', landUnits('F1', 1)), cash = s.ledger.cash;
    expect(E.takeListed(s, s.listed![0].id)).toBeNull();
    expect(cash - s.ledger.cash).toBe(lot.cost);
    expect(s.ledger.sga).toBe(lost);
    expect(s.plots![0].find).toEqual({ recipe: 'F1', grade });
    sound(s);
  });
  it('moves a plot between two companies at the price asked, with its find, its fee and its clock', () => {
    const seller = rich(3), buyer = rich(3);
    round(seller, 'M1'); E.advance(buyer, LAND.surveyWeeks);
    E.reviewSurvey(seller, [{ id: 1, tenure: 'buy' }]);
    E.advance(seller, 10); E.advance(buyer, 10);
    const p = seller.plots![0], paid = p.cost, fee = p.find!.fee!, find = { recipe: p.find!.recipe, grade: p.find!.grade, reserve: p.find!.reserve };
    expect(E.buyFromCompany(buyer, seller, p.id)).toMatch(/No longer/);
    for (const bad of [0, -5, NaN, 1.5]) expect(E.askForPlot(seller, p.id, bad)).toMatch(/^Enter a (price|number)$/);
    const ask = paid + fee + 12_345_67;
    expect(E.askForPlot(seller, p.id, ask)).toBeNull();
    expect(E.plotsForSale([buyer, seller])).toEqual([{ seller, plot: p }]);
    expect(E.buyFromCompany(seller, seller, p.id)).toMatch(/already yours/);
    const was = [seller.ledger.cash, buyer.ledger.cash], pre = seller.tax.ytdPretax, loss = seller.ledger.disposal;
    expect(E.buyFromCompany(buyer, seller, p.id)).toBeNull();
    expect([seller.ledger.cash - was[0], was[1] - buyer.ledger.cash]).toEqual([ask, ask]);
    expect(seller.tax.ytdPretax - pre).toBe(12_345_67);
    expect(loss - seller.ledger.disposal).toBe(12_345_67);
    expect(seller.plots).toEqual([]);
    const got = buyer.plots![0];
    expect(got).toMatchObject({ cost: ask, since: p.since, find });
    expect(got.ask).toBeUndefined();
    expect(got.find!.fee).toBeUndefined();
    sound(seller); sound(buyer);
    // The year runs on: passed back and forth, the land still returns to the city on the same day.
    E.askForPlot(buyer, got.id, ask); expect(E.buyFromCompany(seller, buyer, got.id)).toBeNull();
    expect(seller.plots![0].since).toBe(p.since);
    E.advance(seller, p.since + LAND.idleWeeks - seller.tick);
    expect(seller.plots).toEqual([]);
    sound(seller);
  });
  it('is not sold back for less to the company it came from; anyone else buys at any price', () => {
    const a = E.newGame(3, { cities: 6, personalCash: 90_000_000_00, injection: 80_000_000_00 });
    const [b, c, d] = a.rivals!.slice().sort((x, y) => y.ledger.cash - x.ledger.cash), P = 100_000_00;
    expect(new Set(E.companiesOf(a).map(E.keyOf)).size).toBe(E.companiesOf(a).length); // the names tell companies apart
    const saved = (): GameState => { const g = JSON.parse(JSON.stringify(E.packState(a))) as GameState; E.linkRealm(g); E.linkWorld(g); return g; };
    const twin = (g: GameState, r: GameState): GameState => g.rivals!.find((x) => E.keyOf(x) === E.keyOf(r))!;
    const sell = (from: GameState, to: GameState, price: number): string | null => { const id = from.plots!.at(-1)!.id; E.askForPlot(from, id, price); return E.buyFromCompany(to, from, id); };
    E.buyPlot(a, 0, 'outskirts', 50);
    expect(sell(a, b, P)).toBeNull();
    expect(b.plots!.at(-1)).toMatchObject({ from: E.keyOf(a), paid: P, cost: P });
    const books = (): string => JSON.stringify([a.ledger, b.ledger, a.plots, a.tax]), before = books();
    expect(sell(b, a, 90_000_00)).toMatch(/cannot be bought back for less/);
    expect(books()).toBe(before);
    // The screen says the same from a save, and a third company may buy at that price.
    const g = saved(), [o] = E.landView(g, 0).offers;
    // A trial copy of a computer-run company still knows its world.
    const h = saved(), run = twin(h, c);
    run.surveys = [{ id: 1, city: 0, recipe: 'M1', ticksLeft: 0, fee: 0, grade: 0.8, reserve: 1_000_000 }];
    expect(E.reviewPreview(run, [{ id: 1, tenure: 'buy' }]).refusal).toBeNull();
    expect(E.offerRefusal(g, o.id)).toMatch(/cannot be bought back for less/);
    expect(E.buyOffer(twin(g, d), o.id)).toBeNull();
    // At the price it was sold for, or more, it can go back.
    for (const price of [P, P + 1]) { const h = saved(), theirs = twin(h, b).plots!.at(-1)!; E.askForPlot(twin(h, b), theirs.id, price); expect(E.offerRefusal(h, theirs.offerId!)).toBeNull(); expect(E.buyOffer(h, theirs.offerId!)).toBeNull(); }
    // Only the seller right before the present owner is held to it.
    expect(sell(b, c, 95_000_00)).toBeNull();
    expect(sell(c, b, 94_000_00)).toMatch(/cannot be bought back for less/);
    expect(sell(c, a, 50_000_00)).toBeNull();
    expect(a.plots!.at(-1)).toMatchObject({ from: E.keyOf(c), paid: 50_000_00 });
    for (const x of [a, b, c]) E.assertBalanced(x.ledger);
  });
  it('is booked at the price paid and taxed on that or its value, whichever is higher, while loans and market value go by the district', () => {
    const seller = rich(3), buyer = rich(3);
    E.buyPlot(seller, 0, 'outskirts', 100);
    const cost = seller.plots![0].cost, price = cost * 5;
    E.askForPlot(seller, 1, price);
    expect(E.buyFromCompany(buyer, seller, 1)).toBeNull();
    const p = buyer.plots![0], worth = E.landValue(buyer, 0, p), tax = Math.round((price * K.propertyTaxRate) / K.ticksPerYear) + Math.round(price * LAND.holdingTax);
    expect([buyer.ledger.land, p.cost]).toEqual([price, price]);
    expect(worth).toBeLessThan(cost * 1.5);
    const lent = E.creditAssets(buyer);
    p.cost = p.paid = 1; // what was paid makes no difference to a lender
    expect(E.creditAssets(buyer)).toBe(lent);
    p.cost = p.paid = price;
    expect(E.landView(buyer, 0).holdings[0]).toMatchObject({ worth, tax });
    E.advance(buyer, 1);
    expect(buyer.ledger.propertyTax).toBe(tax);
    sound(buyer);
    // Sold for a dollar, land is taxed for standing idle as if the city had sold it.
    const cheap = rich(3), from = rich(3);
    E.buyPlot(from, 0, 'outskirts', 100);
    E.askForPlot(from, 1, 1_00);
    expect(E.buyFromCompany(cheap, from, 1)).toBeNull();
    const q = cheap.plots![0], market = Math.round(E.landValue(cheap, 0, q) * LAND.holdingTax);
    expect(q.paid).toBe(1_00);
    expect(market).toBeGreaterThan(0);
    expect(E.idleTax(cheap, q)).toBe(market);
    expect(E.idleTax(cheap, { ...q, paid: undefined })).toBe(market);
    E.advance(cheap, 1);
    expect(cheap.ledger.propertyTax).toBe(market);
    sound(cheap);
  });
  it('takes no rented land and no buyer without the money', () => {
    const s = rich(3), poor = E.newGame(3, { personalCash: 100, injection: 100, rivals: false });
    E.buyPlot(s, 0, 'outskirts', 10, 'rent'); E.buyPlot(s, 0, 'outskirts', 10, 'buy');
    expect(E.askForPlot(s, 1, 100_00)).toMatch(/Rented/);
    expect(E.askForPlot(s, 2, 1_000_000_00)).toBeNull();
    const before = JSON.stringify([s.ledger, poor.ledger]);
    expect(E.buyFromCompany(poor, s, 2)).toMatch(/Not enough/);
    expect(JSON.stringify([s.ledger, poor.ledger])).toBe(before);
    expect(E.askForPlot(s, 2, null)).toBeNull();
    expect(E.plotsForSale([s])).toEqual([]);
  });
});

describe('what there is to find', () => {
  const T = 20_000, us = Array.from({ length: T }, (_, i) => (i + 0.5) / T), mean = (f: (u: number) => number): number => total(us.map(f)) / T;
  it('averages what is set, in calm times and under strain, and a very good find stays possible', () => {
    const s = rich(6);
    let size = Infinity, grade = Infinity, odds = Infinity;
    for (const times of [1, 1.5, 3, 100]) {
      strain(s, 'M1', times);
      const q = E.surveyQuote(s, 0, 'M1');
      expect(mean((u) => E.findSize(s, 'M1', u))).toBeCloseTo(q.size, 3);
      expect(mean((u) => E.findGrade(s, 'M1', u))).toBeCloseTo(q.average, 3);
      expect(q.size).toBeLessThan(size); expect(q.average).toBeLessThan(grade); expect(q.bigOdds).toBeLessThan(odds);
      size = q.size; grade = q.average; odds = q.bigOdds;
      expect(size).toBeGreaterThanOrEqual(LAND.findLow); expect(grade).toBeGreaterThanOrEqual(LAND.gradeLow);
      // Any throw stays inside the valid range; the luckiest still finds the best there is.
      expect(E.findSize(s, 'M1', 0)).toBeGreaterThan(0);
      expect(E.findSize(s, 'M1', 1 - 1e-9)).toBeCloseTo(LAND.bigFind[1], 3);
      expect(E.findGrade(s, 'M1', 0)).toBe(LAND.gradeWorst);
      expect(E.findGrade(s, 'M1', 1 - 1e-9)).toBeCloseTo(1, 3);
      expect(mean((u) => (E.findSize(s, 'M1', u) >= LAND.bigFind[0] ? 1 : 0))).toBeCloseTo(q.bigOdds, 3);
    }
    // It follows one mineral over the whole realm, not its neighbors.
    expect(E.averageFind(s, 'M2')).toBe(1);
    expect(E.surveyQuote(s, 1, 'M1').size).toBe(size);
  });
  it('gets poorer with every search and with digging beyond the need, and recovers', () => {
    const s = rich(6);
    strain(s, 'M1', 1);
    E.surveyLand(s, 0, 'M1', 3);
    const a = E.averageFind(s, 'M1');
    expect(a).toBeLessThan(1);
    E.countDug(s, 'M1', s.ground!.M1!.need);
    expect(E.averageFind(s, 'M1')).toBeLessThan(a - 0.1);
    // A new deposit costs a computer-run mine more while finds are small.
    const dear = E.estimate(s, 'M1', 1, 100, true, 0, 0).maintenance;
    E.advance(s, 150);
    expect(E.averageFind(s, 'M1')).toBe(1);
    expect(E.estimate(s, 'M1', 1, 100, true, 0, 0).maintenance).toBeLessThan(dear);
  });
  it('counts what the player and the computer-run mines dig, and their searches', () => {
    const s = rich(4), g = s.ground!.M1!, was = g.taken;
    E.build(s, 'M1', 2);
    const search = Math.round(LAND.searchWeeks * tunedRecipes().M1.capacityMilli);
    expect(g.taken - was).toBe(search);
    s.facilities[0].machineWant = E.normalMachines('M1', 1);
    E.advance(s, K.buildTicks + 3);
    const f = s.facilities[0], before = g.taken, left = f.reserve!;
    E.advance(s, 1);
    expect(left - f.reserve!).toBeGreaterThan(0);
    expect(Math.abs(g.taken - (before + left - f.reserve!) * (1 - 1 / LAND.findPeriod))).toBeLessThanOrEqual(1);
    expect(E.prospect(s, f.id)).toBeNull();
    expect(f.prospect!.reserve).toBeGreaterThan(0);
    const r = E.newGame(4);
    let made = 0, sum = r.ground!.M1!.taken;
    for (let i = 0; i < 4; i++) { E.advance(r, 1); const week = total(r.rivals!.map((c) => c.flows.M1?.produced ?? 0)); made += week; sum = (sum + week) * (1 - 1 / LAND.findPeriod); }
    expect(made).toBeGreaterThan(0);
    expect(r.ground!.M1!.taken).toBeGreaterThanOrEqual(sum - 5);
    // The record is the realm's: saved once, with the player.
    expect(r.rivals![0].ground).toBe(r.ground);
    expect(E.packState(r).rivals![0].ground).toBeUndefined();
  });
  it('sends the crew of an exhausted mine home, the player\'s and a computer-run one\'s alike, and has them back with a new deposit', () => {
    const s = rich(4);
    E.build(s, 'M1', 0);
    const f = s.facilities[0];
    f.machineWant = E.normalMachines('M1', 1);
    E.advance(s, K.buildTicks + 4);
    const jobs = (): number => total(s.econ![0].companyJobs), crew = E.headcount(f);
    expect(crew).toBeGreaterThan(0); expect(jobs()).toBeCloseTo(crew, 6);
    f.reserve = 0;
    E.advance(s, 1);
    expect([E.headcount(f), E.weeklyWages(f), jobs()]).toEqual([0, 0, 0]);
    expect(E.prospect(s, f.id)).toBeNull();
    E.advance(s, K.prospectTicks + 1);
    expect(E.headcount(f)).toBeCloseTo(crew, 6);
    const r = E.newGame(4), owner = r.rivals!.find((c) => c.facilities.some((x) => x.recipe === 'M1' && x.count! > 5))!, block = owner.facilities.find((x) => x.recipe === 'M1' && x.count! > 5)!;
    E.advance(r, 1);
    // It has no money to search with: it stops, closes sites and employs nobody.
    const n = block.count!, spare = owner.ledger.cash;
    owner.ledger.cash -= spare; owner.ledger.dividends += spare; owner.cf.financing -= spare;
    block.reserve = 0; delete block.prospect;
    E.refreshEconomy(r, false);
    expect(E.headcount(block)).toBe(0);
    expect(n).toBeGreaterThan(5);
  });
});

describe('the realm with changing finds and moving people', () => {
  it('keeps every mineral coming for twenty years at a steady strain, with every person kept and nobody refinanced', () => {
    const s = E.newGame(2, { cities: 6 });
    const realm = (): number => total(s.cities!.map((c) => total(c.people)));
    const all = realm(), wages = s.econ!.map((e) => [...e.wage]), spread: number[] = [], made: number[] = [];
    for (let i = 1; i <= 960; i++) {
      E.advance(s, 1);
      expect(realm()).toBe(all);
      s.econ!.forEach((e, c) => e.wage.forEach((w, k) => { expect(w / wages[c][k]).toBeGreaterThan(0.7); expect(w / wages[c][k]).toBeLessThan(1.6); }));
      if (i % 480 === 0) {
        const w = s.econ!.map((e, c) => e.wage[0] / wages[c][0]);
        spread.push(Math.max(...w) / Math.min(...w));
        made.push(total(E.ORES.map((id) => (total(s.rivals!.map((r) => r.flows[id]?.produced ?? 0)) / s.ground![id]!.open))));
        for (const id of E.ORES) { expect(total(s.rivals!.map((r) => r.flows[id]?.produced ?? 0))).toBeGreaterThan(0); expect(E.averageFind(s, id)).toBeGreaterThan(0.8); }
      }
    }
    // Wages in the cities do not drift apart, and as much is dug in year twenty as in year ten.
    expect(spread[1]).toBeLessThan(Math.max(1.2, spread[0] * 1.1));
    expect(made[1]).toBeGreaterThan(made[0] * 0.8);
    s.cities!.forEach((c) => expect(total(c.people)).toBeGreaterThan(0));
    for (const c of E.companiesOf(s)) { E.assertBalanced(c.ledger); for (const v of Object.values(c.ledger)) expect(Number.isFinite(v)).toBe(true); }
    expect(total(s.rivals!.map((r) => r.ai!.rescues ?? 0))).toBe(0);
  }, 240_000);
  it('comes out the same twice, and an old save is brought up to date and plays on', () => {
    const run = () => { const s = E.newGame(9, { cities: 6 }); E.surveyLand(s, 0, 'F1', 2); E.advance(s, 30); return s; };
    const a = run();
    expect(JSON.stringify(E.packState(a))).toBe(JSON.stringify(E.packState(run())));
    // As saved before: a stock of ore in every city, no record of digging, surveys paid as an expense and on offer until a date.
    const old = JSON.parse(JSON.stringify(E.packState(a))) as GameState;
    for (const c of old.cities!) { (c as { ore?: unknown }).ore = { M1: { size: 5, left: 3 } }; delete c.moved; }
    delete old.ground; delete old.usualIdle; delete old.listed;
    const held = old.ledger.surveys;
    old.ledger.sga += held; old.ledger.surveys = 0;
    for (const c of [old, ...old.rivals!]) { delete (c.ledger as Partial<typeof c.ledger>).surveys; for (const h of c.history) delete (h.ledger as Partial<typeof h.ledger>).surveys; }
    old.surveys = [{ id: 1, city: 0, recipe: 'F1', ticksLeft: 0, expires: 40, grade: 0.6 }, { id: 2, city: 1, recipe: 'M1', ticksLeft: 2, grade: 0.8, reserve: 1_000_000 }] as unknown as GameState['surveys'];
    old.schema = 3;
    E.upgradeSave(old);
    for (const c of old.cities!) expect('ore' in c).toBe(false);
    for (const id of E.ORES) expect(E.averageFind(old, id)).toBe(1);
    const again = JSON.stringify(old);
    expect(JSON.stringify(E.upgradeSave(old))).toBe(again);
    E.advance(old, 12);
    expect(E.surveyFinds(old).length).toBe(2);
    expect(E.reviewSurvey(old, [{ id: 2, tenure: 'rent' }])).toBeNull();
    expect([old.ledger.surveys, old.listed!.length]).toEqual([0, 1]);
    sound(old);
  }, 60_000);
});
