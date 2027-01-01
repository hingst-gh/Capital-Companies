/** The steps of the windows about money. Their keys, titles and introductions are in `other.ts`, under "money". */
import type { HelpStep } from '../types.ts';

/** The buttons at the end of a window. The live app keeps an order until the week ends, the sandbox acts at once. */
const confirm = (what: string, { live, sandbox }: { live: string; sandbox?: string }): HelpStep[] => [
  { id: 'confirm-live', title: 'Confirm or cancel', at: ['.wf'], only: 'live', what,
    why: `${live} CANCEL closes the window and changes nothing.` },
  ...(sandbox ? [{ id: 'confirm', title: 'Confirm or cancel', at: ['.wf'], only: 'sandbox', what, why: `${sandbox} CANCEL closes the window and changes nothing.` } satisfies HelpStep] : []),
];
const WAITS = 'A tap sends the order. It waits under your orders until the week ends, and can be taken back until then.';
const OFF = 'When it is off, a line of text says why.';
const AMOUNT = 'Type a number, or use the minus and the plus. MOST fills in the largest amount that is possible.';
/** Shown only while cash does not cover the cost. */
const SHORT: HelpStep = { id: 'short', title: 'Short of cash', at: ['.wf .pay'],
  what: 'The company has less cash than this costs. Here you say how to cover the rest.',
  why: 'Tap the credit line to borrow what is missing, if enough is left on it. The last choice leads to issuing a bond, which brings money only later.' };
const LOSS: HelpStep = { id: 'warning', title: 'You could lose the company', at: ['.wb .note.bad'],
  what: 'With this sale you would hold half of the company or less.',
  why: 'Whoever holds more than half can take a company over. A smaller number of shares makes the warning go away.' };
/** The list of figures in a window of the live app that has no strip on top. */
const figures = (what: string, why: string): HelpStep => ({ id: 'figures', title: 'What it would do', at: ['.wb > div:last-child'], what, why });

