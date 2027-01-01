/**
 * Does it pay to go away on purpose? Usage: node scripts/absence-study.ts [cost] [debt] [timing] [friends] [jolt] [own] [table] [terms]
 * Three sample companies stop playing for 40 weeks. Then each is frozen for some weeks and comes back, against the same company whose player
 * stayed without doing anything, and whose player went on playing. `own` is about the founder's own cash paying the debts first. Wealth is the founder's money, holdings and part of the company at book value.
 */
import { K } from '../src/data/constants.ts';
import { normalMachines } from '../src/engine/company.ts';
import { isCrop, isExtraction } from '../src/engine/physical.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const usd = (c: number): string => (c < 0 ? '-' : '') + '$' + Math.abs(Math.round(c / 100)).toLocaleString('en-US');
const copy = (w: GameState): GameState => { const s = JSON.parse(JSON.stringify(E.packState(w))) as GameState; E.linkRealm(s); return s; };
const ok = (what: string, r: string | null): void => { if (r) throw new Error(`${what}: ${r}`); };
/** Weeks go by, with nobody there or with a bot that plays. A company that stands still gets no orders. */
const run = (s: GameState, n: number, bot?: E.Strategy): GameState => {
  for (let i = 0; i < n; i++) {
    if (bot) {
      bot(s);
      for (const f of s.facilities) {
        if (f.machines) f.machineWant = Math.max(f.machineWant ?? 0, normalMachines(f.recipe, f.level));
        if (isCrop(f.recipe)) f.soilFloor ??= f.site;
        if (isExtraction(f.recipe)) f.autoProspect ??= true;
      }
    }
    E.advanceTick(s); E.assertSound(s);
  }
  return s;
};
const wealth = (s: GameState): number => E.founderNetWorth(s);
const debt = (s: GameState): number => E.debtsToReplace(s).reduce((a, d) => a + d.amount, 0) - s.ledger.absenceLoan;
const perYear = (s: GameState): number => E.debtsToReplace(s).reduce((a, d) => a + d.amount * d.rate, 0);

const cafes = E.strategies.horizontal('F18'), manager = E.strategies.manager(true);
function small(): GameState { return run(E.newGame(42, { stockBySales: true }), 144, cafes); }
function mid(): GameState { return run(E.newGame(42, { stockBySales: true }), 144, manager); }
function large(): GameState {
  const s = E.newGame(42, { personalCash: 90_000_000_00, injection: 12_000_000_00, spans: 1000, stockBySales: true });
  ok('depot', E.build(s, E.FREIGHT, 0));
  run(s, 30, manager);
  for (const city of [0, 1]) ok('airfield', E.openTerminal(s, 'airport', city));
  run(s, 20, manager);
  ok('lane', E.openLane(s, 'air', 0, 1));
  run(s, 90, manager);
  for (let i = 0; i < 4; i++) { ok('bond', E.issueBond(s, { face: 1_000_000_00, termTicks: 240, couponBp: E.floorBpOf(s, 240) + 50, mode: 'partial' })); run(s, 1, manager); }
  return s;
}
const SAMPLES = { small, mid, large };
const freeze = (s: GameState): void => { ok('freeze', E.freezeCompany(s, E.keyOf(s))); };
const wake = (s: GameState): void => { ok('wake', E.wakeCompany(s, E.keyOf(s))); };

const wanted = (part: string): boolean => process.argv.length < 3 || process.argv.includes(part);

if (wanted('cost')) for (const [name, make] of Object.entries(SAMPLES)) {
  const start = make(), bot = name === 'small' ? cafes : manager;
  run(start, 40); // away, but not frozen yet
  const d = debt(start), rate = perYear(start) / (d || 1);
  console.log(`\n== ${name}: ${start.facilities.length} buildings, ${E.lanesOf(start).length} lanes, ${E.terminalsOf(start).length} airfields; wealth ${usd(wealth(start))}; company cash ${usd(start.ledger.cash)}; debts ${usd(d)} at ${(rate * 100).toFixed(2)}%; grade ${start.credit?.grade}`);
  for (const n of [40, 80]) {
    const gone = copy(start), idle = run(copy(start), n), plays = run(copy(start), n, bot);
    freeze(gone); const l0 = -gone.ledger.absenceLoan;
    run(gone, n);
    const at120 = -gone.ledger.absenceLoan;
    const w = [gone, idle, plays].map(wealth);
    console.log(` ${n} weeks frozen: loan ${usd(l0)} -> ${usd(at120)} (${40 + n} weeks away); wealth frozen ${usd(w[0])}, idle ${usd(w[1])}, playing ${usd(w[2])}; freezing gives ${usd(w[0] - w[1])} against idle, ${usd(w[0] - w[2])} against playing; interest spared ${usd((d * rate * n) / 48)} (${usd((d * rate * 40) / 48)} per 10 days)`);
    wake(gone); run(gone, 100); run(idle, 100);
    console.log(`   100 weeks after the return, none of them playing: frozen ${usd(wealth(gone))}, idle ${usd(wealth(idle))}, difference ${usd(wealth(gone) - wealth(idle))}`);
  }
}

