/** FIN, FUNDING: what the company owes, who owns it and how lenders rate it, with borrowing, bonds, shares and dividends. */
import { useEffect, useState } from 'react';
import { K } from '../data/constants.ts';
import { D, F, GRADE_NAMES, SHARE } from '../data/finance.ts';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';
import { Choice, ExecRead, Ln, Note, Panel, Row, Screen, Sec, Setting, ShareStepper, Stepper, Strip, Table, To, Window, count, fewShares, gradeTone, many, manyShares, money, monthYear, niceStep, one, pct, price, rate, shares, short, timeLeft, usd, usePay, useSpend } from './kit.tsx';
import type { Act, KitPrefs } from './kit.tsx';

const doing = (act: Act, done: () => void) => (r: string | null): void => { act(r); if (r === null) done(); };
const dollars = (n: number): string => '$' + count(n);
type Win = 'bond' | 'standing' | 'sell' | 'buyback' | 'dividend' | 'auto' | null;

export function Funding({ s, ui, act, openTax, start, started }: { s: GameState; ui: KitPrefs; act: Act; openTax: () => void; /** A window another screen asked for, and what to call once it is open. */ start: 'bond' | 'auto' | null; started: () => void }) {
  const v = E.fundingView(s), [sel, setSel] = useState<string | null>(null), [win, setWin] = useState<Win>(null);
  useEffect(() => { if (start) { setSel(null); setWin(start); started(); } }, [start]);
  const pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null), auto = E.autoCreditView(s), idOf = (r: E.BorrowedRow) => r.kind + (r.id ?? '');
  const offers = E.offersOf(s), held = E.heldBondsOf(s), order = s.bondOrder, offer = offers.find((o) => 'offer' + o.id === sel), lent = held.find((h) => 'held' + h.id === sel);
  const row = v.borrowed.find((r) => idOf(r) === sel), holder = v.shares.holders.find((h) => h.id === sel);
  const names: Record<E.BorrowedRow['kind'], string> = { creditLine: 'Credit line', bond: 'Bond', takeoverLoan: 'Takeover loan', absenceLoan: 'Government absence loan', taxLoan: 'Government tax loan', overdraft: 'Overdraft' };
  const nameOf = (r: E.BorrowedRow): string => (r.kind === 'bond' ? `Bond, ${one((r.term ?? 0) / K.ticksPerYear).replace('.0', '')} years` : names[r.kind]);
  const subOf = (r: E.BorrowedRow): string => r.kind === 'creditLine' ? 'repay any time' : r.kind === 'bond' ? `issued ${monthYear(E.dateOf(r.issued ?? 0))}` : r.kind === 'overdraft' ? 'at a penalty rate' : r.kind === 'absenceLoan' ? 'interest + profit share' : 'repaid weekly';
  const value = (d: E.RatingDriver): string => d.value === null ? '–' : d.unit === 'ratio' ? pct(d.value) : d.unit === 'times' ? `${one(d.value)}x` : d.value > 96 ? 'over 2 yr' : `${one(d.value)} wk`;
  const points = (n: number): string => (n < 40 ? 'bad' : n < 50 ? 'amber' : n >= 75 ? 'good' : '');
  const weakest = [...v.drivers].sort((a, b) => a.points - b.points)[0], pool = E.poolView(s);
  const read = `${v.debt > 0 ? `The company owes ${money(v.debt)}, ${pct(v.debt / Math.max(1, v.debtCap), 0)} of the most a ${v.gradeName} rating allows.` : 'The company owes nothing.'} ${v.provisional ? 'It is too young to be scored, so it is rated BBB for now.' : `What holds the rating back most: ${weakest.name.toLowerCase()}.${v.down ? ` It falls to ${v.down.gradeName} under ${v.down.score} points.` : ''} The best a company this size can have is ${v.sizeCap}.`} You can draw up to half of what the buildings, machines and land would fetch plus 40% of the stock.${pool ? ` Household savings have ${money(pool.weekLeft)} left for new bonds and shares this week.` : ''}`;
  return (
    <>
      <Screen chosen={sel} strip={<Strip cells={[
        ['Rating', v.gradeName, v.provisional ? 'new company' : `${Math.round(v.ratedScore)} of 100`, '', gradeTone(v.gradeName)], ['Line rate', pct(v.rate), `base + ${one(v.spread * 100)}`],
        ['Unused', money(v.unused), `of ${short(v.limit)}`], ['Debt', money(v.debt), `cap ${short(v.debtCap)}`, v.debt > v.debtCap ? 'bad' : ''],
      ]} />} dock={
        row ? (row.kind === 'creditLine' ? <CreditPanel key="line" s={s} act={act} onClose={close} start="borrow" />
          : row.kind === 'bond' ? <BondPanel s={s} act={act} row={row} title={nameOf(row)} onClose={close} />
          : row.kind === 'takeoverLoan' || row.kind === 'absenceLoan' ? <LoanPanel title={names[row.kind]} s={s} act={act} row={row} onClose={close} />
          : <Panel title={names[row.kind]} cue={`${pct(row.rate)} a year`} onClose={close} foot={row.kind === 'taxLoan' ? <button className="btn" onClick={openTax}>OPEN TAX</button> : <button className="btn" onClick={() => setSel('repay')}>REPAY THE CREDIT LINE</button>}>
            <Ln label="Owed">{usd(row.owed)}</Ln>{row.next && <Ln label="Next payment">{usd(row.next.amount)} in {row.next.weeks} wk</Ln>}
            <p className="sub" style={{ margin: '8px 0 0' }}>{row.kind === 'overdraft' ? 'Cash and the credit line ran out. New cash pays this back first.' : `Last year's tax that was not paid in time. It pays itself back over ${row.weeksLeft} more weeks.`}</p>
          </Panel>)
          : offer ? <OfferPanel s={s} act={act} offer={offer} onClose={close} />
          : lent ? <HeldBondPanel key={lent.id} s={s} act={act} h={lent} onClose={close} />
          : sel === 'borrow' || sel === 'repay' ? <CreditPanel key={sel} s={s} act={act} onClose={close} start={sel} />
          : holder ? <Panel title={holder.id === 'founder' ? 'Your shares' : 'Outside investors'} cue={`${pct(holder.part)} of the company`} onClose={close} foot={holder.id === 'founder' ? <button className="btn" onClick={() => setWin('sell')}>SELL SHARES</button> : <button className="btn" onClick={() => setWin('buyback')}>BUY BACK</button>}>
            <Ln label="Shares">{v.shares.listed || holder.shares === 0 ? shares(holder.shares) : 'all, not listed'}</Ln><Ln label="Worth">{usd(holder.worth)}</Ln><Ln label="Dividends, last year">{usd(holder.paidYear)}</Ln>
            <p className="sub" style={{ margin: '8px 0 0' }}>{holder.id === 'founder' ? 'While you hold more than half, nobody can take the company from you.' : 'Household savings, invested through a fund. It gets its part of every dividend.'}</p></Panel>
          : <div className="six">{([['BORROW', () => setSel('borrow')], ['REPAY', () => setSel('repay')], ['ISSUE BOND', () => setWin('bond')], [v.shares.listed ? 'SELL SHARES' : 'GO PUBLIC', () => setWin('sell')], ['BUY BACK', () => setWin('buyback')], ['PAY DIVIDEND', () => setWin('dividend')]] as [string, () => void][]).map(([t, go]) => <button key={t} className="btn" onClick={go}>{t}</button>)}</div>
      }>
        <Standing s={s} />
        <Sec title="Money borrowed" right={v.allDebt > v.debt ? `${money(v.allDebt)} in all` : undefined} />
        <Table cols={[['Source', 32], ['Owed', 22], ['Rate', 13], ['Next pay', 18], ['Left', 15]]}>
          {v.borrowed.map((r) => <Row key={idOf(r)} sel={sel === idOf(r)} tap={() => pick(idOf(r))} head={{ text: nameOf(r), sub: subOf(r) }}
            cells={[money(r.owed), pct(r.rate), r.next ? { text: money(r.next.amount), sub: r.kind === 'bond' ? `in ${r.next.weeks} wk` : 'each wk' } : '–', r.weeksLeft === null ? (r.kind === 'absenceLoan' ? 'no end date' : 'open') : timeLeft(r.weeksLeft)]} />)}
        </Table>
        <Sec title="Credit for automations" right="CFO · for weekly buying" />
        <Table cols={[['Limit', 39], ['Used', 21], ['Left', 21], ['Cut', 19]]}>
          <Row tap={() => { close(); setWin('auto'); }} head={{ text: 'They may use', sub: auto.allowed === null ? 'the whole line' : auto.allowed === 0 ? 'none, cash only' : `up to ${money(auto.allowed)}` }} cells={[money(auto.drawn), money(auto.left), auto.lastWeek ? { text: money(auto.lastWeek.short), sub: 'last week', tone: auto.lastWeek.short > 0 ? 'amber' : '' } : '–']} />
        </Table>
        {offers.length > 0 && <>
          <Sec title="Your bonds on offer" right="sold next week" />
          <Table cols={[['Offer', 31], ['Unsold', 23], ['Rate', 14], ['Next week', 32]]}>
            {offers.map((o) => <Row key={o.id} sel={sel === 'offer' + o.id} tap={() => pick('offer' + o.id)} head={{ text: `Bond, ${o.termTicks / K.ticksPerYear} years`, sub: o.posted === s.tick ? 'made this week' : 'tried again weekly' }} cells={[money(o.face), pct(o.couponBp / 10_000), o.likely > 0 ? { text: `sells ${short(o.likely)}`, tone: 'good' } : { text: 'no buyer yet', tone: 'amber' }]} />)}
          </Table>
        </>}
        {s.capital && <>
          <Sec title="Bonds held" right={held.length ? money(s.ledger.bondsHeld) : 'lent to others'} />
          <Table cols={[['Borrower', 39], ['Lent', 21], ['Rate', 18], ['Left', 22]]}>
            {held.map((h) => <Row key={h.id} sel={sel === 'held' + h.id} tap={() => pick('held' + h.id)} head={{ text: E.nameOfId(E.worldOf(s), h.issuer), sub: `rated ${h.gradeName}` }} cells={[money(h.face), pct(h.couponBp / 10_000), timeLeft(h.weeksLeft)]} />)}
            <Row tap={() => { close(); setWin('standing'); }} head={{ text: 'Automatic buying', sub: order ? `from ${pct(order.minCouponBp / 10_000)}, ${GRADE_NAMES[order.worstGrade]} or better` : 'new bonds of others' }} cells={[order ? { text: money(order.spent), sub: `of ${short(order.limit)}` } : '–', '', !order ? 'OFF' : order.limit - order.spent < F.bondLot ? { text: 'USED UP', tone: 'amber' } : { text: 'ON', tone: 'good' }]} />
          </Table>
        </>}
        {v.shares.listed ? <>
          <Sec title={`Shares, ${price(v.shares.price ?? 0)} each`} right={v.shares.change === null ? undefined : `${pct(v.shares.change, 1, true)} ${v.shares.sinceListing ? 'since listing' : `in ${timeLeft(v.shares.changeWeeks)}`}`} />
          <Table cols={[['Holder', 27], ['Shares', 20], ['Part', 14], ['Worth', 21], ['Paid / yr', 18]]}>
            {v.shares.holders.map((h) => <Row key={h.id} sel={sel === h.id} tap={() => pick(h.id)} head={h.id === 'founder' ? { text: 'You', sub: 'the founder' } : { text: 'Outside', sub: 'investors' }} cells={[fewShares(h.shares), pct(h.part), money(h.worth), money(h.paidYear)]} />)}
          </Table>
        </> : <>
          <Sec title="Shares, not on the market" right={`${v.shares.gates.length - v.shares.unmet.length} of ${v.shares.gates.length} met`} />
          <Table low cols={[['To go public', 82], ['', 18]]}>
            {v.shares.gates.map((g) => <Row key={g.id} head={g.text} cells={[g.ok ? { text: 'MET', tone: 'good' } : { text: 'NOT YET', tone: 'amber' }]} />)}
          </Table>
        </>}
        <Sec title="Rating, looked at monthly" right={v.up && !v.provisional ? `${v.up.gradeName} from ${v.up.score} points` : undefined} />
        <Table low cols={[['Driver', 44], ['Now', 20], ['Points', 18], ['Counts', 18]]}>
          {v.drivers.map((d) => <Row key={d.id} head={d.name} cells={[value(d), { text: String(Math.round(d.points)), tone: points(d.points) }, pct(d.weight, 0)]} />)}
          {v.notches.map((n) => <Row key={n.id} head={n.why} cells={['', { text: `−${n.count} grade${n.count > 1 ? 's' : ''}`, tone: 'bad' }, '']} />)}
        </Table>
        {ui.notes && <div style={{ paddingTop: 6 }}><ExecRead role="CFO" text={read} /></div>}
      </Screen>
      {win === 'bond' && <BondWindow s={s} ui={ui} act={act} onClose={() => setWin(null)} />}
      {win === 'auto' && <AutoCreditWindow s={s} act={act} onClose={() => setWin(null)} />}
      {win === 'standing' && <StandingWindow s={s} act={act} onClose={() => setWin(null)} />}
      {win === 'sell' && <SellSharesWindow s={s} act={act} start="new" onClose={() => setWin(null)} />}
      {win === 'buyback' && <BuybackWindow s={s} act={act} onClose={() => setWin(null)} />}
      {win === 'dividend' && <DividendWindow s={s} act={act} onClose={() => setWin(null)} />}
    </>
  );
}
/** A default, or one that is near, above everything else. */
function Standing({ s }: { s: GameState }) {
  const v = E.creditView(s), file = s.credit, left = F.windUpWeeks - (file?.defaultWeeks ?? 0), curing = (file?.cureWeeks ?? 0) > 0;
  if (v.grade === D) return <div className="pad" style={{ paddingTop: 0 }}><Note bad head={curing ? 'Recovering from default.' : F.insolvency.player === 'windUp' ? `Company closes in ${many(left, 'week')}.` : 'In default.'}>
    {curing ? `${file!.cureWeeks} of ${F.cureWeeks} good weeks. After that the company is rated CCC again.` : `${v.missed ? 'Bond money was not paid on its day.' : 'The overdraft was too large for too long.'} Put in cash or raise some, or lenders are paid from a sale of everything and you start over without a bonus.`}</Note></div>;
  return v.overdraftWeeks > 0 ? <div className="pad" style={{ paddingTop: 0 }}><Note bad head={`Default in ${many(F.defaultWeeks - v.overdraftWeeks, 'week')}.`}>The overdraft is over {pct(F.defaultOverdraftShare, 0)} of what the company owns. Shrink it to stop the count.</Note></div> : null;
}

