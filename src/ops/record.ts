/**
 * What the live-operations report reads: one small, flat record of the world per tick. Everything else in src/ops works
 * on these records alone, so a server with many human companies can produce them its own way. `recordTick` is the
 * adapter for today's GameState. Money is integer cents. Company keys and founder ids are opaque: never parse them;
 * whether a company is run by a person is told only by its row's `human`.
 */
import { CCC, GRADE_NAMES } from '../data/finance.ts';
import type { Grade } from '../data/finance.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import { advancesOf } from '../engine/absence.ts';
import type { AdvanceKind } from '../engine/absence.ts';
import { bondsHeldBy, bondsIssuedBy, requiredBp } from '../engine/bonds.ts';
import { portfolioWorth } from '../engine/brokerage.ts';
import { complexity, countOf, founderNetWorth } from '../engine/company.ts';
import { keyOf, marketGrade } from '../engine/credit.ts';
import { K } from '../data/constants.ts';
import type { Deal } from '../engine/deals.ts';
import { assertBalanced, equity, netIncome, totalAssets, totalLiabilities } from '../engine/ledger.ts';
import { siteResult } from '../engine/sites.ts';
import { newFounder, tuitionPaid } from '../engine/skills.ts';
import type { Spans } from '../engine/skills.ts';
import { zeroSitePnl } from '../engine/state.ts';
import type { GameState } from '../engine/state.ts';
import { companiesOf, humansOf } from '../engine/realm.ts';

export interface FounderRow {
  id: string; companyKey: string;
  netWorth: number; personalCash: number; securities: number;
  skills: Spans; speed: Spans;
  /** Resets so far, and how many of them were not the founder's choice (failed, or taken over). */
  resets: number; forcedResets: number;
  grantOutstanding: number; tuition: number;
  /** The tick the company being run now was started, and the tick the founder was first seen. */
  runStart: number; joined: number;
  weeksAtCap: number;
  /** Complexity load against the cap (1 = at the cap). */
  load: number;
}
export interface CompanyRow {
  key: string; human: boolean; founderId?: string;
  cash: number; assets: number; liabilities: number; equity: number;
  /** Cumulative over this company's life: both start again from nothing at a reset. */
  revenue: number; netIncome: number;
  /**
   * Overhead booked so far, and the part of it that is the admin charge, which grows with the company's Complexity load.
   * The admin part is worked out week by week from the record before (overhead less the flat weekly amount and the share
   * of revenue), so it is 0 on a first record and counts only from there.
   */
  sga?: number; admin?: number;
  buildings: number;
  /** Distinct recipe tiers it operates, and how many distinct recipes. */
  tiers: string[]; recipes: number;
  overdraft: number; grade?: string;
  /** Assets equal liabilities plus equity, with every balance a whole number of cents. */
  balanced: boolean;
}
/** Human companies only. */
export interface BuildingRow {
  companyKey: string; id: number; recipe: string;
  /** Weeks since the building first appeared in a month-end close, so up to a month less than its true age. */
  ageTicks: number;
  /** Gross book, bought land included. */
  book: number;
  /** What it added before company-level costs over the last `ticksCovered` weeks (about 48), scaled to 48. */
  contributionYear: number;
  ticksCovered: number;
}
export interface ProductRow {
  id: string; price: number;
  /** Mean of up to the 12 prices before this one. */
  trailingPrice: number;
  /** Milli-units, like every quantity here. */
  offered: number; wanted: number; sold: number;
  /** The three that sold most this tick. */
  sellers: { key: string; units: number }[];
}
export type OpsEvent =
  | { kind: 'reset'; tick: number; founder: string; /** Not the founder's choice. */ forced: boolean; growth: number; points: number; payout: number; given: number; tax: number }
  /** What players dealt with each other or with the investors, and restart grants, as the engine wrote it down (`engine/deals.ts`). Most sales of shares and bonds are to the investors, and have no buyer. */
  | Deal
  /** One player's company or its founder holding the bonds of another player's company, told again every week. The latest event of a pair stands; face 0 closes it. Rates are averages by face. */
  | { kind: 'loan'; tick: number; lender: string; borrower: string; face: number; couponBp: number; marketBp: number }
  /** A founder's purchase of shares, for the limits on buying them. The same deal is there as a `security`. */
  | { kind: 'shares'; tick: number; buyer: string; company: string; fractionBought: number; fractionHeldAfter: number; price: number; market: number }
  /** `market`: what was bought for cash was worth this at the takeover price, before the premium for control. */
  | { kind: 'takeover'; tick: number; buyer: string; target: string; paid: number; market?: number }
  /**
   * A player erased their whole account. The erased founder is gone from the world, so only the server, which knows the
   * account, can say who they came back as (`next`) and what new starting money that brought (`grant`, cents).
   * Where they come back in a later week, the server tells of the wipe again then, with `next` and a grant of 0.
   */
  | { kind: 'wipe'; tick: number; founder: string; next?: string; grant: number }
  /** A direct transfer between founders or companies, if the server allows any. */
  | { kind: 'gift'; tick: number; from: string; to: string; amount: number }
  /** The government paid something for a company whose player is away (`engine/absence.ts`). */
  | { kind: 'advance'; tick: number; company: string; why: AdvanceKind; amount: number }
  /** A one-off cash movement with a known cause: listing proceeds, a share sale, a dividend, a buyout received. */
  | { kind: 'explained'; tick: number; founder: string; amount: number; why: string };