/** Takes as much money out of the company as the lenders allow: the whole credit line, then a dividend. A part of the cash stays, so that the company lives through the forty weeks. */
function strip(s: GameState, keep: number): { borrowed: number; out: number } {
  const room = E.creditAvailable(s);
  const borrowed = room > 0 && E.borrow(s, room) === null ? room : 0;
  for (let out = Math.floor(s.ledger.cash * (1 - keep)); out > 1_000_00; out = Math.floor(out * 0.97)) if (E.payDividend(s, out) === null) return { borrowed, out };
  return { borrowed, out: 0 };
}
/** What the founder puts a sum into: shares of the computer-run companies, a little of each. */
function invest(s: GameState, cash: number): number {
  const before = s.personal.cash;
  for (const v of E.shareBoard(s).filter((x) => x.key !== E.keyOf(s))) {
    for (let n = v.roomToBuy; n > 1000; n = Math.floor(n / 2)) if (E.shareTradeQuote(s, v.key, n, 'buy').cash <= cash - (before - s.personal.cash) && E.buyShares(s, v.key, n) === null) break;
  }
  return before - s.personal.cash;
}
if (wanted('debt')) for (const [name, make] of Object.entries({ mid, large })) {
  const base = make(), full = copy(base), { borrowed, out } = strip(full, name === 'mid' ? 0.6 : 0), bought = copy(full), put = invest(bought, out);
  run(base, 40); run(full, 40); run(bought, 40);
  const n = 80, d = debt(full);
  const stay = wealth(run(copy(base), n)), same = wealth(run(copy(full), n)), go = copy(full);
  freeze(go); run(go, n);
  console.log(`\n== ${name}, stripped before leaving: borrowed ${usd(borrowed)}, took out ${usd(out)}, debts then ${usd(d)}. After ${n} frozen weeks: frozen ${usd(wealth(go))}; stayed idle with the same debts ${usd(same)}; stayed idle without them ${usd(stay)}. Interest spared ${usd((perYear(full) * 40) / 48)} per 10 days; freezing gives ${usd(((wealth(go) - same) * 40) / n)} per 10 days`);
  const keep = wealth(run(copy(bought), n)), goes = copy(bought), worth = E.portfolioView(bought).shares.reduce((a, h) => a + h.worth, 0);
  freeze(goes); run(goes, 1);
  const got = goes.absence!.sold!.personal.reduce((a, x) => a + x.proceeds, 0);
  run(goes, n - 1);
  console.log(`   with ${usd(put)} of it in shares: worth ${usd(worth)}, sold at the freeze for ${usd(got)}; frozen ${usd(wealth(goes))}, kept and idle ${usd(keep)}`);
  // Nothing runs, so there is nothing to lose by standing still.
  const shell = copy(full), still = copy(full);
  for (const s of [shell, still]) for (const f of s.facilities) f.paused = true;
  freeze(shell); run(shell, n); run(still, n);
  console.log(`   with every building closed: frozen ${usd(wealth(shell))}, stayed ${usd(wealth(still))}: ${usd(((wealth(shell) - wealth(still)) * 48) / n)} a year`);
  for (const k of [40, 160, 480]) console.log(`   away again and again, ${k} weeks frozen after every 41: frozen ${((100 * k) / (k + 41)).toFixed(0)}% of the time; interest spared ${usd((perYear(full) * k) / (k + 41))} a year; against playing on ${usd((((wealth(go) - same) / n) * 48 * k) / (k + 41))} a year`);
}

