/**
 * Can two players draw restart grants by passing money to each other? Usage: node scripts/grant-study.ts [land] [week] [wipe] [wait] [second] [tax] [exit] [sell] [goods] [bonds] [shares] [solo] [honest] [curve] [steady] [reinvest] [buyin] [unpaid]
 * A report only: it changes no rule. A is the player who resets, B the friend (or second account) who receives. Both start as anyone who joins does, unless a part says otherwise (money or a listing set up by hand),
 * and everything they do goes through the orders a player can send. Wealth is the founder's money, holdings and company at book value, taxes owed taken off (`founderNetWorth`).
 */
import { K } from '../src/data/constants.ts';
import { F, SHARE } from '../src/data/finance.ts';
import { LAND } from '../src/data/land.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { resolveWeek } from '../src/server/tick/resolve.ts';
import { ORDER_TYPES, applyOrder, carryOut } from '../src/server/orders/registry.ts';
import type { Args } from '../src/server/orders/registry.ts';

const usd = (c: number): string => (c < 0 ? '-' : '') + '$' + Math.abs(Math.round(c / 100)).toLocaleString('en-US');
const START = K.startingPersonalCash, MONTH = 120; // ticks in thirty real days
const wealth = (...cs: GameState[]): number => cs.reduce((a, c) => a + E.founderNetWorth(c), 0);
const wanted = (part: string): boolean => process.argv.length < 3 || process.argv.includes(part);
/** One order, refused or not as the server would. Trades in shares and bonds happen at once, the rest in the week. */
const tryOrder = (c: GameState, type: string, args: Args = {}): string | null => (ORDER_TYPES[type].when === 'immediate' ? carryOut(ORDER_TYPES[type], c, args) : applyOrder(c, { type, args }));
/** All the cash goes to the owners, less what the company has to keep for its taxes. Says what was refused. */
const payAll = (c: GameState): void => { const r = tryOrder(c, 'payDividend', { amount: c.ledger.cash }); if (r) { console.log(`    paying out all the cash is refused: ${r}`); order(c, 'payDividend', { amount: E.dividendPreview(c, 0).most }); } };
const order = (c: GameState, type: string, args: Args = {}): void => { const r = tryOrder(c, type, args); if (r) throw new Error(`${type}: ${r}`); };
const week = (s: GameState, n = 1): void => { for (let i = 0; i < n; i++) { E.advanceTick(s); E.assertSound(s); } };
function pair(): { s: GameState; a: GameState; b: GameState } {
  const s = E.newWorld(7);
  order(s, 'renameCompany', { name: 'Ash' });
  week(s, 2);
  const r = E.joinWorld(s, { name: 'Birch' });
  if (typeof r === 'string') throw new Error(r);
  week(s, 2);
  const [a, b] = E.humansOf(s);
  return { s, a, b };
}
const granted = (s: GameState): number => E.worldOf(s).gov?.grantsPaid ?? 0;
/** All of a founder's own cash goes into the company. */
const allIn = (c: GameState): void => { if (c.personal.cash > 0) order(c, 'inject', { amount: c.personal.cash }); };
/** B buys the smallest plots there are and asks `price` for each. They are on the public list from the next week. */
function list(b: GameState, n: number, price: number): string[] {
  const ids: string[] = [];
  for (let i = 0; i < n; i++) {
    order(b, 'buyPlot', { city: 0, district: 'outskirts', units: LAND.minUnits });
    const p = b.plots!.at(-1)!;
    order(b, 'askForPlot', { id: p.id, price });
    ids.push(String(p.offerId));
  }
  return ids;
}
const say = (what: string, gain: number, ticks: number, more = ''): void => console.log(`  ${what}: pair gains ${usd(gain)} in ${ticks} ticks${more}`);

if (wanted('land')) {
  console.log('\n== land: B asks $700,000 for a tiny plot, A buys it and resets, one reset a week');
  const idle = pair(); allIn(idle.a); allIn(idle.b); week(idle.s, 13);
  const plain = pair(); allIn(plain.a); allIn(plain.b);
  for (let i = 0; i < 12; i++) { order(plain.a, 'resetCompany'); week(plain.s); }
  week(plain.s);
  const { s, a, b } = pair(); allIn(a); allIn(b);
  const offers = list(b, 12, START);
  week(s);
  for (const [i, id] of offers.entries()) {
    tryOrder(a, 'buyOffer', { id }); order(a, 'resetCompany'); week(s); // refused when the last grant was too small for the price
    if (i < 2 || i === 11) console.log(`  after cycle ${i + 1}: A ${usd(wealth(a))}, B ${usd(wealth(b))} (cash ${usd(b.ledger.cash)}, tax owed ${usd(-b.ledger.taxesPayable - b.ledger.taxesDuePriorYear)}), grants paid ${usd(granted(s))}`);
  }
  const gain = wealth(a, b) - wealth(idle.a, idle.b);
  console.log(`  without the trick: both idle ${usd(wealth(idle.a, idle.b))}; A resets 12 times and passes nothing ${usd(wealth(plain.a, plain.b))}, grants paid ${usd(granted(plain.s))}`);
  say('with it', gain, 13, `, ${usd(gain / 12)} a cycle`);
}

