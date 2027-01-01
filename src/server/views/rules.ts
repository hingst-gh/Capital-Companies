/** Who may see what: every ruling of the owner's on it is in this file. The views read it and decide nothing themselves. */

/** `listed` means once the company's shares are public. */
export type When = 'always' | 'listed' | 'never';

/**
 * What a player sees of a company that is not their own, besides its books (below). What is on no statement stays hidden: its stock of each
 * good, how many buildings it has, staff, how full they run, orders, waiting prices, limits, surveys and settings have no entry, as no view
 * reads them. Nor has what the computer-run companies mean to do: no view, catalog or preview tells when one will start to make a product, or the rule for it. Nor have its bonds on offer, its standing order for bonds, or its empty land that is not for sale.
 */
export const OTHER_COMPANY = {
  name: 'always',
  /** Run by a person or by the computer. */
  kind: 'always',
  products: 'always',
  cities: 'always',
  /** The industry, and the city, that most of its buildings are in. */
  industry: 'always',
  mainCity: 'always',
  /** Weeks since its books began. */
  age: 'always',
  rating: 'always',
  /** Its share of the sales of each product, by money and by units, in the last closed month and the one before. Null until the month has closed. */
  marketShare: 'always',
  /** The average price its goods went for last week, on the product's page. */
  householdPrice: 'always',
  /** How much it has in stock of what it offers us. The price, quality and city of the offer are always shown. */
  offerStock: 'never',
} satisfies Record<string, When>;

export type Period = 'month' | 'quarter' | 'year';
interface BookRules {
  /** The full income statement, balance sheet and cash flow, with every line its owner sees. Sent when a player opens them. */
  listedStatements: boolean; privateStatements: boolean;
  /** A few totals, sent with every view. */
  listedSummary: boolean; privateSummary: boolean;
  monthsLate: number; periods: readonly Period[]; summaryMonths: number;
}
/**
 * The books of a company that is not the player's own. `listed` means its shares are public, `private` is all others. They always end at a
 * month end that has closed: the month under way is never in them, whatever is set here.
 */
export const OTHER_BOOKS: BookRules = {
  listedStatements: true,
  privateStatements: false,
  listedSummary: true,
  privateSummary: false,
  /** 0 shows a month as soon as it has closed, 1 a month later, and so on. */
  monthsLate: 0,
  /** Statements are over each of these up to that month end, next to the period before and the same one a year earlier, as far as the books go back. */
  periods: ['month', 'quarter', 'year'],
  /** How many single months the summary lists. A computer-run company keeps 14. */
  summaryMonths: 12,
};
export const statementsShown = (listed: boolean): boolean => (listed ? OTHER_BOOKS.listedStatements : OTHER_BOOKS.privateStatements);
export const summaryShown = (listed: boolean): boolean => (listed ? OTHER_BOOKS.listedSummary : OTHER_BOOKS.privateSummary);

export const allowed = (rule: keyof typeof OTHER_COMPANY, listed: boolean): boolean => (OTHER_COMPANY[rule] as When) === 'always' || ((OTHER_COMPANY[rule] as When) === 'listed' && listed);
