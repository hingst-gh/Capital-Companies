/** Who may see what: every ruling of the owner's on it is in this file. The views read it and decide nothing themselves. */

/** `listed` means once the company's shares are public. */
export type When = 'always' | 'listed' | 'never';

/**
 * A private company's books and what it owns are hidden from other players: that is what staying private is for. What the world needs to know
 * of it, such as that a lane is open or that land is taken, shows without a name. Sums that only it is in would tell how much it has: `room.ts`
 * says when what can be made in a city, what companies use, and the room of ports and airfields, are left out or rounded, and `shares.ts` does so for the market.
 *
 * What a player sees of a company that is not their own, besides its books (below). What is on no statement stays hidden: its stock of each
 * good, how many buildings it has, staff, how full they run, orders, waiting prices, limits, surveys and settings have no entry, as no view
 * reads them. Nor has what the computer-run companies mean to do: no view, catalog or preview tells when one will start to make a product, or the rule for it. Nor have its bonds on offer, its standing order for bonds, or its empty land that is not for sale. Who
 * sells the goods and used machines on offer, or licenses its research, is always told, private or not: an offer to everybody is public, and people have to know whom they deal with.
 */
export const OTHER_COMPANY = {
  name: 'always',
  /** Run by a person or by the computer. */
  kind: 'always',
  /** What its finished buildings sell, and the cities they stand in. */
  products: 'listed',
  cities: 'listed',
  /** The industry, and the city, that most of its buildings are in. */
  industry: 'always',
  mainCity: 'listed',
  /** Calendar weeks since its books began. Weeks it stood still count, so the number does not tell that its player is away. */
  age: 'always',
  /** Its credit rating, and the same while it has bonds on offer or outstanding: whoever lends to it has to know. The second adds to the first. */
  rating: 'listed',
  ratingWithBonds: 'always',
  /** Its share of the sales of each product, by money and by units, in the last closed month and the one before. Null until the month has closed. The
   * companies this hides are one row without a name on the product's page, and `shares.ts` says when parts of the market are rounded for their sake. */
  marketShare: 'listed',
  /** The average price its goods went for last week, on the product's page. Never: it is of the running month, which no books show. */
  householdPrice: 'never',
  /** Whose stores they are on a city's list of stores. The list itself, with the standard and prestige of each, is for all to see, as shoppers see them.
   * It has one line for a company and a store format, so it never says how many of them a company has. */
  storeOwner: 'listed',
  /** Who owns a sea or air lane. The lane itself is on the map for all. */
  laneOwner: 'listed',
  /** How much it has in stock of what it offers us. The price, quality, city and seller of the offer are always shown. Source Now gives
   * limits instead of amounts wherever those would tell the stock (`boundedSource` in `previews.ts`). */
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
/** A private company on the boards of other players. `placeOnly`: its name and place, without the figure. `hidden`: it is not there, and nothing tells that it is missing. */
export type PrivateRank = 'placeOnly' | 'hidden';
/**
 * The leaderboards (`ranks.ts`). A player always sees their own figures exactly, and those of listed companies. Each switch says what they see of the others.
 * On the four boards of companies it is about private ones. `placeOnly` still tells something of their books: the figure lies between those of the
 * listed companies before and after. `hidden` tells nothing. The owner has not chosen between the two yet, so the closer one holds.
 * `wealth` is the founders' own money outside their own company, so it is no part of any company's books and everybody is on it: `rounded` gives two
 * digits that count, `hidden` the place only. The order goes by the exact figures either way, so of two that look alike the first has more.
 */
export const RANKS: { wealth: 'rounded' | 'hidden'; largest: PrivateRank; profit: PrivateRank; growth: PrivateRank; research: PrivateRank } = {
  wealth: 'rounded',
  largest: 'hidden',
  profit: 'hidden',
  growth: 'hidden',
  /** Only how many products a company leads in, never which. For a listed company this is told although it is on no statement. */
  research: 'hidden',
};

export const statementsShown = (listed: boolean): boolean => (listed ? OTHER_BOOKS.listedStatements : OTHER_BOOKS.privateStatements);
export const summaryShown = (listed: boolean): boolean => (listed ? OTHER_BOOKS.listedSummary : OTHER_BOOKS.privateSummary);

export const allowed = (rule: keyof typeof OTHER_COMPANY, listed: boolean): boolean => (OTHER_COMPANY[rule] as When) === 'always' || ((OTHER_COMPANY[rule] as When) === 'listed' && listed);
