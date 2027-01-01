/**
 * Pages and windows that lie over a tab. Their help opens with "?" while they are open; the walk from page to page leaves them out.
 * A window is known by its title (`window`), or by a data-help-page attribute inside it where the title is a name. The first that fits wins, so
 * narrower ones stand before wider ones, and `window` comes last.
 */
import type { HelpPage } from '../types.ts';

const page = (key: string, title: string, intro: string, more: Partial<HelpPage> = {}): HelpPage => ({ key, title, intro, steps: [], ...more });
const LIVE = { only: 'live' } as const, SANDBOX = { only: 'sandbox' } as const;

export const OTHER: HelpPage[] = [
  // --- full pages ---
  page('building', 'A BUILDING', 'One of your buildings: how it is doing, and everything you can set for it.'), // both
  page('company', 'A COMPANY', 'One company as anybody may look it up. All figures are as of its last closed month.'), // both, its tab SUMMARY
  page('company/INCOME', 'A COMPANY · INCOME', 'What this company sold, what that cost, and the profit that was left.'), // both
  page('company/BALANCE', 'A COMPANY · BALANCE', 'What this company owns and what it owes.'), // both
  page('company/CASH FLOW', 'A COMPANY · CASH FLOW', 'Where the cash of this company came from, and where it went.'), // both
  page('frozen', 'YOUR COMPANY IS FROZEN', 'Your company stood still while you were away. This page says what happened meanwhile, and how it goes on.', LIVE),
  page('sign-in', 'SIGN-IN SETTINGS', 'Who is signed in on this device, and the ways you can sign in.', LIVE),

  // --- settings ---
  page('settings', 'SETTINGS', 'How the game shows its numbers, the name of your company, and your account.', { window: ['Settings'] }), // both
  page('window/erase', 'START OVER COMPLETELY', 'Erases the company and you as its founder. It cannot be undone.', { window: ['Start over completely'] }), // both
  page('window/google', 'UNLINK GOOGLE', 'Removes the link between your account and Google. Your company stays as it is.', { window: ['Unlink Google'], ...LIVE }),
  page('window/sign-out', 'SIGN OUT EVERYWHERE', 'Signs your account out on every device. Your company stays as it is.', { window: ['Sign out everywhere'], ...LIVE }),
  page('window/tuning', 'TUNING', 'The numbers behind the game, for testing. They are not part of playing.', { window: ['Dev tuning'], ...SANDBOX }),
  page('window/orders', 'YOUR ORDERS', 'The orders that wait for the end of the week, and what became of the last ones.', { window: ['Your orders'], ...LIVE }),
  page('window/away', 'WHILE YOU WERE AWAY', 'What was sold or paid off while your company was frozen.', { window: ['Debts paid off', 'Investments sold'], ...LIVE }),

  // --- buildings ---
  page('window/build', 'BUILD THIS', 'Everything about one kind of building before you pay for it: where it would stand, what it costs, and what it might earn.'), // both, by data-help-page
  page('window/pay', 'CASH DOES NOT COVER THIS', 'The company has less cash than this costs. Here you choose how to pay for the rest, or leave it.', { window: ['cue:paid at once'], ...SANDBOX }), // in the live app it is part of each window
  page('window/source', 'SOURCE NOW', 'Buys what your buildings need right away, instead of at the end of the week.', { window: ['Source Now'] }), // both
  page('window/finish', 'FINISH NOW', 'Completes what is under construction at once.', { window: ['Finish now'], ...LIVE }),
  page('window/buying', 'BUYING AN INPUT', 'Who offers something your building needs, and the limits on what you pay for it.', { window: ['Buying ·'] }), // both
  page('window/selling', 'SELLING A PRODUCT', 'What you charge for one product, everywhere you make it.', { window: ['… · selling'] }), // both
  page('window/machines', 'MACHINES', 'The machines of one building: how many it holds, and the limits on buying more.', { window: ['Machines ·'] }), // both
  page('window/sell-machine', 'SELL A MACHINE', 'Takes one machine out of the building and sells it.', { window: ['Sell a machine'], ...LIVE }),
  page('window/expand', 'EXPAND A BUILDING', 'Makes a building larger, so that it can produce more.', { window: ['Expand '], ...LIVE }),
  page('window/automate', 'AUTOMATE A BUILDING', 'Pays for equipment that lets the same work be done in fewer hours.', { window: ['Automate '], ...LIVE }),
  page('window/take-out', 'TAKE OUT AN UPGRADE', 'Removes an upgrade from a building.', { window: ['Take out '], ...LIVE }),
  page('window/deposit', 'SEARCH FOR A DEPOSIT', 'Looks for better ground for a building that lives off what is in it.', { window: ['Search for a new deposit'], ...LIVE }), // the sandbox asks only when cash is short
  page('window/divest', 'SELL A BUILDING', 'Sells a building for good, and shows what you would get for it.', { window: ['cue:for good'], ...LIVE }),

  // --- land ---
  page('window/survey', 'ORDER A SURVEY', 'Sends people out to look for good ground. What they find is uncertain.', { window: ['Order a survey'] }), // both
  page('window/finds', 'SURVEY FINDS', 'What your survey found. You decide for each piece of ground whether to take it.', { window: ['Survey finds', 'cue:… finds', 'cue:… find'] }), // both
  page('window/listed', 'LAND FROM THE PUBLIC LIST', 'A piece of ground that anybody can take, with what it costs.', { window: ['cue:… wk on the list'], ...LIVE }),
  page('window/offered', 'LAND SOLD BY A COMPANY', 'A piece of land that another company wants to sell.', { window: ['cue:sold by a company'], ...LIVE }),
  page('window/take-land', 'TAKE LAND', 'Buys or rents empty land from the city.', { window: ['Take land'], ...LIVE }),
  page('window/ask-land', 'SELL LAND TO A COMPANY', 'Offers empty land of yours to other companies at the price you name.', { window: ['Sell to another company'] }), // both
  page('window/return-land', 'GIVE LAND BACK', 'Sells land to the city, or ends its lease.', { window: ['cue:… units'], ...LIVE }),

  // --- freight ---
  page('window/close-lane', 'CLOSE A LANE', 'Gives up a sea or air lane of yours.', { window: ['Close sea lane', 'Close air lane'], ...LIVE }),
  page('window/close-terminal', 'CLOSE A PORT OR AIRFIELD', 'Gives up a port or an airfield of yours, and shows what you get for it.', { window: ['Close our '], ...LIVE }),
  page('window/lane', 'OPEN A LANE', 'A regular ship or plane between two cities, which earns the freight of the goods on it.', { window: ['Sea lane', 'Air lane'], ...LIVE }),
  page('window/terminal', 'A PORT OR AIRFIELD', 'A port or airfield of your own, which earns handling fees.', { window: ['Our ', 'New '], ...LIVE }),

  // --- money ---
  page('window/credit-line', 'CREDIT LINE', 'The loan that is always open: you draw on it and pay it back as you like.', { window: ['Credit line'], ...LIVE }),
  page('window/takeover-loan', 'TAKEOVER LOAN', 'The loan that paid for taking over a company.', { window: ['Takeover loan'], ...LIVE }),
  page('window/pay-tax', 'PAY THE TAXES DUE', 'Pays the tax of the year that has ended.', { window: ['Pay the taxes due'], ...LIVE }),
  page('window/issue-bond', 'ISSUE A BOND', 'Borrows from investors for a fixed time at a fixed rate.', { window: ['Issue a bond'] }), // both
  page('window/repay-bond', 'PAY A BOND BACK EARLY', 'Ends a loan from investors before its time, and shows what that costs.', { window: ['Pay a bond back early'], ...LIVE }),
  page('window/withdraw-bond', 'WITHDRAW A BOND OFFER', 'Takes back a bond that has not been sold yet.', { window: ['Withdraw a bond offer'], ...LIVE }),
  page('window/held-bond', 'A BOND THE COMPANY HOLDS', 'A loan your company has made to another company.', { window: ['Bond of '], ...LIVE }),
  page('window/auto-bonds', 'AUTOMATIC BUYING', 'Lets the company put spare cash into bonds by itself, within limits you set.', { window: ['Automatic buying'] }), // both
  page('window/auto-credit', 'CREDIT FOR AUTOMATIONS', 'How far the automatic buying of your buildings may use the credit line.', { window: ['Credit the automations may use'], ...SANDBOX }),
  page('window/sell-shares', 'SELL SHARES', 'Raises money by giving others a part of the company.', { window: ['Sell shares'] }), // both
  page('window/go-public', 'GO PUBLIC', 'Puts the shares of the company on the market, where anybody can buy them.', { window: ['Go public'] }), // both
  page('window/buy-back', 'BUY BACK SHARES', 'Uses cash of the company to take shares back from their holders.', { window: ['Buy back shares'] }), // both
  page('window/dividend', 'PAY A DIVIDEND', 'Shares out cash of the company among its owners, you included.', { window: ['Pay a dividend'] }), // both
  page('window/put-in', 'PUT CASH IN', 'Moves money of your own into the company.', { window: ['Put cash in'], ...LIVE }),

  // --- your own investments, and the end of a company ---
  page('window/trade-shares', 'BUY OR SELL SHARES', 'Trades shares of another company with your own money. It happens at once.', { window: ['… · shares'] }), // both
  page('window/trade-bond', 'BUY OR SELL A BOND', 'Trades a bond of another company with your own money. It happens at once.', { window: ['… · bond'] }), // both
  page('window/close', 'CLOSE THE COMPANY', 'The last check before this company is closed for good.', { window: ['Close '] }), // both

  // --- markets ---
  page('window/city', 'A CITY', 'The people of one city: their work, their pay, and what they spend it on.', SANDBOX), // by data-help-page; a panel in the live app
  page('window/product', 'A PRODUCT', 'One product: its price, how much of it is sold, and what it is made from.', SANDBOX), // by data-help-page; a panel in the live app

  page('window', 'A WINDOW', 'A window over the page you were on. Closing it at the top takes you back there.'), // any other, such as a course or an upgrade
];