if (wanted('week')) {
  console.log('\n== week: many cycles in one week, through the server\'s own resolver');
  const { s, a, b } = pair(); allIn(a); allIn(b);
  const ids = list(b, 20, START);
  week(s);
  const before = wealth(a, b), list2 = ids.flatMap((id) => [{ type: 'buyOffer', args: { id } }, { type: 'resetCompany', args: {} }]);
  const packed = JSON.stringify(E.packState(s));
  const load = async (): Promise<never> => { const w = JSON.parse(packed) as GameState; E.linkRealm(w); return { state: w, saved: {} } as never; };
  const r = await resolveWeek(load, list2.map((o, i) => ({ ...o, seq: i + 1, companyId: a.id, source: 'player' })) as never, ORDER_TYPES);
  if (!r.ok) throw new Error(r.error);
  const [a2, b2] = E.humansOf(r.state);
  say(`20 cycles, ${r.applied.length} orders taken and ${r.rejected.length} refused`, wealth(a2, b2) - before, 1, `; B holds ${usd(b2.ledger.cash)}, owes ${usd(-b2.ledger.taxesPayable)} of tax`);
}

/** What a page would tell this player who wants to start over now. */
const wipeNow = (c: GameState): string => { const p = E.wipePreview(c); return p.refusal ?? `allowed, grant ${usd(p.grant)}`; };
if (wanted('wipe')) {
  console.log('\n== wipe: A hands all it has to B for a tiny plot and wipes the account, which needs the full start');
  const { s, a, b } = pair(); allIn(a); allIn(b);
  const [id] = list(b, 1, START);
  week(s);
  const before = wealth(a, b);
  order(a, 'buyOffer', { id }); order(a, 'wipeAccount', { confirmName: E.nameOf(a) }); week(s);
  say('one wipe', wealth(a, b) - before, 2);
  allIn(a); console.log(`  a second wipe the week after: ${tryOrder(a, 'wipeAccount', { confirmName: E.nameOf(a) })}`);
  week(s, K.wipeEveryTicks - 2); const [next] = list(b, 1, Math.floor(a.ledger.cash * 0.995)); week(s); // listed anew: the city takes idle land back after a year
  const idle = wealth(a, b); order(a, 'buyOffer', { id: next }); console.log(`  ${K.wipeEveryTicks} ticks after the first: ${wipeNow(a)}`); order(a, 'wipeAccount', { confirmName: E.nameOf(a) }); week(s);
  say('the next one, as soon as allowed', wealth(a, b) - idle, K.wipeEveryTicks, `, tax bill of B ${usd(-b.ledger.taxesPayable - b.ledger.taxesDuePriorYear)}`);
  console.log('  after resets have emptied the reserve, with all the cash handed over each time:');
  for (const resets of [1, 2, 3]) {
    const w = pair(); allIn(w.a); allIn(w.b);
    for (let i = 0; i < resets; i++) { const [x] = list(w.b, 1, Math.floor(w.a.ledger.cash * 0.995)); week(w.s); tryOrder(w.a, 'buyOffer', { id: x }); order(w.a, 'resetCompany'); allIn(w.a); }
    const [x] = list(w.b, 1, Math.max(1_00, Math.floor(w.a.ledger.cash * 0.995))); week(w.s); tryOrder(w.a, 'buyOffer', { id: x });
    console.log(`    ${resets}: ${wipeNow(w.a)}`);
  }
  // Sixteen months of it. 'reset first' resets every month and wipes instead whenever that is allowed; 'wipe only' waits for the wipe.
  const weeks = 16 * MONTH, early = 2 * MONTH;
  for (const [name, every, resets] of [['wipe only', 1, false], ['wipes and a reset every 30 days', MONTH, true], ['wipes and a reset every 2 ticks', 2, true], ['wipes and a reset every 90 days', 3 * MONTH, true], ['resets only, every 30 days', MONTH, null]] as const) {
    const idle = pair(), w = pair(), gains: number[] = []; let wipes = 0, closes = 0;
    for (const c of [idle.a, idle.b, w.a, w.b]) allIn(c);
    for (let i = 0; i < weeks; i++) {
      const due = i === 0 || (i + 1) % every === 0, can = resets !== null && due && (() => { const c = E.trialWorld(w.a); c.ledger.cash = 1; return E.wipePreview(c).wait <= 1; })();
      const act = due && (can || resets !== false), offer = act && w.a.ledger.cash >= 5_000_00 ? list(w.b, 1, Math.floor(w.a.ledger.cash * 0.995))[0] : null;
      week(w.s); week(idle.s);
      if (act) {
        if (offer) tryOrder(w.a, 'buyOffer', { id: offer });
        if (can && tryOrder(w.a, 'wipeAccount', { confirmName: E.nameOf(w.a) }) === null) wipes++; else if (resets !== false) { order(w.a, 'resetCompany'); closes++; }
        allIn(w.a);
      }
      if (i + 1 === early || i + 1 === weeks / 2 || i + 1 === weeks) gains.push(wealth(w.a, w.b) - wealth(idle.a, idle.b));
    }
    console.log(`  ${name}: ${wipes} wipes, ${closes} resets; pair gains ${usd(gains[0])} in the first 60 days, then ${usd(((gains[2] - gains[1]) * MONTH) / (weeks / 2))} a month in the second half of ${weeks / 4} days`);
  }
}

