import { K } from '../data/constants.ts';
import { ACCOUNTS, PNL_ACCOUNTS, equity, totalAssets, totalLiabilities } from './ledger.ts';
import type { Ledger, CashFlows } from './ledger.ts';
import type { GameState, Snapshot } from './state.ts';

export interface IncomeStatement {
  revenue: number; cogs: number; grossProfit: number; wages: number; maintenance: number; sga: number; freight: number;
  /** The executives: their weekly pay, the fees for raising them, and what was paid when they left. */
  execPay: number; hiring: number; severance: number;
  rent: number; depreciation: number; ebit: number; interest: number; propertyTax: number; disposal: number; /** capital-markets: from bonds held, after losses on them. */ bondIncome: number;
  pretax: number; incomeTax: number; netIncome: number;
}
export interface Statements {
  fromTick: number; toTick: number;
  income: IncomeStatement;
  balance: { cash: number; inventory: number; netPpe: number; /** Land the company owns, at what it paid. */ land: number; /** Fees of surveys under way, on offer or claimed and not built on yet. */ surveys: number; /** Research bought from others, less what is written off. */ research: number; totalAssets: number; revolver: number; overdraft: number;
    taxLoan: number; taxesPayable: number; taxesDuePriorYear: number; /** capital-markets: */ bonds: number; bondInterest: number; acquisitionLoan: number; /** What the government lent while the player was away. */ absenceLoan: number; goodwill: number; bondsHeld: number; totalLiabilities: number; paidIn: number;
    retained: number; equity: number };
  cash: CashFlows & { net: number };
}

function diff(a: Ledger, b: Ledger): Ledger {
  const d = {} as Ledger;
  for (const k of ACCOUNTS) d[k] = (b[k] ?? 0) - (a[k] ?? 0);
  return d;
}

export function statementsBetween(from: Snapshot, to: Snapshot): Statements {
  const d = diff(from.ledger, to.ledger);
  const l = to.ledger;
  const revenue = -d.revenue;
  const grossProfit = revenue - d.cogs;
  const ebit = grossProfit - d.wages - d.maintenance - d.sga - d.freight - d.rent - d.depreciation - d.propertyTax - d.execPay - d.hiring - d.severance;
  const pretax = ebit - d.interest - d.disposal - d.bondIncome;
  const eq = equity(l);
  const cf = {
    operating: to.cf.operating - from.cf.operating,
    investing: to.cf.investing - from.cf.investing,
    financing: to.cf.financing - from.cf.financing,
  };
  return {
    fromTick: from.tick, toTick: to.tick,
    income: { revenue, cogs: d.cogs, grossProfit, wages: d.wages, maintenance: d.maintenance, sga: d.sga, freight: d.freight, rent: d.rent,
      execPay: d.execPay, hiring: d.hiring, severance: d.severance,
      depreciation: d.depreciation, ebit, interest: d.interest, propertyTax: d.propertyTax, disposal: d.disposal, bondIncome: 0 - d.bondIncome,
      pretax, incomeTax: d.incomeTax, netIncome: pretax - d.incomeTax },
    balance: { cash: l.cash, inventory: l.inventory, netPpe: l.ppe + l.accumDep, land: l.land ?? 0, surveys: l.surveys ?? 0, research: l.research ?? 0, totalAssets: totalAssets(l),
      revolver: -l.revolver, overdraft: -l.overdraft, taxLoan: -l.taxLoan, taxesPayable: -l.taxesPayable,
      taxesDuePriorYear: -l.taxesDuePriorYear, bonds: -l.bonds, bondInterest: -l.bondInterest, acquisitionLoan: -(l.acquisitionLoan ?? 0), absenceLoan: -(l.absenceLoan ?? 0) || 0, goodwill: l.goodwill ?? 0, bondsHeld: l.bondsHeld ?? 0, /* capital-markets: */ totalLiabilities: totalLiabilities(l), paidIn: -l.paidIn,
      retained: eq + l.paidIn, equity: eq },
    cash: { ...cf, net: cf.operating + cf.investing + cf.financing },
  };
}

function live(s: GameState): Snapshot {
  return { tick: s.tick, ledger: s.ledger, cf: s.cf };
}
/** Statements for the trailing `ticks` weeks, snapped to monthly closes. */
export function trailing(s: GameState, ticks: number): Statements {
  const target = s.tick - ticks;
  let from = s.history[0];
  for (const h of s.history) if (h.tick <= target) from = h;
  return statementsBetween(from, live(s));
}
/** A time the company stood still: after week `from` up to week `to`, or until now. `at` is the profit and loss accounts when it began; once over, `was` is what they moved by. */
export interface Rest { from: number; to?: number; at?: Partial<Ledger>; was?: Partial<Ledger> }
const pnlOf = (l: Ledger): Partial<Ledger> => Object.fromEntries(PNL_ACCOUNTS.map((a) => [a, l[a]]));
/** The company stands still from the coming week on. */
export function beginRest(s: GameState): void { (s.rests ??= []).push({ from: s.tick, at: pnlOf(s.ledger) }); }
/** It goes on from the coming week. */
export function endRest(s: GameState): void {
  const r = s.rests?.at(-1);
  if (!r?.at) return;
  const was: Partial<Ledger> = {};
  for (const a of PNL_ACCOUNTS) { const d = s.ledger[a] - (r.at[a] ?? 0); if (d) was[a] = d; }
  s.rests![s.rests!.length - 1] = { from: r.from, to: s.tick, was };
}
const lengthOf = (s: GameState, r: Rest): number => (r.to ?? s.tick) - r.from;
/** How far the realm's wages follow a company's jobs: a part more each week after an absence, so that many returning in one week do not make them jump. */
export function backShare(s: GameState): number {
  const back = s.rests?.at(-1)?.to;
  return back === undefined ? 1 : Math.min(1, (s.tick - back + 1) / K.absencePhaseTicks);
}
/** Weeks the company has stood still since its books began. */
export const restWeeks = (s: GameState): number => (s.rests ?? []).reduce((a, r) => a + lengthOf(s, r), 0);
/** The same as `trailing`, for the last `ticks` weeks in which the company ran. Weeks it stood still, and what they brought in and cost, are left out. */
export const working = (s: GameState, ticks: number): Statements => statementsBetween(workedFrom(s, ticks), live(s));
/** The close from which the last `ticks` weeks in which the company ran are counted. */
export function workedFrom(s: GameState, ticks: number): Snapshot {
  const rests = s.rests ?? [];
  const after = (tick: number): Rest[] => rests.filter((r) => r.from >= tick), still = (tick: number): number => after(tick).reduce((a, r) => a + lengthOf(s, r), 0);
  let from = s.history[0];
  for (const h of s.history) {
    if (rests.some((r) => h.tick > r.from && h.tick < (r.to ?? s.tick + 1))) continue;
    if (s.tick - h.tick - still(h.tick) >= ticks) from = h;
  }
  // The close is moved on by what the company did while it stood still, so that only the weeks it ran are left between it and now.
  const ledger = { ...from.ledger };
  for (const r of after(from.tick)) for (const a of PNL_ACCOUNTS) ledger[a] = (ledger[a] ?? 0) + (r.was ? r.was[a] ?? 0 : s.ledger[a] - (r.at?.[a] ?? 0));
  return { ...from, tick: from.tick + still(from.tick), ledger };
}
export function sinceStart(s: GameState): Statements {
  return statementsBetween(s.history[0], live(s));
}
