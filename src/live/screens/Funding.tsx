/** FIN, FUNDING: what the company owes, who owns it and how lenders rate it. Laid out as in the sandbox (`src/app/Funding.tsx`). What can be done here opens a window of `moneyWindows.tsx`. */
import { useEffect, useState } from 'react';
import { gradeAt, rules } from '../catalog.ts';
import { Pick, SettingsNote, Step } from '../controls.tsx';
import { YEAR_WEEKS, fewShares, gradeTone, many, money, monthYear, one, pct, price, rate, shares, short, timeLeft, usd } from '../format.ts';
import { loanTerms } from '../frozen.ts';
import { SETTINGS, chosen } from '../setting.ts';
import { standingOrder } from './look.ts';
import type { PlayerView } from '../types.ts';
import { Dock, ExecRead, Ln, Note, Row, Screen, Strip, Table, TightSec } from '../ui.tsx';
import type { FundingWindow } from '../window.tsx';
import { AbsenceLoanWindow, BondWindow, BuybackWindow, CallWindow, CreditWindow, DepositWindow, DividendWindow, HeldSaleWindow, LoanWindow, SellSharesWindow, StandingWindow, WithdrawWindow } from './moneyWindows.tsx';

type FundingView = PlayerView['me']['funding'];
type Borrowed = FundingView['borrowed'][number];
const NAMES: Record<Borrowed['kind'], string> = { creditLine: 'Credit line', bond: 'Bond', takeoverLoan: 'Takeover loan', absenceLoan: 'Government absence loan', taxLoan: 'Government tax loan', overdraft: 'Overdraft' };
const years = (weeks: number): string => `${one(weeks / YEAR_WEEKS).replace('.0', '')} years`;
const nameOf = (r: Borrowed): string => (r.kind === 'bond' ? `Bond, ${years(r.term ?? 0)}` : NAMES[r.kind]);
const subOf = (r: Borrowed): string => r.kind === 'creditLine' ? 'repay any time' : r.kind === 'bond' ? `issued ${monthYear(r.issued ?? 0)}` : r.kind === 'overdraft' ? 'at a penalty rate' : r.kind === 'absenceLoan' ? 'interest + profit share' : 'repaid weekly';
/** The government loan ends when it is paid off, whenever that is, so no week and no number of payments is named. */
const leftOf = (r: Borrowed) => (r.kind === 'absenceLoan' ? { text: <span style={{ whiteSpace: 'normal' }}>no end date</span> } : r.weeksLeft === null ? 'open' : timeLeft(r.weeksLeft));
/** The week of the next payment on the government loan, and its part of the profit. While the company is frozen only the notice's figures know when it goes on; the part is told only as long as those are there. */
function absenceTerms(v: PlayerView, next: number): { week: number; share: number | null } {
  const g = v.me.company.govLoan as { firstPaymentWeek?: number; /** Not on every server yet. */ profitShare?: number } | null | undefined;
  return { week: g?.firstPaymentWeek ?? v.tick + next, share: g?.profitShare ?? null };
}
const weeksTo = (v: PlayerView, r: Borrowed): number => (r.kind === 'absenceLoan' ? absenceTerms(v, r.next?.weeks ?? 0).week - v.tick : (r.next?.weeks ?? 0));
const driver = (d: FundingView['drivers'][number]): string => d.value === null ? '–' : d.unit === 'ratio' ? pct(d.value) : d.unit === 'times' ? `${one(d.value).replace('-', '−')}x` : d.value > 2 * YEAR_WEEKS ? 'over 2 yr' : `${one(d.value)} wk`;
/** What is open over the screen. `call`, `loan`, `withdraw` and `held` are about the chosen row. */
type Win = 'borrow' | 'repay' | 'loan' | 'early' | 'bond' | 'call' | 'withdraw' | 'held' | 'standing' | 'sell' | 'own' | 'buyback' | 'dividend' | 'deposit';
const points = (n: number): string => (n < 40 ? 'bad' : n < 50 ? 'amber' : n >= 75 ? 'good' : '');