if (wanted('wait')) {
  console.log('\n== wait: how long an honest player may have to wait before they can start over, in real days. Worked out with the engine\'s own reserve');
  const x = (): GameState => ({ account: { wipes: 0 }, tick: 0 }) as GameState, days = (ticks: number): string => `${(ticks / 4).toFixed(1)} days`;
  for (const [what, at] of [['one full grant', [0]], ['two in a row, the second 30 days later', [0, MONTH]], ['grants at day 0, 30 and 60', [0, MONTH, 2 * MONTH]], ['full grants each time the reserve is full', [0, 120, 240, 360, 480, 600]], ['three on one day', [0, 0, 0]]] as const) {
    const s = x(); for (const tick of at) { s.tick = tick; E.drawGrant(s, START); }
    console.log(`  after ${what}: ${[0, 0.25, 0.5, 0.75].map((part) => `${days(E.grantWait(s, 0, START * (1 - part)))} giving up ${part * 100}% of the start`).join(', ')}`);
  }
  // The longest of all: every way to draw all there is up to seven times, a week to forty weeks apart.
  let worst = { n: 0, how: '' };
  const go = (s: GameState, gaps: number[]): void => {
    const n = E.grantWait(s, 0, START); if (n > worst.n) worst = { n, how: `all drawn at ticks ${gaps.reduce((a, g) => [...a, a.at(-1)! + g], [0]).join(', ')}` };
    if (gaps.length === 6) return;
    for (const g of [1, 10, 20, 40, 60, 80, 100, 120, 140, 160, 200, 240]) { const t = { ...s, tick: s.tick + g, account: structuredClone(s.account) } as GameState; E.drawGrant(t, START); go(t, [...gaps, g]); }
  };
  const s = x(); E.drawGrant(s, START); go(s, []);
  console.log(`  the longest found: ${days(worst.n)} (${worst.how})`);
}

if (wanted('second')) {
  console.log('\n== second: B is the main account, A a brand-new one that only joins, pays and resets');
  const s = E.newWorld(7), b = s;
  allIn(b); week(s, 4);
  const ids = list(b, 2, START);
  week(s);
  const main = wealth(b), r = E.joinWorld(s, { name: 'Throwaway' });
  if (typeof r === 'string') throw new Error(r);
  const a = E.humansOf(s)[1]; allIn(a); order(a, 'buyOffer', { id: ids[0] }); week(s);
  console.log(`  the main account after the new one joined and paid, no grant yet: ${usd(wealth(b) - main)} richer after tax`);
  order(a, 'resetCompany'); order(a, 'buyOffer', { id: ids[1] }); week(s);
  console.log(`  and after its first reset and grant: ${usd(wealth(b) - main)} richer`);
}

if (wanted('tax')) {
  console.log('\n== tax: can the receiver escape the 25% company tax? It pays the cash out, its founder buys shares, and it resets too');
  const { s, a, b } = pair(); allIn(a); allIn(b);
  const ids = list(b, 1, START), before = wealth(a, b);
  week(s);
  order(a, 'buyOffer', { id: ids[0] }); order(a, 'resetCompany');
  payAll(b); week(s);
  console.log(`  B owes ${usd(-b.ledger.taxesPayable)} of tax and has ${usd(b.ledger.cash)} in the company, ${usd(b.personal.cash)} of its own`);
  const had = b.personal.cash;
  for (const v of E.shareBoard(b).filter((x) => x.capRoom !== null)) for (let n = v.roomToBuy; n > 1000 && b.personal.cash > 1_000_00; n = Math.floor(n / 2)) if (tryOrder(b, 'buyShares', { key: v.key, n }) === null) break;
  console.log(`  B's founder put ${usd(had - b.personal.cash)} in shares, worth ${usd(E.portfolioWorth(b))} if sold at once`);
  order(b, 'resetCompany'); week(s);
  say('grant passed on and B\'s tax written off', wealth(a, b) - before, 3, `; exit tax B paid ${usd(b.founder!.resets.at(-1)!.tax)}, tax still owed ${usd(-b.ledger.taxesPayable)}`);
}