export type OpsEventOf<T extends OpsEvent['kind']> = Extract<OpsEvent, { kind: T }>;

export interface TickRecord {
  tick: number;
  /** Wall time the tick took to work out, in milliseconds. */
  ms?: number;
  founders: FounderRow[]; companies: CompanyRow[]; products: ProductRow[];
  /** Empty on ticks where building rows were left out. */
  buildings: BuildingRow[];
  /** What happened since the record before. */
  events: OpsEvent[];
}
export interface RecordOptions {
  /** Building rows are the bulk of a record: leave them out, take them at month ends (the default), or every tick. */
  buildings?: 'none' | 'monthly' | 'all';
  /** Deals struck at once since the week before, if the state has been saved and loaded since: a save does not hold them. */
  earlier?: readonly Deal[];
}

const YEAR = 48, MONTH = 4, TRAIL = 12, TOP = 3;

function isBalanced(c: GameState): boolean {
  try { assertBalanced(c.ledger); return true; } catch { return false; }
}

function buildingRows(c: GameState, key: string, out: BuildingRow[]): void {
  const firstSeen = new Map<number, number>();
  for (const h of c.history) for (const id of Object.keys(h.sites ?? {})) if (!firstSeen.has(Number(id))) firstSeen.set(Number(id), h.tick);
  // Month-end closes are all the engine keeps, so the year starts at the last one at least 48 weeks back.
  let yearAgo = c.history[0]?.tick ?? c.tick;
  for (const h of c.history) if (h.tick <= c.tick - YEAR) yearAgo = h.tick;
  for (const f of c.facilities) {
    const seen = firstSeen.get(f.id) ?? c.tick, ageTicks = c.tick - seen;
    const r = siteResult(c, f.pnl ? f : { ...f, pnl: zeroSitePnl() }, yearAgo, c.tick);
    const ticksCovered = Math.min(ageTicks, r.ticks);
    out.push({
      companyKey: key, id: f.id, recipe: f.recipe, ageTicks, book: f.book + (f.land?.cost ?? 0),
      contributionYear: ticksCovered > 0 ? Math.round((r.contribution * YEAR) / ticksCovered) : 0, ticksCovered,
    });
  }
}

