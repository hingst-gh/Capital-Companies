/** The warning in the build window of both apps when a new building could not be kept running on the cash the build leaves. React and nothing else, as in `parts.tsx`: the figures are handed in. */

/** `openingCash` of the engine, or `firstWeeks` of the server's `build` preview. Money is cents. */
export interface FirstWeeks { weeks: number; cashLeft: number | null; credit: number | null; machines: number | null; cost: number | null; short: number | null }
/** What is said, or null when the cash is enough or nothing is known. `store`: it opens with goods on its shelves. */
export function cashShortWords(x: FirstWeeks | null | undefined, usd: (cents: number) => string, store = false): { head: string; text: string } | null {
  if (!x || !((x.short ?? 0) > 0) || x.cashLeft === null || x.cost === null) return null;
  const weeks = `first ${x.weeks} weeks of ${store ? 'goods, inputs' : 'inputs'} and wages here`;
  return {
    head: `About ${usd(x.short!)} short of the cash to run it.`,
    text: `After this build the company has ${usd(x.cashLeft)}${x.credit ? `, and automations may use ${usd(x.credit)} of credit` : ''}. ${x.machines ? `Its machines cost about ${usd(x.machines)}, and the ${weeks}` : `The ${weeks} cost`} about ${usd(x.cost)}, so it could stand idle for lack of cash. You can start with a cheaper building, let automations use more credit, or put in cash of your own.`,
  };
}
export function CashShort({ of, usd, store, toCredit, toDeposit }: { of: FirstWeeks | null | undefined; usd: (cents: number) => string; store?: boolean; /** Opens the limit on what automations may borrow. */ toCredit?: () => void; /** Opens the window that puts the founder's own cash in. */ toDeposit?: () => void }) {
  const said = cashShortWords(of, usd, store);
  return said && (
    <div role="alert" className="note" data-help="build-cash-short"><b>{said.head}</b> {said.text}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, margin: '6px 0 4px' }}><button type="button" className="btn" onClick={toCredit}>CREDIT FOR AUTOMATIONS</button><button type="button" className="btn" onClick={toDeposit}>PUT CASH IN</button></div>
    </div>
  );
}