if (wanted('exit')) {
  console.log('\n== exit: a rich A parks the company\'s cash with B before a reset, then B buys a tiny plot from A for what is left');
  for (const rich of [2_000_000_00, 5_000_000_00, 20_000_000_00]) {
    const make = (): ReturnType<typeof pair> => { const w = pair(); allIn(w.b); allIn(w.a); E.post(w.a.ledger, { cash: rich - w.a.ledger.cash, paidIn: w.a.ledger.cash - rich }, w.a.cf, 'financing'); return w; };
    const honest = make(), h0 = wealth(honest.a, honest.b);
    order(honest.a, 'resetCompany', { injection: 1e12 }); week(honest.s, 3);
    const { s, a, b } = make(), before = wealth(a, b), [id] = list(b, 1, rich);
    week(s);
    order(a, 'buyOffer', { id }); order(a, 'resetCompany'); 
    order(a, 'buyPlot', { city: 0, district: 'outskirts', units: LAND.minUnits });
    const back = Math.floor(rich * 0.999), plot = a.plots!.at(-1)!;
    order(a, 'askForPlot', { id: plot.id, price: back });
    week(s);
    order(b, 'buyOffer', { id: String(plot.offerId) }); order(b, 'sellPlot', { id: b.plots!.at(-1)!.id });
    week(s);
    console.log(`  ${usd(rich)} company: an honest reset costs the pair ${usd(h0 - wealth(honest.a, honest.b))} (exit tax ${usd(honest.a.founder!.resets[0].tax)}); with the detour ${usd(before - wealth(a, b))}: A has ${usd(wealth(a))} after tax, B ${usd(wealth(b))}, grant ${usd(granted(s))}`);
  }
}

if (wanted('sell')) {
  console.log('\n== sell: land the other way: A buys land from the city, sells it to B for $1, and B sells it to the city');
  const { s, a, b } = pair(); allIn(a); allIn(b);
  const before = wealth(a, b);
  let units = 0;
  for (let step = 4096; step >= 1; step /= 2) if (E.quoteLand(a, 0, 'outskirts', units + step).cost <= a.ledger.cash) units += step;
  order(a, 'buyPlot', { city: 0, district: 'outskirts', units });
  const p = a.plots!.at(-1)!, paid = p.cost;
  order(a, 'askForPlot', { id: p.id, price: 100 }); week(s);
  order(b, 'buyOffer', { id: String(p.offerId) }); const cash = b.ledger.cash; order(b, 'sellPlot', { id: b.plots!.at(-1)!.id });
  const got = b.ledger.cash - cash; week(s); order(a, 'resetCompany'); week(s);
  console.log(`  ${units} units cost A ${usd(paid)}, the city paid B ${usd(got)}; grant ${usd(granted(s))}`);
  say('one cycle', wealth(a, b) - before, 3);
}

if (wanted('goods')) {
  console.log('\n== goods: B makes factory machinery, which no computer-run company does, and A buys one machine at a wild price');
  const { s, a, b } = pair();
  b.personal.cash += 3_000_000_00; order(b, 'inject', { amount: 2_900_000_00 }); // B is an established maker
  allIn(a);
  order(b, 'build', { recipe: 'M26', city: 0 }); order(b, 'finishNow', { kind: 'building', id: b.facilities[0].id });
  order(b, 'setMachineWant', { id: b.facilities[0].id, want: 2 }); for (const i of E.inputsOf?.(b.facilities[0]) ?? []) tryOrder(b, 'setAllowImport', { product: i.productId, allow: true });
  for (let i = 0; i < 16 && (b.inv.M26?.qty ?? 0) < 3000; i++) { tryOrder(b, 'setSell', { product: 'M26', sell: false }); week(s); }
  console.log(`  B has ${((b.inv.M26?.qty ?? 0) / 1000).toFixed(1)} machines of quality ${b.inv.M26?.quality.toFixed(0)}; going price ${usd(E.priceOf(s, 'M26'))}; offers ${JSON.stringify(E.inputOffers(a, 'M26', 0).map((o) => [o.from, Math.round(o.quality), Math.round(o.unit / 100)]))}`);
  const before = wealth(a, b), t0 = s.tick, price = 450_000_00;
  order(a, 'build', { recipe: 'F8', city: 0 });
  const f = a.facilities[0]; console.log(`  A builds a ${f.recipe} for ${usd(-a.cf.investing)}, ready in ${f.buildTicksLeft} ticks; cash left ${usd(a.ledger.cash)}`);
  order(b, 'setSell', { product: 'M26', sell: true }); order(b, 'setAskPrice', { product: 'M26', price });
  order(a, 'setMachineWant', { id: f.id, want: 0 }); while (f.buildTicksLeft > 0) week(s);
  order(a, 'setMachineWant', { id: f.id, want: 1 }); order(a, 'setMachineLimits', { id: f.id, minQ: Math.floor(b.inv.M26!.quality) });
  const had = b.ledger.cash; week(s);
  console.log(`  A paid: cash ${usd(a.ledger.cash)}; B's cash moved by ${usd(b.ledger.cash - had)} that week; A's machines ${JSON.stringify(f.machines ?? null)?.slice(0, 120)}`);
  order(a, 'resetCompany'); week(s);
  say('one cycle', wealth(a, b) - before, s.tick - t0, `, grant ${usd(granted(s))} (B's ordinary costs included)`);
}