export const CREDIT_LINE: HelpStep[] = [
  { id: 'way', title: 'BORROW or REPAY', at: ['.wb .seg'],
    what: 'Whether you draw money from the credit line or pay it back.',
    why: 'Tap one to switch. Borrowing gives the company cash now, and repaying lowers the interest of each week.' },
  { id: 'amount', title: 'Amount', at: ['.wb .set'],
    what: 'How much you borrow or pay back. The small text shows the most that is possible today.', why: AMOUNT },
  figures('What the company would owe, the interest for each week, and the cash it would have. Where two figures stand side by side, the first is today and the second is afterwards.',
    'There is nothing to tap. It changes with the amount, so you can try different ones before you decide.'),
  ...confirm(`The button with the amount gives the order. ${OFF}`, { live: WAITS }),
];
export const TAKEOVER_LOAN: HelpStep[] = [
  { id: 'amount', title: 'Pay some of it early', at: ['.wb .set'],
    what: 'How much you pay back on top of the weekly payments.', why: AMOUNT },
  figures('What would still be owed, the interest for each week, and the cash the company would have left.',
    'There is nothing to tap. Paying early saves interest, but the cash is then no longer there for other things.'),
  ...confirm(`The button with the amount gives the order. ${OFF}`, { live: WAITS }),
];
export const PAY_TAX: HelpStep[] = [
  figures('The tax that is due, and what paying it does to the cash, the debt and the credit line of the company.',
    'There is nothing to tap. The bill is paid in full, as it cannot be split.'),
  SHORT,
  ...confirm(`The button with the amount pays the tax. ${OFF}`, { live: `${WAITS} Paying in time keeps the tax from becoming a loan with a fee.` }),
];
export const ISSUE_BOND: HelpStep[] = [
  { id: 'summary', title: 'The bond in short', at: ['.strip'],
    what: 'The cash the company would get, the interest it would pay, which is called the coupon, and the rating it would then have.',
    why: 'There is nothing to tap. These figures, and the lines in the window, change with every choice you make. A bond of a private company shows others its credit grade and the terms of the offer, and nothing else from its books.' },
  { id: 'amount', title: 'Amount', at: ['.wb > .set:nth-child(1)'],
    what: 'How much you want to borrow. Investors have only so much to lend, and the lines in the window show how much of your bond they would take.',
    why: 'Type a number, or use the minus and the plus. A larger bond brings more cash now and more interest to pay until it ends.' },
  { id: 'term', title: 'Paid back after', at: ['.wb > .set:nth-child(2)'],
    what: 'How long the company keeps the money. Until then it pays interest only, and at the end the whole sum at once.',
    why: 'Tap the time you want. A longer one puts the repayment off, and the least interest that investors accept can change with it.' },
  { id: 'coupon', title: 'Coupon', at: ['.wb > .set:nth-child(3)'],
    what: 'The interest you offer for a year. It begins at the least that investors accept from a company with your rating.',
    why: 'Use the plus to offer more, which can draw more buyers, and the minus to go back. It stays the same until the bond ends.' },
  { id: 'part', title: 'If it does not all sell', at: ['.wb > .set:nth-child(4)'],
    what: 'What happens when there are buyers for a part of the bond only.',
    why: 'SELL PART takes what there is and keeps the rest on offer. SELL NONE waits until all of it can be sold together.' },
  { id: 'advice', title: 'Bond or credit line?', at: ['.wb .read'],
    what: 'Your finance chief compares this bond with the credit line.',
    why: 'Tap it to read what each of them costs, and tap again to hide it.' },
  ...confirm(`The button with the amount puts the bond on offer. ${OFF}`, {
    live: 'A tap sends the order, which waits until the week ends. The cash comes when the bond is sold, and what nobody buys can be withdrawn.',
    sandbox: 'After a tap the bond is on offer. The cash comes when it is sold, at the start of a week, and what nobody buys can be withdrawn.' }),
];
export const REPAY_BOND: HelpStep[] = [
  figures('What ending the bond today would cost: the sum borrowed, the interest so far, and an extra charge for paying early.',
    'There is nothing to tap. Held against the time the bond would still run, it shows whether the interest you save is worth the charge.'),
  SHORT,
  ...confirm(`The button with the amount pays the bond back. ${OFF}`, { live: WAITS }),
];
export const HELD_BOND: HelpStep[] = [
  { id: 'amount', title: 'Amount to sell', at: ['.wb .set'],
    what: 'How much of this bond the company sells to investors. It can keep the rest.', why: AMOUNT },
  figures('What the bond pays, when it ends, what the company gave for it, and what it would get today.',
    'There is nothing to tap. Selling brings cash now and gives up the interest that was still to come.'),
  ...confirm(`The button with the amount sells it. ${OFF}`, { live: WAITS }),
];