if (wanted('own')) for (const [name, make] of Object.entries(SAMPLES)) {
  const played = make(), n = 80, w = E.working(played, 48), profit = w.income.netIncome / (w.toTick - w.fromTick), kept = K.freezeKeepsPersonal;
  const pct = (a: number, b: number): string => (b ? `${((100 * a) / b).toFixed(0)}%` : 'none');
  /** Frozen for some weeks; with a founder who has the allowance of a beginner, or whose own cash pays nothing. */
  const gone = (s: GameState, weeks: number, how: { beginner?: boolean; spared?: boolean } = {}): GameState => {
    const g = copy(s);
    if (how.beginner) { g.founder!.skills = { workforce: K.skillStart, footprint: K.skillStart, vertical: K.skillStart }; g.founder!.run.freeIn = 0; }
    Object.assign(K, { freezeKeepsPersonal: how.spared ? 1e15 : kept });
    try { freeze(g); return run(g, weeks); } finally { Object.assign(K, { freezeKeepsPersonal: kept }); }
  };
  /** Interest the government does not ask for on its loan in those weeks. */
  const spared = (g: GameState): number => (-g.ledger.absenceLoan * (g.absenceLoan?.rate ?? 0) * n) / K.ticksPerYear;
  const full = copy(played), { borrowed, out } = strip(full, name === 'mid' ? 0.6 : name === 'small' ? 0.5 : 0), shares = copy(full), put = invest(shares, out), course = copy(full);
  const study = E.coursesOpen(course, 'FINANCIAL_SERVICES').sort((a, b) => b.tuition - a.tuition).find((c) => c.tuition <= course.personal.cash);
  const taught = study && E.enroll(course, 'FINANCIAL_SERVICES', study.level) === null ? study.tuition : 0;
  console.log(`\n== ${name}: profit ${usd(profit)} a week while played; to pay themselves, borrowed ${usd(borrowed)} and took out ${usd(out)}`);
  const base = run(copy(played), 40), plain = wealth(gone(base, n));
  for (const [what, s, spent] of [['left as it was', base, 0], ['holds the cash', run(full, 40), 0], [`put ${usd(put)} in shares`, run(shares, 40), 0], [`took a course for ${usd(taught)}`, run(course, 40), taught]] as const) {
    const idle = wealth(run(copy(s), n)), before = gone(s, n, { spared: true });
    console.log(`   ${what}; staying idle with the same debts leaves ${usd(idle + spent)}; if own cash paid nothing: frozen ${usd(wealth(before) + spent)}, interest spared ${usd(spared(before))}`);
    for (const beginner of name === 'large' ? [false, true] : [false]) {
      const g = gone(s, n, { beginner }), a = g.absence!, p = a.personal ?? { toDebts: 0, entryTax: 0 }, had = s.personal.cash + a.sold!.personal.reduce((x, y) => x + y.proceeds, 0), now = wealth(g) + spent, l = -g.ledger.absenceLoan, loan = g.absenceLoan;
      console.log(`     ${beginner ? 'with a beginner\'s allowance: ' : ''}debts ${usd(a.replaced.reduce((x, y) => x + y.amount, 0))}; own cash ${usd(had)}, pays ${usd(p.toDebts)} (${pct(p.toDebts, had)}) and entry tax ${usd(p.entryTax)} (${pct(p.entryTax, had)}), keeps ${usd(g.personal.cash)}; loan ${usd(l)}, interest spared ${usd(spared(g))}; after ${n} frozen weeks ${usd(now)}, ${usd(now - plain)} against leaving without paying themselves, ${usd(now - idle - spent)} against staying idle`);
      const pay = loan ? E.loanAhead(l, { rate: loan.rate, graceLeft: K.absenceGraceTicks }, E.absencePrincipal(g, l)).first : 0;
      console.log(`       back with company cash ${usd(g.ledger.cash)}; the loan costs ${usd(pay)} a week, ${pct(pay, profit)} of the profit`);
    }
  }
}
/** One row for each sample, left as it was or after paying themselves, with the entry tax and without it; then what the founder has after 80 frozen weeks and after 100 more weeks back, against never having paid themselves. */
if (wanted('own') || wanted('table')) for (const [name, make] of Object.entries(SAMPLES)) for (const beginner of name === 'large' ? [false, true] : [false]) {
  const base = make(), full = copy(base), taxed = K.freezeInjectionPaysEntryTax, never: Record<string, [number, number]> = {};
  strip(full, name === 'mid' ? 0.6 : name === 'small' ? 0.5 : 0);
  for (const [what, s] of [['as it was', run(base, 40)], ['paid themselves', run(full, 40)]] as const) for (const on of [true, false]) {
    const g = copy(s), { skills, run: r } = g.founder!, freeIn = r.freeIn;
    if (beginner) { g.founder!.skills = { workforce: K.skillStart, footprint: K.skillStart, vertical: K.skillStart }; r.freeIn = 0; }
    Object.assign(K, { freezeInjectionPaysEntryTax: on });
    freeze(g); run(g, 1);
    Object.assign(K, { freezeInjectionPaysEntryTax: taxed });
    g.founder!.skills = skills; if (freeIn === undefined) delete r.freeIn; else r.freeIn = freeIn;
    const a = g.absence!, had = s.personal.cash + a.sold!.personal.reduce((x, y) => x + y.proceeds, 0), loan = -g.ledger.absenceLoan;
    const left = g.personal.cash, frozen = wealth(run(g, 79));
    wake(g); const later = wealth(run(g, 100)), was = (never[String(on)] ??= [frozen, later]);
    console.log(`| ${name}${beginner ? ', beginner\'s allowance' : ''}, ${what} | ${on ? 'on' : 'off'} | ${usd(had)} | ${usd(a.personal?.toDebts ?? 0)} | ${usd(a.personal?.entryTax ?? 0)} | ${usd(left)} | ${usd(loan)} | ${usd(frozen - was[0])} | ${usd(later - was[1])} |`);
  }
}
/** What the other owners of a listed company get from it. The company is given a profit, without which it could not be listed. */
if (wanted('own')) {
  const s = large();
  for (let i = 0; i < 52; i++) { run(s, 1, manager); E.post(s.ledger, { cash: 250_000_00, revenue: -250_000_00 }, s.cf, 'operating'); }
  s.founder!.clearances = ['ipo'];
  const q = E.ipoPreview(s, { newShares: 0, founderShares: 0 });
  ok('ipo', E.goPublic(s, { newShares: q.leastNew + 1000, founderShares: 0 }));
  run(s, 40);
  const x = E.listingOf(s)!, outside = 1 - x.held.founder / x.shares, twin = copy(s), kept = K.freezeKeepsPersonal;
  freeze(s); run(s, 1);
  Object.assign(K, { freezeKeepsPersonal: 1e15 }); freeze(twin); run(twin, 1); Object.assign(K, { freezeKeepsPersonal: kept });
  const gift = s.absence!.personal!.toDebts, more = E.fairValue(s) - E.fairValue(twin);
  console.log(`\n== large and listed, ${(outside * 100).toFixed(1)}% held by others: the founder puts in ${usd(gift)}, ${usd(gift * outside)} of it is theirs at book; the fair value is ${usd(more)} higher for it, so their shares are worth ${usd(more * outside)} more`);
}