if (wanted('bonds')) {
  console.log('\n== bonds: A lends to B by standing order, then resets');
  const { s, a, b } = pair(); allIn(a); allIn(b); week(s, 2);
  const before = wealth(a, b), face = 300_000_00, bp = E.floorBpOf(b, 240);
  b.capital!.pool.weekLeft = 0; // set by hand, so that the investors leave it to A
  console.log(`  B offers ${usd(face)} at ${bp / 100}%: ${tryOrder(b, 'issueBond', { face, termTicks: 240, couponBp: bp, mode: 'partial' })}`);
  order(a, 'setBondOrder', { order: { minCouponBp: 0, worstGrade: 6, minFace: 0, maxFace: 10_000_000_00, maxTerm: 240, limit: 700_000_00, perIssuer: 700_000_00 } });
  week(s);
  const held = E.heldBondsOf(a).reduce((x, y) => x + y.face, 0), p = E.resetPreview(a);
  console.log(`  A holds ${usd(held)} of it; at the reset investors pay ${usd(p.heldBonds)} for it, so A is left with ${usd(p.payout)}`);
  order(a, 'resetCompany'); week(s);
  say('one cycle', wealth(a, b) - before, 2, `, grant ${usd(granted(s))}`);

  console.log('  borrowing first: A sells a bond to the investors, hands everything to B and resets with the debt unpaid');
  const w = pair(); allIn(w.a); allIn(w.b); week(w.s, 2);
  const start = wealth(w.a, w.b), coupon = E.floorBpOf(w.a, 240) + F.maxPremiumBp, most = E.bondQuote(w.a, { face: 100_000_00, termTicks: 240, couponBp: coupon, mode: 'partial' }).most;
  order(w.a, 'issueBond', { face: most, termTicks: 240, couponBp: coupon, mode: 'partial' }); order(w.b, 'buyPlot', { city: 0, district: 'outskirts', units: LAND.minUnits });
  const plot = w.b.plots!.at(-1)!, price = START + most - E.feeOn(most); order(w.b, 'askForPlot', { id: plot.id, price: Math.floor(price * 0.995) }); week(w.s);
  order(w.a, 'buyOffer', { id: String(plot.offerId) }); order(w.a, 'resetCompany'); week(w.s);
  say(`with a bond of ${usd(most)}`, wealth(w.a, w.b) - start, 2, `, grant ${usd(granted(w.s))}`);
}

if (wanted('shares')) {
  console.log('\n== shares: A\'s company is public (set up by hand: an honest listing takes two years of books), B buys 40%, A buys it back 50% over the market');
  const { s, a, b } = pair(); allIn(a); allIn(b);
  const x = E.listingOf(a)!, shares = 70_000 * SHARE, pool = Math.floor(shares * 0.4);
  Object.assign(x, { public: true, shares, held: { founder: shares - pool, pool, personal: 0 }, poolCost: 0, lastIssue: -99, lastFounderSale: -99, lastBuyback: -99 });
  b.personal.cash += 400_000_00; E.reprice(a, x); week(s);
  const before = wealth(a, b), b0 = wealth(b);
  for (let i = 0; i < 4; i++) { order(b, 'buyShares', { key: E.keyOf(a), n: Math.min(E.shareView(b, E.keyOf(a))!.roomToBuy, x.held.pool) }); week(s); }
  const q = E.buybackQuote(a, pool, 0.5), r = tryOrder(a, 'buyback', { n: pool, premium: 0.5 });
  console.log(`  tender for ${usd(q.cash)}, ${usd(q.holderCash)} of it to B: ${r ?? 'done'}; B gains ${usd(wealth(b) - b0)}`);
  order(a, 'resetCompany'); week(s);
  say('one cycle', wealth(a, b) - before, 5, `, grant ${usd(granted(s))}, after at least 96 ticks to list`);
}

if (wanted('solo')) {
  console.log('\n== solo: the exit tax without any friend: A pays the cash out and its founder buys shares before the reset');
  const { s, a } = pair(); allIn(a);
  E.post(a.ledger, { cash: 5_000_000_00 - a.ledger.cash, paidIn: a.ledger.cash - 5_000_000_00 }, a.cf, 'financing');
  const before = wealth(a);
  payAll(a);
  for (const v of E.shareBoard(a).filter((x) => x.capRoom !== null)) for (let n = v.roomToBuy; n > 1000; n = Math.floor(n / 2)) if (tryOrder(a, 'buyShares', { key: v.key, n }) === null) break;
  const left = a.personal.cash;
  order(a, 'resetCompany'); week(s);
  console.log(`  of ${usd(before)}, ${usd(before - left)} went into shares; exit tax ${usd(a.founder!.resets.at(-1)!.tax)}; the reset cost ${usd(before - wealth(a))}`);
}