/** `notes` shows the CFO's read under the figures, `chosen` is the row that is open first, `start` a window another screen asked for, and `started` is called once it is open. */
export function Funding({ v, notes, chosen, start = null, started }: { v: PlayerView; notes: boolean; chosen?: string; start?: FundingWindow | null; started?: () => void }) {
  const [win, setWin] = useState<Win | null>(start);
  useEffect(() => { if (start) { setWin(start); started?.(); } }, [start]);
  const f = v.me.funding, [sel, setSel] = useState(chosen ?? null), pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null), idOf = (r: Borrowed): string => r.kind + (r.id ?? ''), order = standingOrder(v), s = f.shares, auto = f.autoCredit;
  const weakest = [...f.drivers].sort((a, b) => a.points - b.points)[0], held = v.me.money.statements.toDate.balance.bondsHeld;
  const read = `${f.debt > 0 ? `The company owes ${money(f.debt)}, ${pct(f.debt / Math.max(1, f.debtCap), 0)} of the most a ${f.gradeName} rating allows.` : 'The company owes nothing.'} ${f.provisional ? 'It is too young to be scored, so it is rated BBB for now.' : `${weakest ? `What holds the rating back most: ${weakest.name.toLowerCase()}.` : ''}${f.down ? ` It falls to ${f.down.gradeName} under ${f.down.score} points.` : ''} The best a company this size can have is ${f.sizeCap}.`}`;
  return (<>
    <Screen chosen={sel} strip={<Strip cells={[
      ['Rating', f.gradeName, f.provisional ? 'new company' : `${Math.round(f.ratedScore)} of 100`, '', gradeTone(f.gradeName)], ['Line rate', pct(f.rate), `base + ${one(f.spread * 100)}`],
      ['Unused', money(f.unused), `of $${short(f.limit)}`], ['Debt', money(f.debt), `cap $${short(f.debtCap)}`, f.debt > f.debtCap ? 'bad' : ''],
    ]} />} dock={sel ? <Detail v={v} sel={sel} idOf={idOf} onClose={close} open={setWin} /> : <div className="six four">{([['BORROW', 'borrow'], ['REPAY', 'repay'], ['ISSUE BOND', 'bond'], ['DIVIDEND', 'dividend'], [s.listed ? 'SELL SHARES' : 'GO PUBLIC', 'sell'], ['BUY BACK', 'buyback'], ['PUT CASH IN', 'deposit']] as [string, Win][]).map(([t, w]) => <button key={t} className="btn" style={w === 'deposit' ? { gridColumn: 'span 2' } : undefined} onClick={() => setWin(w)}>{t}</button>)}</div>}>
      <Standing s={f.standing} />
      <TightSec title="Money borrowed" right={f.allDebt > f.debt ? `${money(f.allDebt)} in all` : undefined} />
      <Table cols={[['Source', 32], ['Owed', 22], ['Rate', 13], ['Next pay', 18], ['Left', 15]]}>
        {f.borrowed.map((r) => <Row key={idOf(r)} sel={sel === idOf(r)} tap={() => pick(idOf(r))} head={{ text: nameOf(r), sub: subOf(r) }}
          cells={[money(r.owed), pct(r.rate), r.next ? { text: money(r.next.amount), sub: r.kind === 'bond' || weeksTo(v, r) > 1 ? `in ${weeksTo(v, r)} wk` : 'each wk' } : '–', leftOf(r)]} />)}
      </Table>
      <TightSec title="Credit for automations" right="for weekly buying" />
      <Table cols={[['Limit', 39], ['Used', 21], ['Left', 21], ['Cut', 19]]}>
        <Row sel={sel === 'auto'} tap={() => pick('auto')} head={{ text: 'They may use', sub: auto.allowed === null ? 'the whole line' : auto.allowed === 0 ? 'none, cash only' : `up to ${money(auto.allowed)}` }} cells={[money(auto.drawn), money(auto.left), auto.lastWeek ? { text: money(auto.lastWeek.short), sub: 'last week', tone: auto.lastWeek.short > 0 ? 'amber' : '' } : '–']} />
      </Table>
      {f.offers.length > 0 && <>
        <TightSec title="Your bonds on offer" right="sold when a week starts" />
        <Table cols={[['Offer', 31], ['Unsold', 23], ['Rate', 14], ['Next week', 32]]}>
          {f.offers.map((o) => <Row key={o.id} sel={sel === 'offer' + o.id} tap={() => pick('offer' + o.id)} head={{ text: `Bond, ${years(o.termTicks)}`, sub: o.posted === v.tick ? 'made this week' : 'tried again weekly' }} cells={[money(o.face), pct(o.couponBp / 10_000), (o.fundBuys ?? 0) > 0 ? { text: `sells $${short(o.fundBuys)}`, tone: 'good' } : { text: 'no buyer yet', tone: 'amber' }]} />)}
        </Table>
      </>}
      <TightSec title="Bonds held" right={f.bondsHeld.length ? money(held) : 'lent to others'} />
      <Table cols={[['Borrower', 39], ['Lent', 21], ['Rate', 18], ['Left', 22]]}>
        {f.bondsHeld.map((h) => <Row key={h.id} sel={sel === 'held' + h.id} tap={() => pick('held' + h.id)} head={{ text: h.issuer?.name ?? 'A company', sub: `rated ${h.gradeName}` }} cells={[money(h.face), pct(h.couponBp / 10_000), timeLeft(h.weeksLeft)]} />)}
        <Row sel={sel === 'standing'} tap={() => pick('standing')} head={{ text: 'Automatic buying', sub: order ? `from ${pct(order.minCouponBp / 10_000)}, ${gradeAt(order.worstGrade)} or better` : 'new bonds of others' }} cells={[order ? { text: money(order.spent), sub: `of $${short(order.limit)}` } : '–', '', !order ? 'OFF' : order.limit - order.spent < (rules()?.bonds.lot ?? 1) ? { text: 'USED UP', tone: 'amber' } : { text: 'ON', tone: 'good' }]} />
      </Table>
      {s.listed ? <>
        <TightSec title={`Shares, ${price(s.price)} each`} right={s.change === null ? undefined : `${pct(s.change, 1, true)} ${s.sinceListing ? 'since listing' : `in ${timeLeft(s.changeWeeks)}`}`} />
        <Table cols={[['Holder', 27], ['Shares', 20], ['Part', 14], ['Worth', 21], ['Paid / yr', 18]]}>
          {s.holders.map((h) => <Row key={h.id} sel={sel === h.id} tap={() => pick(h.id)} head={h.id === 'founder' ? { text: 'You', sub: 'the founder' } : { text: 'Outside', sub: 'investors' }} cells={[fewShares(h.shares), pct(h.part), money(h.worth), money(h.paidYear)]} />)}
        </Table>
      </> : <>
        <TightSec title="Shares, not on the market" right={`${s.gates.filter((g) => g.ok).length} of ${s.gates.length} met`} />
        <Table low cols={[['To go public', 82], ['', 18]]}>
          {s.gates.map((g) => <Row key={g.id} head={g.text} cells={[g.ok ? { text: 'MET', tone: 'good' } : { text: 'NOT YET', tone: 'amber' }]} />)}
        </Table>
      </>}
      <TightSec title="Rating, looked at monthly" right={f.up && !f.provisional ? `${f.up.gradeName} from ${f.up.score} points` : undefined} />
      <Table low cols={[['Driver', 44], ['Now', 20], ['Points', 18], ['Counts', 18]]}>
        {f.drivers.map((d) => <Row key={d.id} head={d.name} cells={[driver(d), { text: String(Math.round(d.points)), tone: points(d.points) }, pct(d.weight, 0)]} />)}
        {f.notches.map((n) => <Row key={n.id} head={n.why} cells={['', { text: `−${n.count} grade${n.count > 1 ? 's' : ''}`, tone: 'bad' }, '']} />)}
      </Table>
      {notes && <ExecRead role="CFO" text={read} />}
    </Screen>
    {win && <Windows v={v} win={win} sel={sel} idOf={idOf} notes={notes} onClose={() => setWin(null)} done={close} />}
  </>);
}
function Windows({ v, win, sel, idOf, notes, ...p }: { v: PlayerView; win: Win; sel: string | null; idOf: (r: Borrowed) => string; notes: boolean; onClose: () => void; done: () => void }) {
  const f = v.me.funding, row = f.borrowed.find((r) => idOf(r) === sel), offer = f.offers.find((x) => 'offer' + x.id === sel), held = f.bondsHeld.find((x) => 'held' + x.id === sel);
  switch (win) {
    case 'borrow': case 'repay': return <CreditWindow v={v} start={win} {...p} />;
    case 'loan': return row ? <LoanWindow v={v} row={row} {...p} /> : null;
    case 'early': return row ? <AbsenceLoanWindow v={v} row={row} {...p} /> : null;
    case 'call': return row ? <CallWindow v={v} row={row} {...p} /> : null;
    case 'withdraw': return offer ? <WithdrawWindow offer={offer} {...p} /> : null;
    case 'held': return held ? <HeldSaleWindow held={held} {...p} /> : null;
    case 'bond': return <BondWindow v={v} notes={notes} {...p} />;
    case 'standing': return <StandingWindow v={v} {...p} />;
    case 'sell': case 'own': return <SellSharesWindow v={v} start={win === 'own' ? 'own' : 'new'} {...p} />;
    case 'buyback': return <BuybackWindow v={v} {...p} />;
    case 'dividend': return <DividendWindow v={v} {...p} />;
    case 'deposit': return <DepositWindow v={v} {...p} />;
  }
}
/** A default, or one that is near, above everything else. */
function Standing({ s }: { s: FundingView['standing'] }) {
  const R = rules()?.credit, note = (head: string, text: string) => <div className="pad" style={{ paddingTop: 0 }}><Note bad head={head}>{text}</Note></div>;
  if (s.inDefault && s.cureWeeks > 0) return note('Recovering from default.', `${R ? `${s.cureWeeks} of ${many(R.cureWeeks, 'good week')}` : many(s.cureWeeks, 'good week')}. After that the company is rated CCC again.`);
  if (s.inDefault) return note(R ? `Company closes in ${many(Math.max(0, R.windUpWeeks - s.defaultWeeks), 'week')}.` : 'In default.', `${s.missed ? 'Bond money was not paid on its day.' : 'The overdraft was too large for too long.'} Put in cash or raise some, or lenders are paid from a sale of everything and you start over without a bonus.`);
  return s.overdraftWeeks > 0 ? note(R ? `Default in ${many(Math.max(0, R.defaultWeeks - s.overdraftWeeks), 'week')}.` : 'A default is near.', `The overdraft is over ${R ? `${pct(R.defaultOverdraftShare, 0)} of ` : 'its share of '}what the company owns. Shrink it to stop the count.`) : null;
}
/** What the chosen row is about. */
function Detail({ v, sel, idOf, onClose, open }: { v: PlayerView; sel: string | null; idOf: (r: Borrowed) => string; onClose: () => void; open: (w: Win) => void }) {
  const button = (text: string, w: Win, off = false) => <button className="btn" disabled={off} onClick={() => open(w)}>{text}</button>;
  const f = v.me.funding, row = f.borrowed.find((r) => idOf(r) === sel), o = f.offers.find((x) => 'offer' + x.id === sel), h = f.bondsHeld.find((x) => 'held' + x.id === sel), holder = f.shares.holders.find((x) => x.id === sel), w = standingOrder(v);
  if (row) {
    const line = row.kind === 'creditLine';
    return (
      <Dock title={row.kind === 'bond' ? `${nameOf(row)} · ${rate(row.rate)}` : nameOf(row)} cue={row.weeksLeft === null ? `${pct(row.rate)} a year` : `${timeLeft(row.weeksLeft)} left`} onClose={onClose}
        foot={line ? <>{button('BORROW', 'borrow')}{button('REPAY', 'repay')}</> : row.kind === 'bond' ? button('PAY BACK EARLY', 'call') : row.kind === 'takeoverLoan' ? button('PAY SOME EARLY', 'loan') : row.kind === 'absenceLoan' ? button('REPAY EARLY', 'early') : row.kind === 'overdraft' ? button('PUT CASH IN', 'deposit') : undefined}>
        <Ln label="Owed">{usd(row.owed)}</Ln>
        {line && <><Ln label="Left to draw">{usd(f.unused)}</Ln><Ln label="The whole line">{usd(f.limit)}</Ln><Ln label="Company cash">{usd(v.me.money.cash)}</Ln></>}
        {row.next && <><Ln label="Next payment">{row.kind === 'absenceLoan' && 'about '}{usd(row.next.amount)} in {weeksTo(v, row)} wk</Ln>{row.next.principal > 0 && <Ln kind="s" label="of that, paid off the debt">{usd(row.next.principal)}</Ln>}</>}
        {row.kind === 'absenceLoan' && <p className="sub" style={{ margin: '8px 0 0' }}>What the government paid for you while you were away. {weeksTo(v, row) > 1 ? `From week ${v.tick + weeksTo(v, row)} you` : 'You'} pay {loanTerms(absenceTerms(v, row.next?.weeks ?? 0).share)}. Without a profit you pay the interest alone.</p>}
        {row.kind === 'taxLoan' && <p className="sub" style={{ margin: '8px 0 0' }}>Last year's tax that was not paid in time. It pays itself back over {many(row.weeksLeft ?? 0, 'more week')}.</p>}
        {row.kind === 'overdraft' && <p className="sub" style={{ margin: '8px 0 0' }}>Cash and the credit line ran out. New cash pays this back first.</p>}
      </Dock>
    );
  }
  if (o) {
    return (
      <Dock title={`On offer · ${rate(o.couponBp / 10_000)}`} cue={years(o.termTicks)} onClose={onClose} foot={button('WITHDRAW THE OFFER', 'withdraw')}>
        <Ln label="Still for sale">{usd(o.face)}</Ln>{o.face < o.size && <Ln label="Sold so far">{usd(o.size - o.face)} of {usd(o.size)}</Ln>}
        <Ln label="Household savings would buy next week" tone={(o.fundBuys ?? 0) > 0 ? 'good' : 'amber'}>{usd(o.fundBuys)}</Ln>
        {o.mode === 'all' && <Ln label="Sold only as a whole">yes</Ln>}
        <p className="sub" style={{ margin: '8px 0 0' }}>Household savings buy first, then other players' companies that buy automatically. What nobody takes stays on offer until you withdraw it.</p>
      </Dock>
    );
  }
  if (h) {
    return (
      <Dock title={`Bond of ${h.issuer?.name ?? 'a company'}`} cue={<>rated <span className={gradeTone(h.gradeName)}>{h.gradeName}</span></>} onClose={onClose} foot={button('SELL TO INVESTORS', 'held')}>
        <Ln label="Yearly interest">{rate(h.couponBp / 10_000)}</Ln><Ln label="It pays, every quarter">{usd(h.quarterly)}</Ln><Ln label="Paid back in full in">{timeLeft(h.weeksLeft)}</Ln>
        <Ln label="Lent">{usd(h.face)}</Ln><Ln label="Paid · worth at today's price">{usd(h.cost)} · {usd(h.worth)}</Ln>
      </Dock>
    );
  }
  if (sel === 'auto') {
    const a = f.autoCredit, allowed = chosen(v, SETTINGS.autoCredit()) ?? null, warn = rules()?.credit.autoCreditWarn, of = SETTINGS.autoCredit(), step = allowed === null ? 1000_00 : Math.max(1000_00, 10 ** (Math.floor(Math.log10(Math.max(1, allowed))) - 1));
    // Where an amount starts: some of what is free on the line, in whole thousands, as in the sandbox.
    const first = Math.max(1000_00, Math.min(50_000_00, Math.floor(a.lineFree / 1000_00) * 1000_00));
    return (
      <Dock title="Credit the automations may use" cue={a.allowed === null ? 'the whole line' : a.allowed === 0 ? 'none' : `up to ${money(a.allowed)}`} onClose={onClose}>
        <p className="sub" style={{ margin: '0 0 8px' }}>Each week the company buys inputs, machines and repairs by itself. It spends cash first, then the credit line, until it has drawn this much and not paid it back. What you drew yourself does not count.</p>
        <SettingsNote inset />
        <div style={{ margin: '0 -12px' }}>
          <Pick<number | null> v={v} of={of} name="They may use" label="Credit the automations may use" options={[['none', 'NONE'], ['amount', 'AN AMOUNT'], ['all', 'WHOLE LINE']]} get={(x) => (x === null ? 'all' : x === 0 ? 'none' : 'amount')} put={(key, x) => (key === 'all' ? null : key === 'none' ? 0 : x || first)} show={(x) => (x === null ? 'the whole line' : x === 0 ? 'none' : usd(x))} />
          {!!allowed && <Step<number | null> v={v} of={of} quiet name="At most" label="At most, for automations" step={step} min={step} typed={100} show={usd} />}
        </div>
        <Ln label="Drawn by automations, still owed" tone={a.used !== null && warn !== undefined && a.used > warn ? 'amber' : ''}>{usd(a.drawn)}{a.used !== null && ` · ${pct(a.used, 0)} of it`}</Ln><Ln label="They could still draw now">{usd(a.left)}</Ln>
        <Ln label="Owed on the line in all">{usd(a.owed)}</Ln><Ln label="Free on the line">{usd(a.lineFree)}</Ln>
        {a.lastWeek ? <><Ln label="Buying cut last week for lack of cash" tone={a.lastWeek.short > 0 ? 'amber' : ''}>{usd(a.lastWeek.short)}</Ln><Ln label="Drawn last week by automations">{usd(a.lastWeek.auto)}</Ln><Ln label="Drawn last week by fixed costs">{usd(a.lastWeek.fixed)}</Ln></>
          : <p className="sub" style={{ margin: '6px 0 0', fontSize: 12.5 }}>{a.allowed === null ? 'Last week is counted only while a limit is set.' : 'No week has passed under this limit yet.'}</p>}
        <p className="sub" style={{ margin: '8px 0 0' }}>Wages, taxes and loan payments can always draw on the line, and do not count here. What you pay back counts for your own borrowing first.</p>
      </Dock>
    );
  }
  if (sel === 'standing') {
    return (
      <Dock title="Automatic buying" cue={w ? 'on' : 'off'} onClose={onClose} foot={button(w ? 'CHANGE OR STOP' : 'SET IT UP', 'standing')}>
        <p className="sub" style={{ margin: '0 0 8px' }}>When a week starts, your company buys new bonds that meet all of this and that household savings leave over. It pays from its cash only, and never lends to a company that has lent to yours.</p>
        {w ? <><Ln label="Spent so far">{usd(w.spent)} of {usd(w.limit)}</Ln><Ln label="Least yearly interest">{rate(w.minCouponBp / 10_000)}</Ln><Ln label="Lowest rating">{gradeAt(w.worstGrade)}</Ln><Ln label="Longest term">{years(w.maxTerm)}</Ln><Ln label="Size of the whole offer">{usd(w.minFace)} to {usd(w.maxFace)}</Ln><Ln label="Lend one company at most">{usd(w.perIssuer)}</Ln></> : <Ln label="Limits">none set</Ln>}
      </Dock>
    );
  }
  if (holder) {
    const you = holder.id === 'founder';
    return (
      <Dock title={you ? 'Your shares' : 'Outside investors'} cue={`${pct(holder.part)} of the company`} onClose={onClose} foot={you ? button('SELL SHARES', 'own') : button('BUY BACK', 'buyback')}>
        <Ln label="Shares">{f.shares.listed || holder.shares === 0 ? shares(holder.shares) : 'all, not listed'}</Ln><Ln label="Worth">{usd(holder.worth)}</Ln><Ln label="Dividends, last year">{usd(holder.paidYear)}</Ln>
        <p className="sub" style={{ margin: '8px 0 0' }}>{you ? 'While you hold more than half, nobody can take the company from you.' : 'Household savings, invested through a fund. It gets its part of every dividend.'}</p>
      </Dock>
    );
  }
  return null;
}