/** In the live app a row of two choices stands before the limits while the buying is on, which moves them on by one. */
const limit = (n: number): string[] => [`.wb > .seg ~ .set:nth-of-type(${n + 1})`, `.wb > .set:nth-of-type(${n})`];
export const AUTO_BONDS: HelpStep[] = [
  { id: 'summary', title: 'So far', at: ['.strip'],
    what: 'How much the automatic buying has spent, what it may still spend, the bonds the company holds, and its cash.',
    why: 'There is nothing to tap. It pays from cash only, so it never makes the company borrow.' },
  { id: 'stop-live', title: 'KEEP BUYING or STOP BUYING', at: ['.wb > .seg'], only: 'live',
    what: 'Whether the company goes on buying bonds by itself.',
    why: 'Tap STOP BUYING and confirm it to turn the buying off. The bonds the company has already are kept, and go on paying interest.' },
  { id: 'interest', title: 'Least yearly interest', at: limit(1),
    what: 'The company buys a bond only if it pays this much interest or more.',
    why: 'Use the minus and the plus. A higher demand earns more from each bond, but fewer bonds meet it.' },
  { id: 'rating', title: 'Lowest rating', at: limit(2),
    what: 'The weakest credit rating you accept from a borrower. The better the rating, the likelier it is that the money comes back.',
    why: 'Use the minus and the plus. Weaker borrowers pay more interest, because lending to them is riskier.' },
  { id: 'term', title: 'Longest term', at: limit(3),
    what: 'The longest time for which the company lends its money.',
    why: 'Tap one. Until a bond ends, the money comes back early only if you sell the bond.' },
  { id: 'smallest', title: 'Smallest bond', at: limit(4),
    what: 'Bonds smaller than this are left alone. It is the size of the whole bond that counts, not the part you would buy.',
    why: 'Change it if you want to deal with larger borrowers only.' },
  { id: 'largest', title: 'Largest bond', at: limit(5),
    what: 'Bonds larger than this are left alone. Again it is the size of the whole bond that counts.',
    why: 'Change it if you want to keep away from very large borrowers.' },
  { id: 'spend', title: 'Spend at most, in all', at: limit(6),
    what: 'The limit for everything the automatic buying spends. Once it is reached, the buying pauses.',
    why: 'Set it to what the company can spare. The cash is gone from the account until the bonds are paid back or sold.' },
  { id: 'each', title: 'Lend one company at most', at: limit(7),
    what: 'The most the company lends to any one borrower.',
    why: 'A lower limit spreads the money over more borrowers, so that one of them failing hurts less.' },
  { id: 'stop', title: 'STOP BUYING', at: ['text:STOP BUYING'], only: 'sandbox',
    what: 'Turns the automatic buying off.',
    why: 'A tap ends it at once. The bonds the company has already are kept, and go on paying interest.' },
  ...confirm('The button starts the buying with these limits, or saves your changes to them. Saving starts the count of what is spent anew.', {
    live: 'A tap sends the order, which waits until the week ends. After that the company looks for bonds at the start of each week.',
    sandbox: 'It counts at once, and the company looks for bonds at the start of each week.' }),
];
export const AUTO_CREDIT: HelpStep[] = [
  { id: 'summary', title: 'So far', at: ['.strip'],
    what: 'What the automatic buying may borrow, how much of that it has used, what is free on the whole credit line, and what was not bought last week for lack of money.',
    why: 'There is nothing to tap. A cut means that buildings got less than they wanted.' },
  { id: 'how', title: 'How much', at: ['.wb .seg'],
    what: 'NONE keeps the weekly buying to the cash there is. AN AMOUNT lets it borrow up to a limit. WHOLE LINE lets it borrow all that is free.',
    why: 'Tap one. More credit keeps the buildings supplied in a lean week, and less keeps debt from growing without you.' },
  { id: 'amount', title: 'At most', at: ['.wb .set'],
    what: 'The limit for what the automatic buying may have borrowed at any time.',
    why: 'Type a number, or use the minus and the plus. Once it is paid back, it can be used again.' },
  { id: 'week', title: 'Last week', at: ['sec:Last week'],
    what: 'What the weekly buying did under the limit: what was cut, and who drew on the credit line. Fixed costs are bills such as wages, which may always use it.',
    why: 'There is nothing to tap. It shows whether the limit is too tight for what your buildings need.' },
  ...confirm('The button names the limit it sets.', { live: WAITS, sandbox: 'A tap sets the limit at once, for the weeks that follow.' }).filter((s) => s.only === 'sandbox'),
];