/** Who among the players and their companies holds bonds of whose company, and who does no longer. */
function loansIn(s: GameState, prev?: TickRecord): OpsEventOf<'loan'>[] {
  const book = s.capital, people = humansOf(s), pairs = new Map<string, OpsEventOf<'loan'>>();
  if (book) for (const issuer of people) for (const b of bondsIssuedBy(book, keyOf(issuer))) {
    // Nobody lends to a company in default, so its rate is that of the worst grade that has one.
    const market = requiredBp(Math.min(CCC, marketGrade(issuer)) as Grade, Math.max(0, b.matures - s.tick));
    const add = (lender: string, face: number): void => {
      if (face <= 0) return;
      const pair = JSON.stringify([lender, b.issuer]), e = pairs.get(pair), all = (e?.face ?? 0) + face;
      pairs.set(pair, { kind: 'loan', tick: s.tick, lender, borrower: b.issuer, face: all, couponBp: ((e?.couponBp ?? 0) * (e?.face ?? 0) + b.couponBp * face) / all, marketBp: ((e?.marketBp ?? 0) * (e?.face ?? 0) + market * face) / all });
    };
    for (const c of people) { add(keyOf(c), b.held.companies?.[keyOf(c)] ?? 0); if (b.held.personal > 0 && c.founder) add(c.founder.id, bondsHeldBy(c, b.id)); }
  }
  const out = [...pairs.values()];
  for (const e of prev?.events ?? []) if (e.kind === 'loan' && e.face > 0 && !pairs.has(JSON.stringify([e.lender, e.borrower]))) out.push({ ...e, tick: s.tick, face: 0 });
  return out;
}

/**
 * The record of the week just resolved. Reads `s` and changes nothing; the same state and `prev` give the same record.
 * The work grows in step with the number of companies. (The engine's own net-worth and load helpers look through the
 * listings and terminals once per human company; a server with many players should index those.)
 *
 * The deals are those the state holds (`deals`) and those the caller kept. 'explained' events are left out, as the state keeps running
 * totals and not what moved this week, and so are gifts, as the game has none.
 */
