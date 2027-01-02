/**
 * Integer-cent double-entry ledger. Balances are stored debit-positive, so assets and
 * expenses are positive and liabilities, equity and revenue are negative. The books balance
 * when every account sums to zero, which `assertBalanced` checks.
 */
export const ACCOUNTS = [
  'cash', 'inventory', 'ppe', 'accumDep', 'land', 'surveys',
  'research', // research bought from others, less what is written off (researchSale.ts)
  'revolver', 'overdraft', 'taxLoan', 'taxesPayable', 'taxesDuePriorYear',
  'bonds', 'bondInterest', 'goodwill', 'acquisitionLoan', 'bondsHeld', // capital-markets:
  'absenceLoan', // what the government lent while the player was away (absence.ts)
  'paidIn', 'dividends',
  'revenue', 'cogs', 'wages', 'maintenance', 'sga', 'depreciation', 'interest',
  'propertyTax', 'incomeTax', 'disposal', 'freight', 'rent',
  'bondIncome', // capital-markets: coupons on bonds held, less losses on them
  'execPay', 'hiring', 'severance', // the executives (executives.ts)
] as const;
export type Account = (typeof ACCOUNTS)[number];
export type Ledger = Record<Account, number>;

export const ASSET_ACCOUNTS: Account[] = ['cash', 'inventory', 'ppe', 'accumDep', 'land', 'surveys', 'research', 'goodwill', 'bondsHeld']; // capital-markets: the last two
export const LIABILITY_ACCOUNTS: Account[] = ['revolver', 'overdraft', 'taxLoan', 'taxesPayable', 'taxesDuePriorYear', 'bonds', 'bondInterest', 'acquisitionLoan', 'absenceLoan']; // capital-markets: the three before the last
export const PNL_ACCOUNTS: Account[] = [
  'revenue', 'cogs', 'wages', 'maintenance', 'sga', 'depreciation', 'interest', 'propertyTax', 'incomeTax', 'disposal', 'freight', 'rent', 'bondIncome',
  'execPay', 'hiring', 'severance',
];

export type CashCategory = 'operating' | 'investing' | 'financing';
export type CashFlows = Record<CashCategory, number>;

export function newLedger(): Ledger {
  const l = {} as Ledger;
  for (const a of ACCOUNTS) l[a] = 0;
  return l;
}

export function assertCents(n: number, what = 'amount'): void {
  if (!Number.isSafeInteger(n)) throw new Error(`${what} is not a safe integer: ${n}`);
}

/** Posts one journal entry. Positive amounts are debits, negative are credits; they must net to zero. */
export function post(
  ledger: Ledger,
  lines: Partial<Record<Account, number>>,
  cf?: CashFlows,
  category: CashCategory = 'operating',
): void {
  let sum = 0;
  for (const [, v] of Object.entries(lines)) {
    assertCents(v as number);
    sum += v as number;
  }
  if (sum !== 0) throw new Error(`Unbalanced journal entry (${sum}): ${JSON.stringify(lines)}`);
  for (const [k, v] of Object.entries(lines)) ledger[k as Account] += v as number;
  if (cf && lines.cash) cf[category] += lines.cash;
}

export function assertBalanced(ledger: Ledger): void {
  let sum = 0;
  for (const a of ACCOUNTS) {
    assertCents(ledger[a], a);
    sum += ledger[a];
  }
  if (sum !== 0) throw new Error(`Ledger out of balance by ${sum} cents`);
}

export function totalAssets(l: Ledger): number {
  return ASSET_ACCOUNTS.reduce((s, a) => s + l[a], 0);
}
export function totalLiabilities(l: Ledger): number {
  return -LIABILITY_ACCOUNTS.reduce((s, a) => s + l[a], 0);
}
/** Book equity: paid-in capital plus cumulative earnings less dividends. */
export function equity(l: Ledger): number {
  return totalAssets(l) - totalLiabilities(l);
}
/** Cumulative pre-tax income to date. */
export function pretaxIncome(l: Ledger): number {
  return -PNL_ACCOUNTS.filter((a) => a !== 'incomeTax').reduce((s, a) => s + l[a], 0);
}
export function netIncome(l: Ledger): number {
  return -PNL_ACCOUNTS.reduce((s, a) => s + l[a], 0);
}

/** Value of a quantity held in milli-units at a price in cents per unit. */
export function valueOf(qtyMilli: number, priceCents: number): number {
  return Math.round((qtyMilli * priceCents) / 1000);
}

// --- calendar ---------------------------------------------------------------------------
export const SEASONS = ['Spring', 'Summer', 'Autumn', 'Winter'] as const;
export interface CalendarDate { year: number; month: number; week: number; season: number; seasonName: string }
/** Calendar position of tick n (1-based: tick 1 is Year 1, Month 1, Week 1). Tick 0 is the opening position. */
export function dateOf(tick: number): CalendarDate {
  const t = Math.max(0, tick - 1);
  const season = Math.floor((t % 48) / 12);
  return {
    year: Math.floor(t / 48) + 1,
    month: Math.floor((t % 48) / 4) + 1,
    week: (t % 4) + 1,
    season,
    seasonName: SEASONS[season],
  };
}
