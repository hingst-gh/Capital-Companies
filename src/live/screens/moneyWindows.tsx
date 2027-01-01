/** The windows of FUNDING and of moving money between the founder and the company. The controls and words are the sandbox's (`src/app/Funding.tsx`), the figures the server's. */
import { useState } from 'react';
import { gradeAt, gradePlace, rules } from '../catalog.ts';
import { bondCallLines, bondIssueLines, bondIssueMissing, bondIssueStrip, debtLines, depositLines, dividendLines, dividendStrip, earlyLines, gateLines, heldSaleLines, listingLines, listingStrip, newSharesLines, ownPart, ownSaleLines, saleStrip, standingLines, taxLines, tenderLines, tenderStrip, withdrawLines } from '../consequences.ts';
import { YEAR_WEEKS, gradeTone, many, manyShares, money, pct, rate, shares, short, timeLeft, usd } from '../format.ts';
import { effect, emptyRefusal, isEffect, niceStep, orEffect, preview } from '../preview.ts';
import type { PlayerView } from '../types.ts';
import { Choice, ExecRead, Setting, Strip } from '../ui.tsx';
import { ActionWindow, Items, ShareStepper, Stepper, dollarText as dollars, following, leftAfter, shortOf, useAsk, useFunded, useMoney } from '../window.tsx';
import { standingOrder } from './look.ts';

interface Base { v: PlayerView; onClose: () => void; done?: () => void }
type Funding = PlayerView['me']['funding'];
const SHARE = 1000;
const ENTER = 'Enter an amount.', ENTER_SHARES = 'Enter a number of shares.';
/** Bonds are sold in lots. Until the catalog is here, steps are of $1,000. */
const lotOf = (): number => (rules()?.bonds.lot ?? 1000_00) / 100;
const inYears = (weeks: number): string => `${Math.round((weeks / YEAR_WEEKS) * 10) / 10} YEARS`;

