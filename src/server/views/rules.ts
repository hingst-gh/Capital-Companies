/** Who may see what: every ruling of the owner's on it is in this file. The views read it and decide nothing themselves. */

/** `listed` means once the company's shares are public. */
export type When = 'always' | 'listed' | 'never';

/** What a player sees of a company that is not their own. Its cash, orders, waiting prices, limits, finds, staff and settings have no entry: no view reads them. Nor its bonds on offer, the bonds it holds and its standing order for them, or its empty land that is not for sale. */
export const OTHER_COMPANY = {
  name: 'always',
  /** Run by a person or by the computer. */
  kind: 'always',
  products: 'always',
  cities: 'always',
  rating: 'always',
  statements: 'listed',
  /** The cash line of those statements, and their cash flows. Hidden, cash is only given together with stock, survey fees and bonds held. */
  statementCash: 'never',
  /** The average price its goods went for last week, on the product's page. What share of the market it sold is not shown. */
  householdPrice: 'always',
  /** How much it has in stock of what it offers us. The price, quality and city of the offer are always shown. */
  offerStock: 'never',
} satisfies Record<string, When>;

/** How many closed quarters of statements are shown, as far as the books go back: a computer-run company keeps 13 months, which can be three. */
export const STATEMENT_QUARTERS = 4;

export const allowed = (rule: keyof typeof OTHER_COMPANY, listed: boolean): boolean => (OTHER_COMPANY[rule] as When) === 'always' || ((OTHER_COMPANY[rule] as When) === 'listed' && listed);