export const SELL_SHARES: HelpStep[] = [
  { id: 'summary', title: 'The sale in short', at: ['.strip'],
    what: 'Today\'s price, what buyers would pay for a share, how much that raises, and the part of the company you would still hold.',
    why: 'There is nothing to tap. Buyers can pay less than the price of today, and a larger sale can push what they pay down.' },
  { id: 'whose', title: 'Whose shares', at: ['.wb .seg'],
    what: 'New shares are made for the sale, and their cash goes to the company. Your own are ones you hold already, and their cash goes to you.',
    why: 'Tap one to switch. Either way your part of the company gets smaller.' },
  { id: 'number', title: 'How many', at: ['.wb .set'],
    what: 'The number of shares to sell. The small text shows how far you can go.', why: AMOUNT },
  LOSS,
  ...confirm(`The button names the number of shares it sells. ${OFF}`, { live: WAITS, sandbox: 'A tap sells them at once.' }),
];
export const GO_PUBLIC: HelpStep[] = [
  { id: 'summary', title: 'The sale in short', at: ['.strip'],
    what: 'What investors would pay for a share, the part of the company they would get, the cash that brings, and the part you would keep.',
    why: 'There is nothing to tap. You can look at these figures long before the company is ready.' },
  { id: 'conditions', title: 'Conditions', at: ['sec:Conditions'],
    what: 'What investors ask of a company before they buy its shares. Each line says whether it is met.',
    why: 'There is nothing to tap. Those marked NOT YET are what keeps the company private for now. Until they are all met, and for as long after that as you like, the company can stay private.' },
  { id: 'choice', title: 'Private or public', at: ['.wb'],
    what: 'A private company keeps its books and what it owns to itself, and all its profit is yours. A public one publishes its statements every month, and other shareholders get their part of every dividend.',
    why: 'Going public raises cash without debt, and lets you sell shares of your own. In a takeover a public company can also pay the other shareholders in its own shares, where a private one has to buy them all out for cash. The founder who is bought out gets cash either way.' },
  { id: 'new', title: 'New shares to sell', at: ['.wb > .set'],
    what: 'Shares that are made for the sale. Their cash goes to the company.',
    why: 'Use the minus and the plus, or type a number. More shares raise more cash and leave you a smaller part. The small text says how many keep you in control.' },
  { id: 'own', title: 'Your own shares to sell', at: ['.wb > .set + .set'],
    what: 'Shares out of those you hold today. Their cash goes to you, not to the company.',
    why: 'You can leave it at none. Selling some turns a part of your company into money of your own.' },
  { id: 'sale', title: 'The sale', at: ['sec:The sale'],
    what: 'How the price comes about: what the company is worth, into how many shares it is split, and what investors take off because the company is new to them.',
    why: 'The lines are there to read. They change with the two numbers of shares, so you can try what each choice would do.' },
  LOSS,
  ...confirm('GO PUBLIC sells the shares. It stays off until every condition is met and there are shares to sell.', { live: WAITS, sandbox: 'A tap does it at once.' }),
];
export const BUY_BACK: HelpStep[] = [
  { id: 'summary', title: 'The offer in short', at: ['.strip'],
    what: 'The market price of a share, what you offer for it, what that costs the company, and the part of it you would hold afterwards.',
    why: 'There is nothing to tap. For a company that is not on the market, there is nobody to buy from.' },
  { id: 'number', title: 'Shares wanted', at: ['.wb > .set'],
    what: 'How many shares the company offers to take back. The small text shows how many outside holders have.',
    why: 'Use the minus and the plus, or type a number. The fewer shares are left, the larger the part that each of them stands for.' },
  { id: 'premium', title: 'Over the market price', at: ['.wb > .set + .set'],
    what: 'How much more than the market price you offer. Holders hand in their shares only if that makes it worth their while.',
    why: 'Use the plus to get more shares handed in, and the minus to spend less. The lines in the window show how many they would hand in.' },
  SHORT,
  ...confirm(`The button makes the offer. ${OFF}`, { live: WAITS, sandbox: 'A tap buys the shares at once.' }),
];
export const DIVIDEND: HelpStep[] = [
  { id: 'summary', title: 'Who gets what', at: ['.strip'],
    what: 'What is paid out in all, for each share, to you, and to outside investors. While the company is private, all of it goes to you.',
    why: 'There is nothing to tap. Every share gets the same, so your part is as large as your part of the company.' },
  { id: 'amount', title: 'Amount', at: ['.wb .set'],
    what: 'How much cash the company pays to its owners. Lenders and the government can forbid more than a certain sum, and the window then says why.', why: AMOUNT },
  ...confirm(`The button with the amount pays the dividend. ${OFF}`, { live: `${WAITS} The money is then yours, and is taxed only when you close the company.`, sandbox: 'A tap pays it at once. The money is then yours, and is taxed only when you close the company.' }),
];
export const PUT_IN: HelpStep[] = [
  { id: 'amount', title: 'Amount', at: ['.wb .set'],
    what: 'How much of your own cash goes into the company.', why: AMOUNT },
  figures('What reaches the company and what is left to you. A certain sum goes in free of tax over the life of a company, and beyond it a tax is taken on the way.',
    'There is nothing to tap. The lines show how much can still go in free of tax, and what this amount would cost.'),
  ...confirm(`The button with the amount gives the order. ${OFF}`, { live: `${WAITS} Money comes back to you only as a dividend, by selling shares, or when you close the company.` }),
];