// --- panels -------------------------------------------------------------------------------------------------------------
function CreditPanel({ s, act, start, onClose }: { s: GameState; act: Act; start: 'borrow' | 'repay'; onClose: () => void }) {
  const [kind, setKind] = useState(start), [typed, setTyped] = useState<number | null>(null), most = Math.floor(E.debtMovePreview(s, kind, 0).most / 100), n = typed ?? Math.min(50_000, most);
  // Paying off everything pays the cents, too.
  const amount = kind === 'repay' && n === most ? E.debtMovePreview(s, kind, 0).most : n * 100, p = E.debtMovePreview(s, kind, amount), refusal = n <= 0 && most > 0 ? 'Enter an amount' : p.refusal && kind === 'borrow' && most <= 0 ? 'Nothing is left to draw' : p.refusal;
  return (
    <Panel title="Credit line" cue={`${usd(p.owed)} owed`} onClose={onClose} foot={<button className="btn go" disabled={!!refusal} onClick={() => doing(act, onClose)(kind === 'borrow' ? E.borrow(s, amount) : E.repay(s, amount))}>{kind.toUpperCase()} {usd(amount)}</button>}>
      <Choice label="What to do" value={kind} set={(k) => { setKind(k); setTyped(null); }} options={[['borrow', 'BORROW'], ['repay', 'REPAY']]} />
      <Stepper label="Amount" note={`at most ${dollars(most)}`} value={n} set={setTyped} step={Math.max(1000, niceStep(most))} max={most} most={most} show={dollars} />
      <Ln label="Owed afterwards">{usd(p.owedAfter)}</Ln><Ln label="Interest a week"><To from={usd(p.weekly)} to={usd(p.weeklyAfter)} /></Ln>
      <Ln label="Left to draw">{usd(p.unusedAfter)}</Ln><Ln label="Company cash afterwards">{usd(p.companyCashAfter)}</Ln>
      {refusal && <p className="amber" style={{ margin: '8px 0 0' }}>{refusal}.</p>}
    </Panel>
  );
}
function LoanPanel({ s, act, title, row, onClose }: { s: GameState; act: Act; title: string; row: E.BorrowedRow; onClose: () => void }) {
  const kind = row.kind === 'absenceLoan' ? 'repayAbsenceLoan' : 'repayTakeoverLoan', base = E.debtMovePreview(s, kind, 0), most = Math.floor(base.most / 100), [typed, setTyped] = useState<number | null>(null), n = typed ?? Math.min(100_000, most), amount = n === most ? base.most : n * 100, p = E.debtMovePreview(s, kind, amount);
  const refusal = n <= 0 && most > 0 ? 'Enter an amount' : p.refusal;
  return (
    <Panel title={title} cue={row.weeksLeft === null ? `${pct(row.rate)} a year` : `${pct(row.rate)} · ${timeLeft(row.weeksLeft)} left`} onClose={onClose} foot={<button className="btn go" disabled={!!refusal} onClick={() => doing(act, onClose)(E[kind](s, amount))}>PAY {usd(amount)} EARLY</button>}>
      <Stepper label="Pay some of it early" note={`at most ${dollars(most)}`} value={n} set={setTyped} step={Math.max(1000, niceStep(most))} max={most} most={most} show={dollars} />
      {row.next && <Ln label="Next weekly payment">{usd(row.next.amount)}</Ln>}<Ln label="Owed"><To from={usd(p.owed)} to={usd(p.owedAfter)} /></Ln><Ln label="Interest a week"><To from={usd(p.weekly)} to={usd(p.weeklyAfter)} /></Ln><Ln label="Company cash afterwards">{usd(p.companyCashAfter)}</Ln>
      {refusal && <p className="amber" style={{ margin: '8px 0 0' }}>{refusal}.</p>}
    </Panel>
  );
}
function BondPanel({ s, act, row, title, onClose }: { s: GameState; act: Act; row: E.BorrowedRow; title: string; onClose: () => void }) {
  const spend = useSpend(s, act), f = E.callCheck(s, row.id!), covers = !!f && f.cashShort <= f.creditAvailable;
  // Shown with the credit it would need; whether to use it is asked when the button is pressed.
  const q = E.bondCallPreview(s, row.id!, { credit: f && covers ? f.cashShort : 0 }), b = E.bondsOf(s).find((x) => x.id === row.id);
  if (!q || !b) return null;
  return (
    <Panel title={`${title} · ${rate(row.rate)}`} cue={`${timeLeft(row.weeksLeft ?? 0)} left`} onClose={onClose} foot={<button className="btn" disabled={covers && !!q.refusal} onClick={() => spend({ title: 'Pay a bond back early', label: 'PAY BACK', cost: () => E.bondCallPreview(s, row.id!)?.total ?? 0, funds: () => E.callCheck(s, row.id!)!, run: (credit) => E.callBond(s, row.id!, { credit }), done: onClose })}>PAY BACK NOW FOR {usd(q.total)}</button>}>
      {row.next && <Ln label="Next payment">{usd(row.next.amount)} in {row.next.weeks} wk</Ln>}
      {b.overdue > 0 && <Ln label="Overdue interest" tone="bad">{usd(b.overdue)}</Ln>}
      <Ln label="Paid back in full, early">{usd(q.principal)}</Ln><Ln kind="s" label="interest so far">{usd(q.interest)}</Ln><Ln kind="s" label="extra charge for paying early">{usd(q.premium)}</Ln>
      {q.fromCredit > 0 && <Ln label="It would need from the credit line" tone="amber">{usd(q.fromCredit)}</Ln>}
      <Ln label="Company cash afterwards">{usd(q.companyCashAfter)}</Ln>
      {q.refusal && <p className="amber" style={{ margin: '8px 0 0' }}>{q.refusal}.</p>}
    </Panel>
  );
}
function OfferPanel({ s, act, offer: o, onClose }: { s: GameState; act: Act; offer: E.OfferView; onClose: () => void }) {
  return (
    <Panel title={`On offer · ${rate(o.couponBp / 10_000)}`} cue={`${o.termTicks / K.ticksPerYear} years`} onClose={onClose} foot={<button className="btn" onClick={() => doing(act, onClose)(E.withdrawOffer(s, o.id))}>WITHDRAW THE OFFER</button>}>
      <Ln label="Still for sale">{usd(o.face)}</Ln>{o.face < o.size && <Ln label="Sold so far">{usd(o.size - o.face)} of {usd(o.size)}</Ln>}
      <Ln label="Would sell next week, as things stand" tone={o.likely > 0 ? 'good' : 'amber'}>{usd(o.likely)}</Ln>
      {o.mode === 'all' && <Ln label="Sold only as a whole">yes</Ln>}
      <p className="sub" style={{ margin: '8px 0 0' }}>Household savings buy first, then other players' companies that buy automatically. What nobody takes stays on offer until you withdraw it.</p>
    </Panel>
  );
}
function HeldBondPanel({ s, act, h, onClose }: { s: GameState; act: Act; h: E.HeldBondView; onClose: () => void }) {
  const [n, setN] = useState(h.face / 100), lot = F.bondLot / 100, q = E.heldBondQuote(s, h.id, n * 100);
  return (
    <Panel title={`Bond of ${E.nameOfId(E.worldOf(s), h.issuer)}`} cue={<>rated <span className={gradeTone(h.gradeName)}>{h.gradeName}</span></>} onClose={onClose} foot={<button className="btn go" disabled={!!q.error} onClick={() => doing(act, onClose)(E.sellHeldBond(s, h.id, n * 100))}>SELL {usd(n * 100)} TO INVESTORS</button>}>
      <Ln label="Yearly interest">{rate(h.couponBp / 10_000)}</Ln><Ln label={`It pays, every ${K.ticksPerQuarter} weeks`}>{usd(h.quarterly)}</Ln><Ln label="Paid back in full in">{timeLeft(h.weeksLeft)}</Ln>
      <Ln label="Paid · worth at today's price">{usd(h.cost)} · {usd(h.worth)}</Ln>
      <Stepper label="Amount to sell" note={`steps of ${dollars(lot)}`} value={n} set={setN} step={lot} max={h.face / 100} most={h.face / 100} show={dollars} />
      <Ln kind="b" label="The company gets">{usd(q.cash)}</Ln>
      {q.error && <p className="amber" style={{ margin: '8px 0 0' }}>{q.error}.</p>}
    </Panel>
  );
}