if (wanted('honest')) {
  console.log('\n== honest: what a scripted player makes in the first thirty real days, and in the second, for scale');
  const s = E.newGame(7, { stockBySales: true }), bot = E.strategies.manager(true), w = [wealth(s)];
  for (let m = 0; m < 2; m++) { for (let i = 0; i < MONTH; i++) { bot(s); week(s); } w.push(wealth(s)); }
  console.log(`  wealth ${w.map(usd).join(' -> ')}`);
}

/** Sets the curve of the grant reserve for a comparison: ticks to fill up, and ticks in which a full grant is forgotten (1: at once, so the filling never slows). */
const CURVES = { 'plain, 30 days': [120, 1], 'plain, 60 days': [240, 1], 'slower after each, forgotten in 60 days': [120, 240], 'slower after each, forgotten in 90 days': [120, 360], 'slower after each, forgotten in 120 days': [120, 480] } as const;
const curve = ([fill, forget]: readonly [number, number]): void => { Object.assign(K, { grantRefillTicks: fill, grantForgetTicks: forget }); };
const IN_USE = [K.grantRefillTicks, K.grantForgetTicks] as const;

if (wanted('curve')) {
  console.log('\n== curve: what one account can draw from its grant reserve. Worked out with the engine\'s own reserve, without a world around it');
  const YEARS = 2880, LATE = 1440;
  for (const [name, c] of Object.entries(CURVES)) {
    curve(c);
    // Somebody who draws all there is every so many ticks. The best of all waits, and of waiting for the reserve to reach a level.
    let best = { n: 0, how: '' };
    const run = (due: (since: number, now: number) => boolean, how: string): void => {
      const x = { account: { wipes: 0 }, tick: 0 } as GameState; let last = -1e9, n = 0;
      for (; x.tick < YEARS; x.tick++) if (due(x.tick - last, E.grantReserve(x))) { const g = E.drawGrant(x, START); last = x.tick; if (x.tick >= LATE) n += g; }
      n = (n * MONTH) / (YEARS - LATE); if (n > best.n) best = { n, how };
    };
    for (let w = 1; w <= 720; w++) run((since) => since >= w, `every ${w} ticks`);
    for (let l = 5; l <= 100; l += 5) run((_, now) => now >= (START * l) / 100, `whenever it is ${l}% full`);
    // Somebody who loses everything again and again.
    const broke = (at: number[]): string => { const x = { account: { wipes: 0 }, tick: 0 } as GameState; return at.map((tick) => { x.tick = tick; return usd(E.drawGrant(x, START)); }).join(', '); };
    console.log(`  ${name}: at most ${usd(best.n)} a month in the long run (${best.how}), ${usd(best.n * 0.75)} after the friend's company tax\n    broke at day 0, 15: ${broke([0, 60])}; day 0, 10, 20: ${broke([0, 40, 80])}; day 0, 30, 60, 90: ${broke([0, 120, 240, 360])}; day 0, 7: ${broke([0, 28])}`);
  }
  curve(IN_USE);
}

if (wanted('steady')) {
  console.log('\n== steady: the land route for two years of play, with real orders and ticks: A hands over all it has for a tiny plot, then starts again');
  const weeks = 4 * MONTH, half = weeks / 2;
  for (const [name, c] of [['no reserve', [1e-6, 1]], ...Object.entries(CURVES)] as [string, readonly [number, number]][]) for (const [every, wipes] of [[2, false], [MONTH, false], [3 * MONTH, false], [MONTH, true]] as const) {
    if (name === 'no reserve' && every !== 2) continue;
    curve(c);
    const idle = pair(); allIn(idle.a); allIn(idle.b);
    const { s, a, b } = pair(); allIn(a); allIn(b); let n = 0;
    const gains: number[] = [];
    for (let i = 0; i < weeks; i++) {
      // Sells for all A has; B lists the plot the week before. With wipes, A wipes the account when that is allowed and resets otherwise.
      const offer = (i + 1) % every === 0 || i === 0 ? (a.ledger.cash >= 5_000_00 ? list(b, 1, Math.floor(a.ledger.cash * 0.995))[0] : '') : null;
      week(s); week(idle.s);
      if (offer !== null) { if (offer) { tryOrder(a, 'buyOffer', { id: offer }); n++; } if (!wipes || tryOrder(a, 'wipeAccount', { confirmName: E.nameOf(a) }) !== null) order(a, 'resetCompany'); allIn(a); }
      if (i + 1 === half || i + 1 === weeks) gains.push(wealth(a, b) - wealth(idle.a, idle.b));
    }
    console.log(`  ${name}, every ${every} ticks${wipes ? ', wiping' : ''}: ${n} hand-overs, pair gains ${usd(gains[0])} in the first ${half} ticks, then ${usd(((gains[1] - gains[0]) * MONTH) / half)} a month`);
  }
  curve(IN_USE);
}