/** Whether a company can pay what the loan asks after the return, and whether the loan is cheap debt for somebody who goes away for it once. */
if (wanted('terms')) {
  /** The same as mid, but with costs that leave it a small profit. */
  const thin = (s: GameState, n: number, bot?: E.Strategy): GameState => { for (let i = 0; i < n; i++) { E.post(s.ledger, { sga: THIN, cash: -THIN }, s.cf, 'operating'); run(s, 1, bot); } return s; }, THIN = 650_00;
  const marginal = (): GameState => thin(run(E.newGame(42), 92, manager), 52, manager);
  for (const [name, make] of Object.entries({ ...SAMPLES, marginal })) {
    const go = name === 'marginal' ? thin : run, bot = name === 'small' ? cafes : manager, start = make(), w = E.working(start, 48), profit = w.income.netIncome / (w.toTick - w.fromTick);
    const debts = E.debtsToReplace(start), before = debts.reduce((a, d) => a + (d.amount * d.rate) / 48, 0) + (start.taxLoan.ticksLeft ? -start.ledger.taxLoan / start.taxLoan.ticksLeft : 0) + (start.takeoverLoan ? -start.ledger.acquisitionLoan / start.takeoverLoan.ticksLeft : 0);
    // The player leaves, and is frozen after 41 weeks or, here, at once: then the debts are the ones it had while it was played. Own cash stays out of it, so that there is a loan to look at.
    const kept = K.freezeKeepsPersonal, g = copy(start);
    Object.assign(K, { freezeKeepsPersonal: 1e15 }); freeze(g); run(g, 41); Object.assign(K, { freezeKeepsPersonal: kept });
    const loan = -g.ledger.absenceLoan, rate = g.absenceLoan?.rate ?? 0, back = { rate, graceLeft: K.absenceGraceTicks }, first = (principal: number): number => (loan ? E.loanAhead(loan, back, principal).first : 0);
    const top = loan * Math.pow(1 + rate / 48, K.absenceGraceTicks), share = (x: number): number => (E.absencePrincipal(g, 1e15) / K.absenceLoanProfitShare) * x;
    console.log(`\n== ${name}: profit ${usd(profit)} a week; debts ${usd(debts.reduce((a, d) => a + d.amount, 0))} (${debts.map((d) => d.kind).join(', ')}) cost ${usd(before)} a week before leaving; loan ${usd(loan)} at ${(rate * 100).toFixed(2)}%`);
    console.log(`   first payment: level over 96 weeks ${usd(first(top / 96))}, 240 ${usd(first(top / 240))}, 480 ${usd(first(top / 480))}; interest and half of profit ${usd(first(share(0.5)))}, a quarter ${usd(first(share(0.25)))}, interest alone as the old debts mostly had ${usd(first(0))}`);
    wake(g);
    /** Interest over 240 weeks of play, against what was owed in them. */
    const cost = (s: GameState): string => {
      let paid = 0, sum = 0, low = Infinity, over = 0, resets = s.founder!.resets.length, worst = 0;
      for (let i = 0; i < 240; i++) { const was = s.ledger.interest; go(s, 1, bot); paid += s.ledger.interest - was; sum += E.debtOf(s); low = Math.min(low, s.ledger.cash + E.creditAvailable(s)); if (s.ledger.overdraft < 0) over++; worst = Math.max(worst, s.credit?.grade ?? 0); }
      return `interest ${usd(paid)} on ${usd(sum / 240)} owed on average, ${((paid / (sum / 240) / 5) * 100).toFixed(2)}% a year; debt at the end ${usd(E.debtOf(s))}, of it absence loan ${usd(-s.ledger.absenceLoan)}; least cash and credit ${usd(low)}, ${over} weeks overdrawn, worst grade ${worst}, ${s.founder!.resets.length - resets} times wound up; wealth ${usd(wealth(s))}`;
    };
    console.log(`   back and played for 5 years: ${cost(g)}`);
    console.log(`   stayed and played for 5 years: ${cost(copy(start))}`);
    console.log(`   the ${usd(loan)} alone over those 5 years: interest at the same rate ${usd(loan * rate * 5)} if refinanced, 41 weeks without it are worth ${usd((loan * rate * 41) / 48)}`);
  }
}