// --- windows ------------------------------------------------------------------------------------------------------------
function BondWindow({ s, ui, act, onClose }: { s: GameState; ui: KitPrefs; act: Act; onClose: () => void }) {
  const lot = F.bondLot / 100, least = F.bondMin / 100, [typed, setTyped] = useState<number | null>(null), [years, setYears] = useState(F.bondTerms[0] / K.ticksPerYear), [extra, setExtra] = useState(0), [mode, setMode] = useState<'all' | 'partial'>('partial');
  // The coupon is kept as what is offered over the least investors take, because that least differs by term and moves with the rating.
  const probe = E.bondIssuePreview(s, F.bondMin, years, 0, mode), floor = probe.leastCoupon ?? 0, top = Math.max(least, Math.floor(probe.canTake / F.bondLot) * lot);
  const n = typed ?? Math.min(200_000, top), p = E.bondIssuePreview(s, n * 100, years, floor + extra / 10_000, mode), v = E.fundingView(s);
  // The engine would take this offer, but nothing would come of it: the window itself says so.
  const unsold = p.buys <= 0 ? 'Household savings would buy none of it' : null;
  const keeps = p.nextWith === p.grade, advice = `The credit line costs ${pct(v.rate)} and can be repaid any week, but its rate moves with the rating. This bond costs ${rate(p.order.couponBp / 10_000)} for ${years} years, plus the selling fee, and leaves the line free for a bad month.`;
  return (
    <Window title="Issue a bond" cue={`rated ${p.grade}`} onClose={onClose} strip={<Strip cells={[
      ['Raises', money(p.cash), 'after fee'], ['Coupon', p.leastCoupon === null ? 'n/a' : rate(p.order.couponBp / 10_000), 'a year'], ['Costs', money(p.perYear), 'a year'], ['Rating', p.nextWith, v.provisional ? 'new company' : `score ${Math.round(p.scoreAfter)}`, '', gradeTone(p.nextWith)],
    ]} />} confirm={{ label: `OFFER ${usd(n * 100)} BOND`, refusal: p.refusal ?? unsold, run: () => doing(act, onClose)(E.issueBond(s, p.order)) }}>
      <Stepper label="Amount" note={`steps of ${dollars(lot)}, from ${dollars(least)}`} value={n} set={setTyped} step={n >= 1_000_000 ? 100_000 : 10_000} min={0} show={dollars} width={90} />
      <Setting label="Paid back after"><Choice label="Paid back after" value={years} set={setYears} options={F.bondTerms.map((t) => [t / K.ticksPerYear, `${t / K.ticksPerYear} YEARS`])} /></Setting>
      <Stepper label="Coupon" note={p.leastCoupon === null ? 'no bonds at this rating' : `${p.grade} pays ${rate(floor)} or more`} value={extra} set={setExtra} step={25} max={p.mostCoupon === null ? 0 : Math.round((p.mostCoupon - floor) * 10_000)} typed={false} width={90} show={(x) => (p.leastCoupon === null ? 'n/a' : rate(floor + x / 10_000))} />
      <Setting label="If it does not all sell"><Choice label="If it does not all sell" value={mode} set={setMode} options={[['partial', 'SELL PART'], ['all', 'SELL NONE']]} /></Setting>
      {p.shows && <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>{p.shows}.</p>}
      <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>It is sold next week: to household savings first, then to other players' companies that buy automatically. The figures below count household savings alone.</p>
      <Ln label="Household savings can take, at most">{usd(p.canTake)}</Ln>
      <Ln kind="b" label="Household savings buy" tone={p.soldInFull ? 'good' : 'amber'}>{p.buys > 0 ? (p.soldInFull ? `${usd(p.buys)}, all of it` : `${usd(p.buys)} of ${usd(n * 100)}`) : 'none of it'}</Ln>
      {!p.soldInFull && p.why && <p className="sub" style={{ margin: '4px 0', fontSize: 12.5 }}>{p.why} Other players may buy the rest. What nobody takes stays on offer until you withdraw it.</p>}
      <Ln label={`Selling fee, ${pct(F.bondFee)}`}>{usd(-p.fee)}</Ln><Ln kind="b" label="Cash the company gets, next week">{usd(p.cash)}</Ln>
      <Ln label={`Interest, every ${p.paymentWeeks} weeks`}>{usd(p.perPayment)}</Ln><Ln label="Paid back in full">{usd(p.sells)} in {monthYear(p.repaidOn)}</Ln>
      <Ln label="Debt afterwards" tone={p.debtAfter > p.debtCapAfter ? 'bad' : ''}>{usd(p.debtAfter)} of {usd(p.debtCapAfter)} allowed</Ln>
      <Ln label="Credit line left to draw"><To from={usd(p.creditBefore)} to={usd(p.creditAfter)} tone={p.creditAfter < p.creditBefore ? 'amber' : 'good'} /></Ln>
      <Ln label="Rating score">{v.provisional ? `${p.grade} while the company is new` : <>{Math.round(p.scoreBefore)} → {Math.round(p.scoreAfter)} · {keeps ? `stays ${p.grade}, floor ${p.gradeFloor}` : p.nextWithout === p.nextWith ? `${p.nextWith} next month either way` : <span className="amber">{p.nextWith} next month</span>}</>}</Ln>
      {ui.notes && <ExecRead role="CFO" ask="Bond or credit line?" text={advice} />}
    </Window>
  );
}
/** What the company buys by itself. The filters choose the bonds, the limits how much of them. */
function StandingWindow({ s, act, onClose }: { s: GameState; act: Act; onClose: () => void }) {
  const w = s.bondOrder, lot = F.bondLot / 100;
  const [minCouponBp, setRate] = useState(w?.minCouponBp ?? 600), [worst, setWorst] = useState<number>(w?.worstGrade ?? 3), [maxTerm, setTerm] = useState(w?.maxTerm ?? F.bondTerms[0]);
  const [least, setLeast] = useState((w?.minFace ?? F.bondMin) / 100), [largest, setLargest] = useState((w?.maxFace ?? 10_000_000_00) / 100), [limit, setLimit] = useState((w?.limit ?? 500_000_00) / 100), [each, setEach] = useState((w?.perIssuer ?? 100_000_00) / 100);
  const order = { minCouponBp, worstGrade: worst as E.BondStandingOrder['worstGrade'], minFace: least * 100, maxFace: largest * 100, maxTerm, limit: limit * 100, perIssuer: each * 100 }, done = doing(act, onClose);
  const stepOf = (n: number): number => Math.max(lot, niceStep(n));
  return (
    <Window title="Automatic buying" cue={w ? 'on' : 'off'} onClose={onClose} strip={<Strip cells={[
      ['Spent', money(w?.spent ?? 0), w ? `of ${short(w.limit)}` : 'not started'], ['Left', w ? money(w.limit - w.spent) : '–', 'to spend', '', w && w.limit - w.spent < F.bondLot ? 'amber' : ''], ['Bonds held', money(s.ledger.bondsHeld), 'at cost'], ['Cash', money(s.ledger.cash), 'the company'],
    ]} />} confirm={{ label: w ? 'SAVE CHANGES' : 'START BUYING', refusal: E.bondOrderRefusal(s, order), run: () => done(E.setBondOrder(s, order)) }}>
      <p className="sub" style={{ margin: '8px 0' }}>Each week your company buys new bonds that meet all of this and that household savings leave over. It pays from its cash only, and never lends to a company that has lent to yours.</p>
      <Stepper label="Least yearly interest" note="more is always accepted" value={minCouponBp} set={setRate} step={25} max={10_000} typed={false} show={(x) => rate(x / 10_000)} />
      <Stepper label="Lowest rating" note="better ones are always accepted" value={D - 1 - worst} set={(x) => setWorst(D - 1 - x)} step={1} max={D - 1} typed={false} show={(x) => GRADE_NAMES[D - 1 - x]} />
      <Setting label="Longest term"><Choice label="Longest term" value={maxTerm} set={setTerm} options={F.bondTerms.map((t) => [t, `${t / K.ticksPerYear} YEARS`])} /></Setting>
      <Stepper label="Smallest bond" note="size of the whole offer" value={least} set={setLeast} step={stepOf(least)} show={dollars} width={90} />
      <Stepper label="Largest bond" note="size of the whole offer" value={largest} set={setLargest} step={stepOf(largest)} show={dollars} width={90} />
      <Stepper label="Spend at most, in all" note={`company cash ${usd(s.ledger.cash)}`} value={limit} set={setLimit} step={stepOf(limit)} show={dollars} width={90} />
      <Stepper label="Lend one company at most" value={each} set={setEach} step={stepOf(each)} show={dollars} width={90} />
      {w && <><p className="sub" style={{ margin: '8px 0' }}>Saving starts the count of what is spent again from $0.</p><button className="btn" onClick={() => done(E.setBondOrder(s, null))}>STOP BUYING</button></>}
    </Window>
  );
}
/** New shares raise cash for the company, the founder's own raise cash for the founder. A company that is not listed yet goes public here. */
export function SellSharesWindow({ s, act, start, onClose }: { s: GameState; act: Act; start: 'new' | 'own'; onClose: () => void }) {
  return E.isPublic(s) ? <MoreShares s={s} act={act} start={start} onClose={onClose} /> : <GoPublic s={s} act={act} onClose={onClose} />;
}
function MoreShares({ s, act, start, onClose }: { s: GameState; act: Act; start: 'new' | 'own'; onClose: () => void }) {
  const [who, setWho] = useState(start), [typed, setTyped] = useState<number | null>(null), fresh = who === 'new', own = E.ownStake(s), v = E.fundingView(s).shares;
  const most = fresh ? E.newSharesPreview(s, 1).most : E.wealthView(s).moves.find((m) => m.id === 'sell')!.most, top = fresh ? most : own.held, step = niceStep(most || top), n = typed ?? Math.min(most, step * 10);
  const q = fresh ? E.newSharesPreview(s, n) : E.founderSaleQuote(s, n), error = n <= 0 && most > 0 ? 'Enter a number of shares' : n <= 0 ? (fresh ? E.newSharesPreview(s, 1) : E.founderSaleQuote(s, 1)).error ?? q.error : q.error;
  return (
    <Window title="Sell shares" cue={`${pct(own.part)} is yours`} onClose={onClose} strip={<Strip cells={[
      ['Price', price(v.price ?? 0), 'today'], ['Buyers pay', q.price ? price(q.price) : '–', 'a share'], ['Raises', money(q.cash), fresh ? 'to company' : 'to you'], ['You hold', pct(q.founderAfter), q.controlAtRisk ? 'half or less' : 'afterwards', q.controlAtRisk ? 'bad' : '', q.controlAtRisk ? 'bad' : ''],
    ]} />} confirm={{ label: `SELL ${manyShares(n).toUpperCase()}`, refusal: error, run: () => doing(act, onClose)(fresh ? E.followOn(s, n) : E.sellFounderShares(s, n)) }}>
      <div style={{ padding: '7px 0 2px' }}><Choice label="Whose shares" value={who} set={(x) => { setWho(x); setTyped(null); }} options={[['new', 'NEW, FOR THE COMPANY'], ['own', 'YOUR OWN']]} /></div>
      <ShareStepper label={fresh ? 'New shares' : 'Your shares'} note={fresh ? `at most ${shares(most)} in one sale` : `up to ${shares(most)} is safe`} value={n} set={setTyped} step={step} max={top} most={most} />
      <Ln label="Average price per share">{q.price ? price(q.price) : '–'}</Ln>{fresh && <Ln label="Selling fee">{usd(-q.fee)}</Ln>}
      <Ln kind="b" label={fresh ? 'Cash the company gets' : 'Cash you get'}>{usd(q.cash)}</Ln>
      <Ln label={fresh ? 'Company cash afterwards' : 'Your own cash afterwards'}>{usd((fresh ? s.ledger.cash : s.personal.cash) + q.cash)}</Ln>
      <Ln label="Your part of the company"><To from={pct(own.part, 2)} to={pct(q.founderAfter, 2)} tone={q.controlAtRisk ? 'bad' : 'amber'} /></Ln>
      <Ln label="All shares"><To from={shares(own.shares)} to={shares(own.shares + (fresh ? n : 0))} /></Ln>
      <p className="sub" style={{ margin: '8px 0' }}>{fresh ? "The cash goes to the company. Everyone's part, yours too, gets smaller." : 'The cash goes to you, not to the company.'}</p>
      {q.warning && <Note bad head="You could lose the company.">{q.warning}</Note>}
    </Window>
  );
}
function GoPublic({ s, act, onClose }: { s: GameState; act: Act; onClose: () => void }) {
  const [typed, setTyped] = useState<number | null>(null), [own, setOwn] = useState(0), least = Math.ceil(E.ipoPreview(s, { newShares: 0, founderShares: own }).leastNew / SHARE) * SHARE, fresh = typed ?? least;
  const plan = { newShares: fresh, founderShares: own }, q = E.ipoPreview(s, plan), mostNew = Math.floor(q.mostNew / SHARE) * SHARE, step = niceStep(Math.max(mostNew, SHARE * 10));
  return (
    <Window title="Go public" cue={`${q.gates.filter((g) => g.ok).length} of ${q.gates.length} conditions met`} onClose={onClose} strip={<Strip cells={[
      ['Buyers pay', price(q.price), 'a share'], ['Part sold', pct(q.float), 'to investors'], ['Raises', money(q.companyNet), 'to company'], ['You keep', pct(q.founderAfter), q.controlAtRisk ? 'half or less' : 'of it', q.controlAtRisk ? 'bad' : ''],
    ]} />} confirm={{ label: 'GO PUBLIC', refusal: q.error, run: () => doing(act, onClose)(E.goPublic(s, plan)) }}>
      <div className="grp">Conditions</div>
      {q.gates.map((g) => <Ln key={g.id} label={g.text} tone={g.ok ? 'good' : 'amber'}>{g.ok ? 'MET' : 'NOT YET'}</Ln>)}
      <Ln label="Profit of the last quarters">{q.quarters.length ? q.quarters.map((x) => money(x)).join(' · ') : 'none closed yet'}</Ln>
      <div className="grp">The sale</div>
      <ShareStepper label="New shares to sell" note={`${shares(least)} to ${shares(mostNew)} · up to ${shares(Math.floor(q.keepNew / SHARE) * SHARE)} keeps control`} value={fresh} set={setTyped} step={step} max={Math.max(least, mostNew)} />
      <ShareStepper label="Your own shares to sell" note="the cash goes to you" value={own} set={setOwn} step={step} max={q.shares} />
      <Ln label="The company is worth">{usd(q.fair)}</Ln><Ln label="It is split into">{manyShares(q.shares)}, all yours</Ln>
      <Ln label="Investors pay, per share">{price(q.price)}</Ln><Ln label="Discount they ask for a new company">{pct(q.discount)}</Ln><Ln label="Selling fee">{usd(-q.fee)}</Ln>
      <Ln kind="b" label="Cash the company gets">{usd(q.companyNet)}</Ln><Ln label="Cash you get">{usd(q.founderNet)}</Ln>
      <Ln label="Your part of the company"><To from="100.0%" to={pct(q.founderAfter)} tone={q.controlAtRisk ? 'bad' : 'amber'} /></Ln>
      {q.warning && <Note bad head="You could lose the company.">{q.warning}</Note>}
    </Window>
  );
}
function BuybackWindow({ s, act, onClose }: { s: GameState; act: Act; onClose: () => void }) {
  const own = E.ownStake(s), outside = own.shares - own.held, [typed, setTyped] = useState<number | null>(null), [premium, setPremium] = useState(20), n = typed ?? Math.min(outside, 10_000 * SHARE), base = E.tenderPreview(s, n, premium / 100), pay = usePay(s, base.cash, { funds: base }), q = E.tenderPreview(s, n, premium / 100, { credit: pay.need });
  return (
    <Window title="Buy back shares" cue="an offer to all holders" onClose={onClose} strip={<Strip cells={[
      ['Market', q.market ? price(q.market) : '–', 'a share'], ['Your offer', q.price ? price(q.price) : '–', `${pct(premium / 100, 0, true)}`], ['Costs', money(q.cash), 'the company'], ['You hold', pct(own.listed ? q.founderAfter : 1), 'afterwards'],
    ]} />} confirm={{ label: `OFFER FOR ${manyShares(n).toUpperCase()}`, refusal: q.refusal, pay, run: () => doing(act, onClose)(E.buyback(s, n, premium / 100, { credit: pay.credit })) }}>
      <ShareStepper label="Shares wanted" note={`outside holders have ${shares(outside)}`} value={n} set={setTyped} step={niceStep(Math.max(1, outside))} max={outside} />
      <Stepper label="Over the market price" note={`from 0% to ${pct(F.tenderMaxPremium, 0)}`} value={premium} set={setPremium} step={5} max={F.tenderMaxPremium * 100} typed={false} show={(x) => `${x}%`} />
      <Ln label="Holders would hand in">{manyShares(q.offered)}</Ln><Ln kind="b" label="The company buys">{shares(q.taken)} of {shares(n)}</Ln>
      <Ln kind="b" label="Costs the company">{usd(q.cash)}</Ln><Ln label="Company cash afterwards" tone={q.companyCashAfter < 0 ? 'bad' : ''}>{usd(q.companyCashAfter)}</Ln>
      <Ln label="All shares"><To from={shares(own.shares)} to={shares(own.shares - q.taken)} /></Ln>
      {own.listed && <Ln label="Your part of the company"><To from={pct(own.part, 2)} to={pct(q.founderAfter, 2)} tone="good" /></Ln>}
      <p className="sub" style={{ margin: '8px 0' }}>The shares handed in are cancelled, so everyone else owns a larger part. The more you offer, the more they hand in.</p>
    </Window>
  );
}
/** How much of the credit line the week's automatic buying may use, and what it did last week. */
function AutoCreditWindow({ s, act, onClose }: { s: GameState; act: Act; onClose: () => void }) {
  const v = E.autoCreditView(s), [how, setHow] = useState<'none' | 'amount' | 'all'>(v.allowed === null ? 'all' : v.allowed === 0 ? 'none' : 'amount');
  const [n, setN] = useState(v.allowed ? Math.round(v.allowed / 100) : Math.max(1000, Math.min(50_000, Math.floor(v.lineFree / 100_000) * 1000))), cents = how === 'all' ? null : how === 'none' ? 0 : n * 100, w = v.lastWeek, next = E.autoCreditView(s, cents);
  return (
    <Window title="Credit the automations may use" onClose={onClose} strip={<Strip cells={[
      ['Allowed', v.allowed === null ? 'all' : money(v.allowed), 'now'], ['Used', money(v.drawn), v.used === null ? 'by them' : `${pct(v.used, 0)} of it`, v.used !== null && v.used > K.autoCreditWarn ? 'amber' : ''], ['Line free', money(v.lineFree), 'to draw'], ['Cut', w ? money(w.short) : '–', 'last week', w && w.short > 0 ? 'amber' : ''],
    ]} />} confirm={{ label: how === 'all' ? 'ALLOW THE WHOLE LINE' : how === 'none' ? 'ALLOW NONE' : `ALLOW ${usd(n * 100)}`, refusal: how === 'amount' && n <= 0 ? 'Enter an amount, or choose none' : null, run: () => doing(act, onClose)(E.setAutoCredit(s, cents)) }}>
      <p className="sub" style={{ margin: '8px 0' }}>Each week the company buys inputs, machines and repairs by itself. It spends cash first, then the credit line, until it has drawn this much and not paid it back. What you drew yourself does not count.</p>
      <Choice label="How much" value={how} set={setHow} options={[['none', 'NONE'], ['amount', 'AN AMOUNT'], ['all', 'WHOLE LINE']]} />
      {how === 'amount' && <Stepper label="At most" note={`${usd(v.drawn)} of it is used`} value={n} set={setN} step={Math.max(1000, niceStep(n))} show={dollars} width={90} />}
      <Ln label="Drawn by automations, still owed">{usd(v.drawn)}</Ln><Ln label="They could still draw now"><To from={usd(v.left)} to={usd(next.left)} /></Ln>
      <Ln label="Owed on the line in all">{usd(v.owed)}</Ln><Ln label="Free on the line">{usd(v.lineFree)}</Ln>
      {how === 'amount' && n > 0 && next.left <= 0 && <p className="amber" style={{ margin: '8px 0 0' }}>{v.lineFree > 0 ? 'They have drawn that much already, so they could draw nothing more until some is paid back.' : 'Nothing is left on the line to draw.'}</p>}
      <div className="grp">Last week</div>
      {w ? <><Ln label="Buying cut for lack of cash" tone={w.short > 0 ? 'amber' : ''}>{usd(w.short)}</Ln><Ln label="Drawn by automations">{usd(w.auto)}</Ln><Ln label="Drawn by fixed costs">{usd(w.fixed)}</Ln></>
        : <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>{v.allowed === null ? 'Counted only while a limit is set.' : 'No week has passed under this limit yet.'}</p>}
      <p className="sub" style={{ margin: '8px 0' }}>Wages, taxes and loan payments can always draw on the line, and do not count here. What you pay back counts for your own borrowing first.</p>
    </Window>
  );
}
export function DividendWindow({ s, act, onClose }: { s: GameState; act: Act; onClose: () => void }) {
  const base = E.dividendPreview(s, 0), most = Math.floor(base.most / 100), [typed, setTyped] = useState<number | null>(null), n = typed ?? Math.min(10_000, most), p = E.dividendPreview(s, n * 100), listed = E.isPublic(s);
  const refusal = n <= 0 ? (most > 0 ? 'Enter an amount' : p.limit ?? p.refusal) : p.refusal;
  return (
    <Window title="Pay a dividend" cue={`company cash ${usd(s.ledger.cash)}`} onClose={onClose} strip={<Strip cells={[
      ['Pays out', money(n * 100), 'to everyone'], ['Per share', listed ? price(p.perShare) : '–', listed ? 'same for all' : 'not listed'], ['You get', money(p.toFounder), 'to own cash', 'good'], ['Outside', money(p.outside), 'investors'],
    ]} />} confirm={{ label: `PAY ${usd(n * 100)}`, refusal, run: () => doing(act, onClose)(E.payDividend(s, n * 100)) }}>
      <Stepper label="Amount" note={`at most ${dollars(most)} now`} value={n} set={setTyped} step={Math.max(100, niceStep(most))} max={Math.max(0, Math.floor(s.ledger.cash / 100))} most={most} show={dollars} />
      {p.limit && most > 0 && n <= most && <p className="muted" style={{ margin: '4px 0', fontSize: 12 }}>What stops more: {p.limit.replace(/^./, (c) => c.toLowerCase())}.</p>}
      <Ln kind="b" label="You get">{usd(p.toFounder)}</Ln><Ln label="Outside holders get">{usd(p.outside)}</Ln>
      <Ln label="Company cash afterwards">{usd(p.companyCashAfter)}</Ln>{p.taxOwed > 0 && <Ln kind="s" label="of that, kept for tax owed">{usd(p.taxOwed)}</Ln>}<Ln label="Your own cash afterwards">{usd(p.ownCashAfter)}</Ln>
      <p className="sub" style={{ margin: '8px 0' }}>Every share gets the same. You pay no tax on it until you close the company.</p>
    </Window>
  );
}