/** The founder's cash goes into shares of computer-run companies, and bonds if `bonds`. Returns what was spent. */
function hide(c: GameState, bonds = false): number {
  const had = c.personal.cash;
  for (const v of E.shareBoard(c).filter((x) => x.capRoom !== null)) for (let n = v.roomToBuy; n > 1000; n = Math.floor(n / 2)) if (tryOrder(c, 'buyShares', { key: v.key, n }) === null) break;
  if (bonds) for (const b of E.bondBoard(c)) for (let n = 1e10; n >= F.bondLot; n = Math.floor(n / 2 / F.bondLot) * F.bondLot) if (tryOrder(c, 'buyBond', { id: b.id, face: n }) === null) break;
  return had - c.personal.cash;
}
function cashOut(c: GameState): void {
  for (const h of E.portfolioView(c).shares) for (let left = h.mine; left > 0;) { let n = left; while (n > 0 && tryOrder(c, 'sellShares', { key: h.key, n }) !== null) n = Math.floor(n / 2); if (!n) break; left -= n; }
}
/** Gives the company this much cash, by hand. */
const endow = (c: GameState, cash: number): void => E.post(c.ledger, { cash: cash - c.ledger.cash, paidIn: c.ledger.cash - cash }, c.cf, 'financing');
const taxOwed = (c: GameState): number => -(c.ledger.taxesPayable + c.ledger.taxesDuePriorYear + c.ledger.taxLoan);

if (wanted('reinvest')) {
  console.log('\n== reinvest: does the entry tax take what the exit tax missed?');
  for (const rich of [5_000_000_00, 20_000_000_00]) {
    const make = (): ReturnType<typeof pair> => { const w = pair(); allIn(w.a); endow(w.a, rich); return w; };
    const h = make(); order(h.a, 'resetCompany', { injection: 1e12 });
    const honest = h.a.founder!.resets[0].tax + (h.a.founder!.run.entryTaxPaid ?? 0);
    console.log(`  ${usd(rich)}, honest: exit and entry tax ${usd(honest)}, in the new company ${usd(h.a.ledger.cash)}; a second reset right after costs ${usd(E.resetPreview(h.a).tax)} more`);
    const w = make(), { s, a } = w; payAll(a);
    let weeks = 0; for (; a.personal.cash > START && weeks < 30; weeks++) { hide(a, true); if (a.personal.cash > START) week(s); }
    const left = a.personal.cash, worth = E.portfolioWorth(a);
    order(a, 'resetCompany', { injection: 0 }); const exit = a.founder!.resets.at(-1)!.tax; week(s);
    console.log(`    trick: ${weeks} weeks of buying, ${usd(left)} still cash, securities worth ${usd(worth)}; exit tax ${usd(exit)}`);
    const split = structuredClone(E.packState(s)) as GameState; E.linkRealm(split); const a2 = E.humansOf(split)[0];
    for (let i = 0; i < 40 && E.portfolioView(a).shares.length; i++) { cashOut(a); if (E.portfolioView(a).shares.length) week(s); }
    for (const b of E.portfolioView(a).bonds) tryOrder(a, 'sellBond', { id: b.id, face: b.mine });
    const cash = a.personal.cash; allIn(a); const entry = a.founder!.run.entryTaxPaid ?? 0;
    console.log(`    sold for ${usd(cash)} and put in: entry tax ${usd(entry)}, in the new company ${usd(a.ledger.cash)}; total tax ${usd(exit + entry)}; a second reset right after costs ${usd(E.resetPreview(a).tax)} more`);
    // The same in 200 small deposits, and what a year in securities brings.
    let in2 = 0; cashOut(a2); const all = a2.personal.cash; for (let i = 0; i < 200; i++) { const n = i < 199 ? Math.floor(all / 200) : a2.personal.cash; order(a2, 'inject', { amount: n }); in2 += n; }
    console.log(`    in 200 deposits of ${usd(in2)}: entry tax ${usd(a2.founder!.run.entryTaxPaid ?? 0)}`);
  }
  for (const wait of [0, 240, 480]) { // a young world's share prices are still finding their level
    const { s, a } = pair(); week(s, wait); allIn(a); endow(a, 5_000_000_00); payAll(a); hide(a);
    order(a, 'resetCompany', { injection: 0 }); week(s); const out: string[] = [], dividends = a.personal.cash, tick = s.tick;
    for (let m = 0; m < 2; m++) { out.push(usd(wealth(a))); week(s, MONTH); }
    console.log(`  $5,000,000 kept in shares from tick ${tick}, every thirty real days: ${[...out, usd(wealth(a))].join(' -> ')}, of it dividends in cash ${usd(a.personal.cash - dividends)}`);
  }
}