export function recordTick(s: GameState, prev?: TickRecord, ms?: number, opts: RecordOptions = {}): TickRecord {
  const { tick } = s, mode = opts.buildings ?? 'monthly';
  const rec: TickRecord = { tick, ...(ms === undefined ? {} : { ms }), founders: [], companies: [], buildings: [], products: [], events: [] };
  const before = new Map((prev?.founders ?? []).map((f) => [f.id, f]));
  const sellers = new Map<string, { key: string; units: number }[]>();
  const companyBefore = new Map((prev?.companies ?? []).map((c) => [c.key, c]));

  for (const c of companiesOf(s)) {
    const key = keyOf(c), human = !c.ai, l = c.ledger;
    // Reading must not give a founder to a company that lacks one.
    const v = c.founder ? c : { ...c, founder: newFounder(`founder:${key}`) }, fo = v.founder!, founderId = human ? fo.id : undefined;
    const tiers = new Set<string>(), recipes = new Set<string>();
    let buildings = 0;
    for (const f of c.facilities) { tiers.add(RECIPES[f.recipe].tier); recipes.add(f.recipe); buildings += countOf(f); }
    const rowWas = companyBefore.get(key), revenueNow = 0 - l.revenue, weeks = prev ? tick - prev.tick : 0;
    const flat = rowWas && buildings > 0 ? K.sgaFixedWeekly * weeks + Math.round((revenueNow - rowWas.revenue) * K.sgaRevenueShare) : 0;
    const admin = rowWas && rowWas.sga !== undefined && l.sga >= rowWas.sga && revenueNow >= rowWas.revenue ? (rowWas.admin ?? 0) + Math.max(0, l.sga - rowWas.sga - flat) : 0;
    rec.companies.push({
      key, human, ...(founderId ? { founderId } : {}), sga: l.sga, admin,
      cash: l.cash, assets: totalAssets(l), liabilities: totalLiabilities(l), equity: equity(l), revenue: 0 - l.revenue, netIncome: netIncome(l),
      buildings, tiers: [...tiers].sort(), recipes: recipes.size, overdraft: 0 - l.overdraft,
      ...(c.credit ? { grade: GRADE_NAMES[c.credit.grade] } : {}), balanced: isBalanced(c),
    });
    for (const [id, fl] of Object.entries(c.flows)) {
      if (!fl || fl.sold <= 0) continue;
      const row = sellers.get(id);
      if (row) row.push({ key, units: fl.sold }); else sellers.set(id, [{ key, units: fl.sold }]);
    }
    if (!founderId) continue;

    const was = before.get(founderId);
    const chosen = (r: (typeof fo.resets)[number]): boolean => !r.forced && !r.soldTo;
    rec.founders.push({
      id: founderId, companyKey: key, netWorth: founderNetWorth(v), personalCash: c.personal.cash, securities: portfolioWorth(v),
      skills: { ...fo.skills }, speed: { ...fo.speed }, resets: fo.resets.length, forcedResets: fo.resets.filter((r) => !chosen(r)).length,
      grantOutstanding: fo.run.grant ?? 0, tuition: tuitionPaid(v), runStart: fo.run.startTick, joined: was?.joined ?? tick,
      weeksAtCap: fo.run.weeksAtCap, load: complexity(v).ratio,
    });
    if (was && fo.resets.length > was.resets) {
      for (const r of fo.resets.slice(was.resets)) rec.events.push({ kind: 'reset', tick: r.tick, founder: founderId, forced: !chosen(r), growth: r.growth, points: r.points, payout: r.payout, given: r.given, tax: r.tax });
    }
    if (mode === 'all' || (mode === 'monthly' && tick % MONTH === 0)) buildingRows(c, key, rec.buildings);
  }

  for (const d of [...(opts.earlier ?? []), ...(s.deals?.list ?? [])]) {
    rec.events.push({ ...d });
    if (d.kind === 'security' && d.what === 'shares' && d.buyer !== undefined && d.seller === undefined) rec.events.push({ kind: 'shares', tick: d.tick, buyer: d.buyer, company: d.issuer, fractionBought: d.fraction, fractionHeldAfter: d.heldAfter ?? d.fraction, price: d.price, market: d.market });
  }
  rec.events.push(...loansIn(s, prev));
  for (const a of advancesOf(s)) rec.events.push({ kind: 'advance', tick, company: a.company, why: a.why, amount: a.amount });
  if (prev) {
    // A deal struck between two ticks carries the earlier one's number, so that tick is looked at again.
    const known = new Set(prev.events.map((e) => (e.kind === 'takeover' ? `${e.tick}|${e.buyer}|${e.target}` : '')));
    for (const t of s.capital?.takeovers ?? []) {
      if (t.tick < prev.tick || known.has(`${t.tick}|${t.buyer}|${t.target}`)) continue;
      rec.events.push({ kind: 'takeover', tick: t.tick, buyer: t.buyer, target: t.target, paid: t.toFounder + (t.toOthers ?? 0), market: t.toFounder - t.premium + (t.toOthers ?? 0) });
    }
  }

  for (const id of ALL_PRODUCT_IDS) {
    const price = s.market.price[id];
    if (price === undefined) continue;
    const past = (s.market.history[id] ?? []).slice(-TRAIL - 1, -1), sold = sellers.get(id) ?? [];
    rec.products.push({
      id, price, trailingPrice: past.length ? Math.round(past.reduce((a, b) => a + b, 0) / past.length) : price,
      offered: s.offered?.[id] ?? 0, wanted: s.wanted?.[id] ?? 0, sold: sold.reduce((a, x) => a + x.units, 0),
      sellers: sold.sort((a, b) => b.units - a.units || (a.key < b.key ? -1 : 1)).slice(0, TOP),
    });
  }
  return rec;
}