if (wanted('timing')) for (const [name, make] of Object.entries(SAMPLES)) {
  const s = run(make(), 40), start = copy(s), line = [wealth(s)], stock = s.ledger.inventory;
  for (let i = 0; i < 240; i++) { run(s, 1); line.push(wealth(s)); }
  // The best that somebody could do who knew the future: stand still over the weeks in which the company would have lost the most.
  let worst = 0, from = 0, to = 0;
  for (let a = 0; a < line.length; a++) for (let b = a + 1; b < line.length; b++) if (line[b] - line[a] < worst) [worst, from, to] = [line[b] - line[a], a, b];
  console.log(`\n== ${name}, left alone for 240 weeks: ${usd(line[240] - line[0])}; the worst stretch is weeks ${from} to ${to} with ${usd(worst)}; stock ${usd(stock)}`);
  const row: string[] = [];
  for (const n of [1, 4, 12, 24, 40, 80, 160]) { const g = copy(start); freeze(g); run(g, n); wake(g); run(g, 240 - n); row.push(`${n}: ${usd(wealth(g) - line[240])}`); }
  // A freeze makes the company pay its credit line back, which a player can do as well.
  const pays = copy(start), part = Math.ceil(-start.ledger.revolver / 96);
  for (let i = 0; i < 240; i++) { if (i > 4 && part > 0) E.repay(pays, Math.min(part, pays.ledger.cash, -pays.ledger.revolver)); run(pays, 1); }
  row.push(`not frozen, but paying the credit line off over the same 96 weeks: ${usd(wealth(pays) - line[240])}`);
  console.log(`   the moment of return chosen, wealth in week 240 against never having been frozen, by weeks frozen: ${row.join('; ')}`);
}