// --- debts ----------------------------------------------------------------------------------
export function CreditWindow({ v, start, onClose, done }: Base & { start: 'borrow' | 'repay' }) {
  const [kind, setKind] = useState(start), [typed, setTyped] = useState<number | null>(null), f = v.me.funding;
  const base = useAsk(preview('debt', { kind, amount: 100 })), all = base.figures?.most ?? 0, most = Math.floor(all / 100), n = typed ?? Math.min(50_000, most);
  // Paying off everything pays the cents, too.
  const amount = kind === 'repay' && n === most ? all : n * 100, p = useAsk(!base.figures ? 'soon' : n > 0 ? preview('debt', { kind, amount }) : null);
  return (
    <ActionWindow title="Credit line" cue={`${pct(f.rate)} a year`} onClose={onClose} done={done} answer={following(base, p)} order={{ name: kind, args: { amount } }} label={`${kind.toUpperCase()} ${usd(amount)}`}
      missing={base.current ? (n <= 0 && most <= 0 ? (kind === 'borrow' ? 'Nothing is left to draw.' : 'Nothing is owed on the line, or there is no cash to pay it with.') : emptyRefusal(n, most, ENTER, null)) : null}>
      <Choice label="What to do" value={kind} set={(k) => { setKind(k); setTyped(null); }} options={[['borrow', 'BORROW'], ['repay', 'REPAY']]} />
      <Stepper label="Amount" note={base.figures ? `at most ${dollars(most)}` : 'at most –'} off={!base.figures} value={n} set={setTyped} step={Math.max(1000, niceStep(most))} max={most} most={most} show={dollars} />
      <Items items={debtLines(p.figures, kind)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function LoanWindow({ v, row, onClose, done }: Base & { row: Funding['borrowed'][number] }) {
  const [typed, setTyped] = useState<number | null>(null), kind = 'repayTakeoverLoan' as const;
  const base = useAsk(preview('debt', { kind, amount: 100 })), all = base.figures?.most ?? 0, most = Math.floor(all / 100), n = typed ?? Math.min(100_000, most), amount = n === most ? all : n * 100, p = useAsk(!base.figures ? 'soon' : n > 0 ? preview('debt', { kind, amount }) : null);
  return (
    <ActionWindow title="Takeover loan" cue={`${pct(row.rate)} · ${timeLeft(row.weeksLeft)} left`} onClose={onClose} done={done} answer={following(base, p)} order={{ name: kind, args: { amount } }} label={`PAY ${usd(amount)} EARLY`}
      missing={base.current ? emptyRefusal(n, most, ENTER, `There is nothing to pay it with. The company has ${usd(v.me.money.cash)} in cash.`) : null}>
      <Stepper label="Pay some of it early" note={base.figures ? `at most ${dollars(most)}` : 'at most –'} off={!base.figures} value={n} set={setTyped} step={Math.max(1000, niceStep(most))} max={most} most={most} show={dollars} />
      <Items items={debtLines(p.figures, kind)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
/** The government's loan for an absence. It has no last week, so the window tells what paying early saves, not when the loan ends. */
export function AbsenceLoanWindow({ v, row, onClose, done }: Base & { row: Funding['borrowed'][number] }) {
  const [typed, setTyped] = useState<number | null>(null), kind = 'repayAbsenceLoan' as const;
  const base = useAsk(preview('debt', { kind, amount: 100 })), all = base.figures?.most ?? 0, most = Math.floor(all / 100), n = typed ?? Math.min(100_000, most), amount = n === most ? all : n * 100, p = useAsk(!base.figures ? 'soon' : n > 0 ? preview('debt', { kind, amount }) : null);
  return (
    <ActionWindow title="Government absence loan" cue={`${pct(row.rate)} a year`} onClose={onClose} done={done} answer={following(base, p)} order={{ name: kind, args: { amount } }} label={`REPAY ${usd(amount)} EARLY`}
      missing={base.current ? emptyRefusal(n, most, ENTER, `There is nothing to pay it with. The company has ${usd(v.me.money.cash)} in cash.`) : null}>
      <Stepper label="Repay early" note={base.figures ? `at most ${dollars(most)}` : 'at most –'} off={!base.figures} value={n} set={setTyped} step={Math.max(1000, niceStep(most))} max={most} most={most} show={dollars} />
      <Items items={earlyLines(p.figures, amount)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
/** Taxes are paid in full or not at all. A server without the preview tells what the order does to the money, and what is short is then what is due beyond the cash it says is there. */
export function TaxWindow({ v, onClose, done }: Base) {
  const { due: owed, graceWeeksLeft } = v.me.money.tax, known = owed ?? 0;
  const p = useFunded((credit) => { const args = credit ? { credit } : {}; return known > 0 ? orEffect(preview('payTaxes', args), effect('payTaxes', args)) : null; }, (x) => ({ funds: isEffect(x) ? shortOf(x, known) : x }));
  const m = useMoney('payTaxes', {}, p), x = p.figures && !isEffect(p.figures) ? p.figures : null, due = x?.due ?? known;
  return (
    <ActionWindow title="Pay the taxes due" cue={due > 0 ? `${many(graceWeeksLeft, 'week')} left` : undefined} onClose={onClose} done={done} answer={p} pay={{ ...leftAfter(p, m), rate: v.me.funding.rate }} missing={due > 0 ? null : 'No taxes are due.'}
      label={`PAY ${usd(due)}`} order={{ name: 'payTaxes', args: p.pay.credit > 0 ? { credit: p.pay.credit } : {} }}>
      <Items items={taxLines(m.figures, due, p.pay.need)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function BondWindow({ v, notes, onClose, done }: Base & { notes: boolean }) {
  const R = rules()?.bonds, lot = lotOf(), least = (R?.min ?? lot * 100) / 100, terms = (R?.termWeeks ?? [5 * YEAR_WEEKS]).map((t) => t / YEAR_WEEKS), f = v.me.funding;
  const [typed, setTyped] = useState<number | null>(null), [years, setYears] = useState(terms[0]), [extra, setExtra] = useState(0), [mode, setMode] = useState<'all' | 'partial'>('partial');
  // The coupon is kept as what is offered over the least investors take, because that least differs by term and moves with the rating.
  const probe = useAsk(preview('bondIssue', { amount: least * 100, years, coupon: 0, mode })), q = probe.figures, floor = q?.leastCoupon ?? 0, top = Math.max(least, Math.floor((q?.canTake ?? 0) / 100 / lot) * lot);
  const n = typed ?? (q ? Math.min(200_000, top) : 0), p = useAsk(!q || !probe.current ? 'soon' : n > 0 ? preview('bondIssue', { amount: n * 100, years, coupon: floor + extra / 10_000, mode }) : null), x = p.figures;
  const advice = `The credit line costs ${pct(f.rate)} and can be repaid any week, but its rate moves with the rating.${x ? ` This bond costs ${rate(x.order.couponBp / 10_000)} for ${years} years, plus the selling fee, and leaves the line free for a bad month.` : ''}`;
  return (
    <ActionWindow title="Issue a bond" cue={`rated ${f.gradeName}`} onClose={onClose} done={done} answer={following(probe, p)} missing={q && n <= 0 ? ENTER : p.current ? bondIssueMissing(x) : null} strip={<Strip cells={bondIssueStrip(x, f.provisional)} />}
      label={`OFFER ${usd(n * 100)} BOND`} order={{ name: 'issueBond', args: x?.order ?? { face: n * 100, termTicks: years * YEAR_WEEKS, couponBp: 0, mode } }}>
      <Stepper label="Amount" note={`steps of ${dollars(lot)}, from ${dollars(least)}`} off={!q} value={n} set={setTyped} step={n >= 1_000_000 ? 100_000 : 10_000} show={dollars} width={90} />
      <Setting label="Paid back after"><Choice label="Paid back after" value={years} set={setYears} options={terms.map((t) => [t, `${t} YEARS`])} /></Setting>
      <Stepper label="Coupon" note={!q ? 'yearly interest' : q.leastCoupon === null ? 'no bonds at this rating' : `${q.grade} pays ${rate(floor)} or more`} off={!q || q.leastCoupon === null} value={extra} set={setExtra} step={25} max={q?.mostCoupon == null ? 0 : Math.round((q.mostCoupon - floor) * 10_000)} typed={false} width={90} show={(bp) => (!q ? '–' : q.leastCoupon === null ? 'n/a' : rate(floor + bp / 10_000))} />
      <Setting label="If it does not all sell"><Choice label="If it does not all sell" value={mode} set={setMode} options={[['partial', 'SELL PART'], ['all', 'SELL NONE']]} /></Setting>
      <Items items={bondIssueLines(x, f.provisional)} dim={x !== null && !p.current} />
      {notes && <ExecRead role="CFO" ask="Bond or credit line?" text={advice} />}
    </ActionWindow>
  );
}
export function CallWindow({ v, row, onClose, done }: Base & { row: Funding['borrowed'][number] }) {
  const id = row.id!, p = useFunded((credit) => preview('bondCall', { id, credit }), (x) => ({ funds: x }));
  return (
    <ActionWindow title="Pay a bond back early" cue={`${rate(row.rate)} a year`} onClose={onClose} done={done} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={`PAY BACK${p.figures ? ` ${usd(p.figures.total)}` : ''}`} order={{ name: 'callBond', args: { id, ...(p.pay.credit > 0 ? { credit: p.pay.credit } : {}) } }}>
      <Items items={bondCallLines(p.figures, row)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function WithdrawWindow({ offer: o, onClose, done }: Omit<Base, 'v'> & { offer: Funding['offers'][number] }) {
  const args = { id: o.id }, p = useAsk(effect('withdrawOffer', args));
  return <ActionWindow title="Withdraw a bond offer" cue={`${rate(o.couponBp / 10_000)} a year`} onClose={onClose} done={done} answer={p} label="WITHDRAW THE OFFER" order={{ name: 'withdrawOffer', args }}><Items items={withdrawLines(o)} /></ActionWindow>;
}

// --- bonds of others ------------------------------------------------------------------------
export function HeldSaleWindow({ held: h, onClose, done }: Omit<Base, 'v'> & { held: Funding['bondsHeld'][number] }) {
  const all = h.face / 100, [n, setN] = useState(all), lot = lotOf(), args = { id: h.id, face: n * 100 }, p = useAsk(n > 0 ? preview('heldBondSale', args) : null);
  return (
    <ActionWindow title={`Bond of ${h.issuer?.name ?? 'a company'}`} cue={<>rated <span className={gradeTone(h.gradeName)}>{h.gradeName}</span></>} onClose={onClose} done={done} answer={p} missing={n <= 0 ? ENTER : null} label={`SELL ${usd(n * 100)} TO INVESTORS`} order={{ name: 'sellHeldBond', args }}>
      <Stepper label="Amount to sell" note={`steps of ${dollars(lot)}`} value={n} set={setN} step={lot} max={all} most={all} show={dollars} />
      <Items items={heldSaleLines(p.figures, h)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
/** What the company buys by itself. The filters choose the bonds, the limits how much of them. */
export function StandingWindow({ v, onClose, done }: Base) {
  const w = standingOrder(v), R = rules()?.bonds, lot = lotOf(), worstOf = gradePlace('D') - 1, terms = R?.termWeeks ?? [w?.maxTerm ?? 5 * YEAR_WEEKS], cash = v.me.money.cash;
  const [on, setOn] = useState<'on' | 'off'>('on'), [minCouponBp, setRate] = useState(w?.minCouponBp ?? 600), [worst, setWorst] = useState<number>(w?.worstGrade ?? 3), [maxTerm, setTerm] = useState(w?.maxTerm ?? terms[0]);
  const [least, setLeast] = useState((w?.minFace ?? R?.min ?? lot * 100) / 100), [largest, setLargest] = useState((w?.maxFace ?? 10_000_000_00) / 100), [limit, setLimit] = useState((w?.limit ?? 500_000_00) / 100), [each, setEach] = useState((w?.perIssuer ?? 100_000_00) / 100);
  const terms_ = { minCouponBp, worstGrade: worst, minFace: least * 100, maxFace: largest * 100, maxTerm, limit: limit * 100, perIssuer: each * 100 }, order = (on === 'off' ? null : terms_) as Extract<Parameters<typeof effect<'setBondOrder'>>[1], object>['order'], p = useAsk(effect('setBondOrder', { order }));
  const stepOf = (n: number): number => Math.max(lot, niceStep(n)), held = v.me.money.statements.toDate.balance.bondsHeld;
  return (
    <ActionWindow title="Automatic buying" cue={w ? 'on' : 'off'} onClose={onClose} done={done} answer={p} label={on === 'off' ? 'STOP BUYING' : w ? 'SAVE CHANGES' : 'START BUYING'} order={{ name: 'setBondOrder', args: { order } }} strip={<Strip cells={[
      ['Spent', money(w?.spent ?? 0), w ? `of $${short(w.limit)}` : 'not started'], ['Left', w ? money(w.limit - w.spent) : '–', 'to spend', '', w && w.limit - w.spent < lot * 100 ? 'amber' : ''], ['Bonds held', money(held), 'at cost'], ['Cash', money(cash), 'the company'],
    ]} />}>
      <p className="sub" style={{ margin: '8px 0' }}>When a week starts, your company buys new bonds that meet all of this and that household savings leave over. It pays from its cash only, and never lends to a company that has lent to yours.</p>
      {w && <Choice label="Automatic buying" value={on} set={setOn} options={[['on', 'KEEP BUYING'], ['off', 'STOP BUYING']]} />}
      {on === 'on' && <>
        <Stepper label="Least yearly interest" note="more is always accepted" value={minCouponBp} set={setRate} step={25} max={10_000} typed={false} show={(x) => rate(x / 10_000)} />
        <Stepper label="Lowest rating" note="better ones are always accepted" off={worstOf < 0} value={worstOf - worst} set={(x) => setWorst(worstOf - x)} step={1} max={worstOf} typed={false} show={(x) => gradeAt(worstOf - x)} />
        <Setting label="Longest term"><Choice label="Longest term" value={maxTerm} set={setTerm} options={terms.map((t) => [t, inYears(t)])} /></Setting>
        <Stepper label="Smallest bond" note="size of the whole offer" value={least} set={setLeast} step={stepOf(least)} show={dollars} width={90} />
        <Stepper label="Largest bond" note="size of the whole offer" value={largest} set={setLargest} step={stepOf(largest)} show={dollars} width={90} />
        <Stepper label="Spend at most, in all" note={`company cash ${usd(cash)}`} value={limit} set={setLimit} step={stepOf(limit)} show={dollars} width={90} />
        <Stepper label="Lend one company at most" value={each} set={setEach} step={stepOf(each)} show={dollars} width={90} />
      </>}
      <Items items={standingLines(order as Parameters<typeof standingLines>[0], w?.spent ?? 0)} />
    </ActionWindow>
  );
}

// --- shares of the own company --------------------------------------------------------------
/** New shares raise cash for the company, the founder's own raise cash for the founder. A company that is not listed yet goes public here. */
export const SellSharesWindow = (p: Base & { start: 'new' | 'own' }) => (p.v.me.funding.shares.listed ? <MoreShares {...p} /> : <GoPublic {...p} />);
function MoreShares({ v, start, onClose, done }: Base & { start: 'new' | 'own' }) {
  const [who, setWho] = useState(start), [typed, setTyped] = useState<number | null>(null), f = v.me.funding, fresh = who === 'new', held = f.shares.holders.find((h) => h.id === 'founder')?.shares ?? 0;
  const name = fresh ? 'newShares' : 'ownShareSale', base = useAsk(preview(name, { n: 1 })), most = base.figures?.most ?? 0, top = fresh ? most : held, step = niceStep(most || top), n = typed ?? Math.min(most, step * 10);
  const p = useAsk(!base.figures ? 'soon' : n > 0 ? preview(name, { n }) : null), x = p.figures, dim = x !== null && !p.current;
  return (
    <ActionWindow title="Sell shares" cue={`${pct(ownPart(f))} is yours`} onClose={onClose} done={done} answer={following(base, p)} missing={base.current ? emptyRefusal(n, most, ENTER_SHARES, base.refusal) : null} strip={<Strip cells={saleStrip(x, fresh, f)} />}
      label={`SELL ${manyShares(n).toUpperCase()}`} order={{ name: fresh ? 'followOn' : 'sellFounderShares', args: { n } }}>
      <Choice label="Whose shares" value={who} set={(w) => { setWho(w); setTyped(null); }} options={[['new', 'NEW, FOR THE COMPANY'], ['own', 'YOUR OWN']]} />
      <ShareStepper label={fresh ? 'New shares' : 'Your shares'} note={!base.figures ? 'at most –' : fresh ? `at most ${shares(most)} in one sale` : `up to ${shares(most)} is safe`} off={!base.figures} value={n} set={setTyped} step={step} max={top} most={most} />
      <Items items={fresh ? newSharesLines(x as Parameters<typeof newSharesLines>[0], f) : ownSaleLines(x as Parameters<typeof ownSaleLines>[0], f)} dim={dim} />
    </ActionWindow>
  );
}
function GoPublic({ v, onClose, done }: Base) {
  const [typed, setTyped] = useState<number | null>(null), [own, setOwn] = useState(0), gates = v.me.funding.shares.gates;
  const base = useAsk(preview('listing', { newShares: 0, founderShares: own })), b = base.figures, least = Math.ceil((b?.leastNew ?? 0) / SHARE) * SHARE, fresh = typed ?? least, args = { newShares: fresh, founderShares: own };
  const p = useAsk(b && base.current ? preview('listing', args) : 'soon'), q = p.figures ?? b, whole = (n: number | undefined): number => Math.floor((n ?? 0) / SHARE) * SHARE, mostNew = whole(q?.mostNew), step = niceStep(Math.max(mostNew, SHARE * 10));
  return (
    <ActionWindow title="Go public" cue={`${gates.filter((g) => g.ok).length} of ${gates.length} conditions met`} onClose={onClose} done={done} answer={following(base, p)} strip={<Strip cells={listingStrip(p.figures)} />} label="GO PUBLIC" order={{ name: 'goPublic', args }}>
      <Items items={gateLines(q?.gates ?? gates, q?.quarters ?? null)} />
      <div className="grp">The sale</div>
      <ShareStepper label="New shares to sell" note={q ? `${shares(least)} to ${shares(mostNew)} · up to ${shares(whole(q.keepNew))} keeps control` : 'for the company'} off={!q} value={fresh} set={setTyped} step={step} max={Math.max(least, mostNew)} />
      <ShareStepper label="Your own shares to sell" note="the cash goes to you" off={!q} value={own} set={setOwn} step={step} max={q?.shares ?? 0} />
      <Items items={listingLines(p.figures)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function BuybackWindow({ v, onClose, done }: Base) {
  const f = v.me.funding, outside = f.shares.holders.reduce((a, h) => a + (h.id === 'founder' ? 0 : h.shares), 0), cap = rules()?.shares.tenderMaxPremium ?? 0.5;
  const [typed, setTyped] = useState<number | null>(null), [premium, setPremium] = useState(20), n = typed ?? Math.min(outside, 10_000 * SHARE), none = n <= 0;
  // With nothing to offer for, the smallest offer says why.
  const p = useFunded((credit) => preview('tender', { n: Math.max(1, n), premium: premium / 100, credit }), (x) => ({ funds: none ? null : x })), x = none ? null : p.figures;
  return (
    <ActionWindow title="Buy back shares" cue="an offer to all holders" onClose={onClose} done={done} answer={p} pay={{ ...p, rate: f.rate }} missing={none && p.current ? emptyRefusal(n, outside, ENTER_SHARES, 'Nobody else holds shares of your company.') : null} strip={<Strip cells={tenderStrip(x)} />}
      label={`OFFER FOR ${manyShares(n).toUpperCase()}`} order={{ name: 'buyback', args: { n, premium: premium / 100, ...(p.pay.credit > 0 ? { credit: p.pay.credit } : {}) } }}>
      <ShareStepper label="Shares wanted" note={`outside holders have ${shares(outside)}`} off={outside <= 0} value={n} set={setTyped} step={niceStep(Math.max(1, outside))} max={outside} />
      <Stepper label="Over the market price" note={`from 0% to ${pct(cap, 0)}`} value={premium} set={setPremium} step={5} max={Math.round(cap * 100)} typed={false} show={(k) => `${k}%`} />
      <Items items={tenderLines(x, n, f)} dim={x !== null && !p.current} />
    </ActionWindow>
  );
}

// --- between the founder and the company ----------------------------------------------------
export function DividendWindow({ v, onClose, done }: Base) {
  const [typed, setTyped] = useState<number | null>(null), cash = v.me.money.cash, base = useAsk(preview('dividend', { amount: 100 })), most = Math.floor(Math.max(0, base.figures?.most ?? 0) / 100), n = typed ?? Math.min(10_000, most), amount = n * 100;
  const p = useAsk(!base.figures ? 'soon' : n > 0 ? preview('dividend', { amount }) : null), why = base.figures?.limit ?? base.refusal;
  return (
    <ActionWindow title="Pay a dividend" cue={`company cash ${usd(cash)}`} onClose={onClose} done={done} answer={following(base, p)} missing={base.current ? emptyRefusal(n, most, ENTER, why && `${why}.`) : null} strip={<Strip cells={dividendStrip(p.figures, v.me.funding.shares.listed)} />} label={`PAY ${usd(amount)}`} order={{ name: 'payDividend', args: { amount } }}>
      <Stepper label="Amount" note={base.figures ? `at most ${dollars(most)} now` : 'at most –'} off={!base.figures} value={n} set={setTyped} step={Math.max(100, niceStep(most))} max={Math.max(0, Math.floor(cash / 100))} most={most} show={dollars} />
      <Items items={dividendLines(p.figures)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function DepositWindow({ v, onClose, done }: Base) {
  const own = v.me.founder.wealth.ownCash, most = Math.max(0, Math.floor(own / 100)), [n, setN] = useState(Math.min(10_000, most)), amount = n * 100, p = useAsk(n > 0 ? preview('inject', { amount }) : null);
  return (
    <ActionWindow title="Put cash in" cue={`own cash ${usd(own)}`} onClose={onClose} done={done} answer={p} missing={emptyRefusal(n, most, ENTER, 'You have no cash of your own to put in.')} label={`PUT IN ${usd(amount)}`} order={{ name: 'inject', args: { amount } }}>
      <Stepper label="Amount" note="yours to the company" value={n} set={setN} step={niceStep(most)} max={most} most={most} show={dollars} />
      <Items items={depositLines(p.figures)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