if (wanted('buyin')) {
  console.log('\n== buyin: personal money buys just over half of another player\'s public company, which then merges into the buyer\'s (listing set up by hand)');
  for (const own0 of [5_000_000_00, 10_000_000_00]) {
    const { s, a, b } = pair(); allIn(a); allIn(b); endow(b, 5_000_000_00); endow(a, 5_000_000_00);
    const x = E.listingOf(b)!, shares = 500_000 * SHARE, pool = Math.floor(shares * 0.6);
    Object.assign(x, { public: true, shares, held: { founder: shares - pool, pool, personal: 0 }, poolCost: 0 }); E.reprice(b, x);
    a.personal.cash += own0; week(s);
    const before = a.personal.cash, free = E.entryFree(a), asDeposit = (n: number): number => n - E.exitKeep(n, free), gov = E.worldOf(s).gov!.taxesReceived;
    for (let i = 0; i < 12 && !s.capital!.takeovers?.length; i++) { const r = tryOrder(a, 'buyShares', { key: E.keyOf(b), n: E.shareView(a, E.keyOf(b))!.roomToBuy, confirmTakeover: true, credit: 1e12 }); if (r) { console.log(`  refused: ${r}`); break; } if (!s.capital!.takeovers?.length) week(s); }
    const tax = a.founder!.run.entryTaxPaid ?? 0, merged = !!s.capital!.takeovers?.length, spent = before - a.personal.cash - tax, own = E.listingOf(a)!;
    console.log(`  ${usd(own0)} of personal cash: A spent ${usd(spent)} on shares, ${merged ? 'the companies merged' : 'no takeover'}; A's company now has ${usd(a.ledger.cash)} in cash and debt ${usd(-a.ledger.revolver - a.ledger.acquisitionLoan)}, and A owns ${((100 * own.held.founder) / own.shares).toFixed(0)}% of it; entry tax paid ${usd(a.founder!.run.entryTaxPaid ?? 0)}, the founder has ${usd(a.personal.cash)} left, taxes received ${usd(E.worldOf(s).gov!.taxesReceived - gov)}; the same money as a deposit would have cost ${usd(asDeposit(spent))}`);
  }
}

if (wanted('unpaid')) {
  console.log('\n== unpaid: company tax at a reset. A company with $100,000 of taxable profit a week, booked by hand');
  const earn = (c: GameState, n: number): void => { for (let i = 0; i < n; i++) { E.post(c.ledger, { cash: 100_000_00, revenue: -100_000_00 }, c.cf, 'operating'); c.tax.ytdPretax += 100_000_00; week(E.worldOf(c) as GameState); } };
  for (const [what, n] of [['just before the year ends', 42], ['in the last week of grace', 54], ['a year later, with a tax loan', 90]] as const) {
    const out: string[] = [];
    for (const how of ['tax paid first by the reset', 'dividend, shares, reset', 'dividend less the tax owed, shares, reset'] as const) {
      const { s, a } = pair(); allIn(a); week(s); earn(a, n);
      const owed = taxOwed(a), got = E.worldOf(s).gov!.taxesReceived, tick = s.tick;
      if (how !== 'tax paid first by the reset') { if (how.includes('less')) order(a, 'payDividend', { amount: a.ledger.cash - owed }); else payAll(a); week(s); hide(a); }
      const p = E.resetPreview(a); order(a, 'resetCompany', { injection: 0 });
      out.push(`    ${how}: tick ${tick}, owed ${usd(owed)}, exit tax ${usd(p.tax)}, written off ${usd(p.shortfall)}, government got ${usd(E.worldOf(s).gov!.taxesReceived - got)}, founder's wealth ${usd(a.personal.cash + E.portfolioWorth(a))} and grant ${usd(a.founder!.run.grant ?? 0)}`);
    }
    console.log(`  ${what}:\n${out.join('\n')}`);
  }
  const { s, a, b } = pair(); allIn(a); allIn(b); order(b, 'buyPlot', { city: 0, district: 'outskirts', units: LAND.minUnits });
  const p = b.plots!.at(-1)!; order(b, 'askForPlot', { id: p.id, price: START }); payAll(b); const start = wealth(a, b); week(s); hide(b);
  order(a, 'buyOffer', { id: String(p.offerId) }); order(a, 'resetCompany');
  console.log(`  a land gain of ${usd(START)} and a reset in the same week: taxable profit ${usd(b.tax.ytdPretax)}, tax on the books ${usd(taxOwed(b))}`);
  order(b, 'resetCompany', { injection: 0 }); week(s);
  console.log(`    after B's reset: exit tax ${usd(b.founder!.resets.at(-1)!.tax)}, tax owed ${usd(taxOwed(b))}; pair gains ${usd(wealth(a, b) - start)}`);
}