if (wanted('friends')) {
  const s = run(large(), 40), twin = copy(s);
  freeze(s); run(s, 40); run(twin, 40);
  const spot = s.facilities.filter((f) => f.land).map((f) => ({ city: f.city ?? 0, district: f.land!.district }));
  const gap = spot.map((x) => ({ ...x, was: E.districtOf(twin, x.city, x.district)!.price, now: E.districtOf(s, x.city, x.district)!.price })).sort((a, b) => a.now / a.was - b.now / b.was)[0];
  console.log(`\n== A friend buys land where the large company stands still: ${usd(gap.was)} -> ${usd(gap.now)} a unit in the ${gap.district} (${((gap.now / gap.was - 1) * 100).toFixed(2)}%); 20 units cost ${usd((gap.was - gap.now) * 20)} less. The company lost ${usd(wealth(twin) - wealth(s))} by it`);
  const lean = Object.keys(s.ground ?? {}).map((id) => ({ id, was: E.findGrade(twin, id as 'M1', 0.5), now: E.findGrade(s, id as 'M1', 0.5) })).sort((a, b) => b.now / b.was - a.now / a.was)[0];
  if (lean) console.log(`   the middle find of ${lean.id}: ${lean.was.toFixed(4)} -> ${lean.now.toFixed(4)}`);
}

if (wanted('jolt')) {
  const people = 250, t0 = Date.now(), w = E.newGame(42, { cities: 40, personalCash: 90_000_000_00, injection: 6_000_000_00 }), kinds = ['F18', 'M1', 'F1', 'M12', 'R2', 'M17', 'C5', 'M28'] as const, spread = w.cities!.length;
  for (let i = 1; i < people; i++) { const r = E.joinWorld(w, { name: `Company ${i}` }); if (typeof r === 'string') throw new Error(r); }
  E.humansOf(w).forEach((c, i) => {
    c.stockBySales = true;
    if (i) E.post(c.ledger, { cash: i === 1 ? 60_000_000_00 : 6_000_000_00, paidIn: i === 1 ? -60_000_000_00 : -6_000_000_00 }, c.cf, 'financing');
    for (let k = 0; k < (i === 1 ? 40 : 3); k++) { E.build(c, kinds[(i + k) % kinds.length], (i + (i === 1 ? k % 2 : 0)) % spread); }
    for (const f of c.facilities) if (f.machines) f.machineWant = normalMachines(f.recipe, f.level);
  });
  run(w, 60);
  const size = E.humansOf(w).map((c) => ({ c, v: E.totalAssets(c.ledger) })).sort((a, b) => b.v - a.v).map((x) => E.keyOf(x.c));
  console.log(`\n== A realm of ${people} players and ${E.companiesOf(w).length - people} computer-run companies in ${spread} cities (${Math.round((Date.now() - t0) / 1000)} s to make)`);
  const look = (s: GameState): Record<string, Map<string, number>> => {
    const land = new Map<string, number>(), wages = new Map<string, number>(), prices = new Map<string, number>(), finds = new Map<string, number>(), rivals = new Map<string, number>();
    s.cities!.forEach((c, i) => { for (const d of Object.values(c.districts ?? {})) land.set(`${i}:${land.size}`, d.price); s.econ![i].wage.forEach((x, t) => wages.set(`${i}:${t}`, x)); });
    for (const [id, p] of Object.entries(s.market.price)) prices.set(id, p!);
    for (const id of Object.keys(s.ground ?? {})) finds.set(id, E.findGrade(s, id as 'M1', 0.5));
    for (const c of E.computersOf(s)) rivals.set(E.keyOf(c), c.facilities.reduce((a, f) => a + (f.count ?? 1) * f.level, 0));
    return { land, wages, prices, finds, rivals };
  };
  for (const [what, ids] of [['one large company', size.slice(0, 1)], ['fifty companies', size.filter((_, i) => i % 5 === 0).slice(0, 50)]] as const) {
    const s = copy(w);
    for (const id of ids) ok('freeze', E.freezeCompany(s, id));
    run(s, 12);
    const back = copy(s);
    for (const id of ids) ok('wake', E.wakeCompany(back, id));
    for (const weeks of [1, 3, 8]) {
      run(s, weeks); run(back, weeks);
      const a = look(s), b = look(back);
      console.log(` ${what} back, ${s.tick - w.tick - 12} weeks later: ` + Object.keys(a).map((k) => {
        const moved = [...a[k]].map(([id, x]) => ({ id, by: x ? (b[k].get(id) ?? 0) / x - 1 : 0 })).sort((p, q) => Math.abs(q.by) - Math.abs(p.by));
        return `${k} at most ${(100 * moved[0].by).toFixed(2)}% (${moved[0].id}), mean ${((100 * moved.reduce((n, m) => n + Math.abs(m.by), 0)) / moved.length).toFixed(3)}%`;
      }).join('; '));
    }
  }
}
