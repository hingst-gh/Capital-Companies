import { ACCOUNTS, equity, totalAssets, totalLiabilities } from './ledger.ts';
import type { Ledger, CashFlows } from './ledger.ts';
import type { GameState, Snapshot } from './state.ts';

export interface IncomeStatement {
  revenue: number; cogs: number; grossProfit: number; wages: number; maintenance: number; sga: number; freight: number;
  rent: number; depreciation: number; ebit: number; interest: number; propertyTax: number; disposal: number; /** capital-markets: from bonds held, after losses on them. */ bondIncome: number;
  pretax: number; incomeTax: number; netIncome: number;
}
export interface Statements {
  fromTick: number; toTick: number;
  income: IncomeStatement;
  balance: { cash: number; inventory: number; netPpe: number; /** Land the company owns, at what it paid. */ land: number; /** Fees of surveys under way, on offer or claimed and not built on yet. */ surveys: number; totalAssets: number; revolver: number; overdraft: number;
    taxLoan: number; taxesPayable: number; taxesDuePriorYear: number; /** capital-markets: */ bonds: number; bondInterest: number; acquisitionLoan: number; goodwill: number; bondsHeld: number; totalLiabilities: number; paidIn: number;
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
  const ebit = grossProfit - d.wages - d.maintenance - d.sga - d.freight - d.rent - d.depreciation - d.propertyTax;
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
      depreciation: d.depreciation, ebit, interest: d.interest, propertyTax: d.propertyTax, disposal: d.disposal, bondIncome: 0 - d.bondIncome,
      pretax, incomeTax: d.incomeTax, netIncome: pretax - d.incomeTax },
    balance: { cash: l.cash, inventory: l.inventory, netPpe: l.ppe + l.accumDep, land: l.land ?? 0, surveys: l.surveys ?? 0, totalAssets: totalAssets(l),
      revolver: -l.revolver, overdraft: -l.overdraft, taxLoan: -l.taxLoan, taxesPayable: -l.taxesPayable,
      taxesDuePriorYear: -l.taxesDuePriorYear, bonds: -l.bonds, bondInterest: -l.bondInterest, acquisitionLoan: -(l.acquisitionLoan ?? 0), goodwill: l.goodwill ?? 0, bondsHeld: l.bondsHeld ?? 0, /* capital-markets: */ totalLiabilities: totalLiabilities(l), paidIn: -l.paidIn,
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
export function sinceStart(s: GameState): Statements {
  return statementsBetween(s.history[0], live(s));
}
