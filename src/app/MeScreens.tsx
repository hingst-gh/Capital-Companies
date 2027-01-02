/** The ME tab: what the founder owns, investing, skills and courses, and closing the company. Figures come from engine/screens.ts. */
import { useEffect, useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import type { IndustryDomain } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { F, SHARE } from '../data/finance.ts';
import * as E from '../engine/index.ts';
import type { GameState, Span } from '../engine/index.ts';
import { CompanyButton } from './Company.tsx';
import type { OpenCompany } from './Company.tsx';
import { DividendWindow, SellSharesWindow } from './Funding.tsx';
import { Chev, Choice, ExecRead, Ln, Note, Panel, Row, Screen, Sec, ShareStepper, Stepper, Strip, Table, To, Window, briefName, count, fewShares, gradeTone, many, manyShares, money, niceStep, one, partText, pct, price, rate, shares, short, timeLeft, usd, usePay } from './kit.tsx';
import type { Act, Cell, KitPrefs, SetUi } from './kit.tsx';

const TABS = ['WEALTH', 'INVEST', 'SKILLS', 'RESET'];
type Side = 'buy' | 'sell';
/** An order window to open: a company's key or a bond's number. */
export type Order = { kind: 'share'; key: string; side: Side } | { kind: 'bond'; id: number; side: Side };

export function MeScreens({ s, ui, setUi, act, openFunding, openCompany, depositing = false, opened = () => {} }: { s: GameState; ui: KitPrefs; setUi: SetUi; act: Act; openFunding: () => void; openCompany: OpenCompany; /** Another screen asked to put cash in, and what to call once that is open. */ depositing?: boolean; opened?: () => void }) {
  const cur = ui.me && TABS.includes(ui.me) ? ui.me : 'WEALTH', [order, setOrder] = useState<Order | null>(null);
  return (
    <>
      {cur === 'WEALTH' && <Wealth s={s} ui={ui} act={act} openOrder={setOrder} openFunding={openFunding} openInvest={() => setUi({ me: 'INVEST' })} openCompany={openCompany} depositing={depositing} opened={opened} />}
      {cur === 'INVEST' && <Invest s={s} openOrder={setOrder} openCompany={openCompany} />}
      {cur === 'SKILLS' && <Skills s={s} act={act} />}
      {cur === 'RESET' && <Reset s={s} act={act} />}
      {order?.kind === 'share' && <ShareOrder key={order.key} s={s} act={act} company={order.key} start={order.side} onClose={() => setOrder(null)} />}
      {order?.kind === 'bond' && <BondOrder key={order.id} s={s} act={act} id={order.id} start={order.side} onClose={() => setOrder(null)} />}
      <div className="subnav" role="tablist">{TABS.map((t) => <button key={t} role="tab" aria-selected={cur === t} className={cur === t ? 'on' : ''} onClick={() => setUi({ me: t })}>{t}</button>)}</div>
    </>
  );
}
const gainTone = (x: number): string => (x > 0 ? 'good' : x < 0 ? 'bad' : '');
/** Runs an action and closes what asked for it when it went through. */
const doing = (act: Act, done: () => void) => (r: string | null): void => { act(r); if (r === null) done(); };

// --- wealth ---------------------------------------------------------------------------------------------------------
function Wealth({ s, ui, act, openOrder, openFunding, openInvest, openCompany, depositing, opened }: { s: GameState; ui: KitPrefs; act: Act; openOrder: (o: Order) => void; openFunding: () => void; openInvest: () => void; openCompany: OpenCompany; depositing: boolean; opened: () => void }) {
  const v = E.wealthView(s), [sel, setSel] = useState<string | null>(depositing ? 'inject' : null), [win, setWin] = useState<'dividend' | 'sell' | null>(null), name = briefName(E.companyNameOf(s)), listed = v.ownStakeAt === 'market';
  useEffect(() => { if (depositing) opened(); }, [depositing]);
  const idOf = (r: E.WealthRow) => r.kind + r.id, row = v.rows.find((r) => idOf(r) === sel), move = (id: E.MoneyMove['id']) => v.moves.find((m) => m.id === id)!;
  const pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null);
  const sub = (r: E.WealthRow): string => r.kind === 'cash' ? 'ready to spend' : r.kind === 'own' ? (listed ? `${pct(r.part)} · book ${money(r.book ?? 0)}` : `${pct(r.part)} · at book value`)
    : r.kind === 'share' ? `${fewShares(r.units)} shares, ${partText(r.part ?? 0)}` : `${usd(r.units)}, ${timeLeft(r.weeksLeft ?? 0)} left`;
  const inject = move('inject'), dividend = move('dividend'), sell = move('sell');
  const moved = (c: number, off: boolean): Cell => (off ? { text: '–' } : { text: money(c, true), tone: gainTone(c) });
  const read = `${v.cashShare > 0.5 ? 'Most of what you own is cash, which earns nothing.' : `${pct(v.rows[1].share, 0)} of what you own is ${name}, so your wealth moves with it.`} ${v.income > 0 ? `Your holdings brought in ${money(v.income)} over the last year.` : 'Nothing you own has paid you in the last year.'}`;
  return (
    <>
      <Screen chosen={sel} strip={<Strip cells={[
        ['Net worth', money(v.total), listed ? 'at market' : 'at book'], ['Own cash', money(v.ownCash), v.total > 0 ? `${pct(v.cashShare)} of it` : 'to spend'],
        ['Income', money(v.income), 'a year'], ['Gain', money(v.gain, true), v.gainPct === null ? 'no holdings' : pct(v.gainPct, 1, true), v.gainPct === null ? '' : gainTone(v.gainPct)],
      ]} />} dock={
        sel === 'inject' ? <InjectPanel s={s} act={act} onClose={close} />
          : row && <HoldingPanel s={s} v={v} row={row} name={name} onClose={close} openCompany={openCompany} foot={
            row.kind === 'cash' ? <><button className="btn" onClick={openInvest}>INVEST IT</button><button className="btn" onClick={() => setSel('inject')}>PUT INTO COMPANY</button></>
              : row.kind === 'own' ? <button className="btn" onClick={openFunding}>OPEN FUNDING</button>
              : row.kind === 'share' ? <><button className="btn" onClick={() => openOrder({ kind: 'share', key: row.id, side: 'buy' })}>BUY MORE</button><button className="btn" onClick={() => openOrder({ kind: 'share', key: row.id, side: 'sell' })}>SELL</button></>
              : <><button className="btn" onClick={() => openOrder({ kind: 'bond', id: Number(row.id), side: 'buy' })}>BUY MORE</button><button className="btn" onClick={() => openOrder({ kind: 'bond', id: Number(row.id), side: 'sell' })}>SELL</button></>} />
      }>
        <Sec title="What you own" right="at today's price" />
        <Table cols={[['Item', 39], ['Worth', 23], ['Share', 15], ['A year', 23]]}>
          {v.rows.map((r) => <Row key={idOf(r)} sel={sel === idOf(r)} tap={() => pick(idOf(r))} head={{ text: r.kind === 'own' ? `${name} stake` : r.name, sub: sub(r) }}
            cells={[money(r.worth), pct(r.share), r.kind === 'cash' ? '–' : { text: money(r.income), sub: r.yield === null ? undefined : pct(r.yield) }]} />)}
        </Table>
        <div className="low-rows"><Table low cols={[['', 39], ['', 23], ['', 15], ['', 23]]}>
          <Row bold head="Total" cells={[money(v.total), v.total > 0 ? '100.0%' : '–', money(v.income)]} />
          <Row head={{ text: 'Restart grant owed', tone: 'muted' }} cells={[v.grantOwed > 0 ? { text: money(v.grantOwed), tone: 'amber' } : 'none', '', '']} />
        </Table></div>
        <Sec title="Move money across" right={`company cash ${money(v.companyCash)}`} />
        <Table cols={[['Action', 31], ['Most now', 23], ['Your cash', 27], ['You hold', 19]]}>
          <Row sel={sel === 'inject'} tap={() => pick('inject')} head={{ text: 'Put cash in', sub: v.entry.left > 0 ? `${short(v.entry.left)} tax-free` : 'taxed on the way in' }} cells={[{ text: money(inject.most), sub: inject.tax > 0 ? `tax ${short(inject.tax)}` : undefined, subTone: 'amber' }, moved(inject.ownCash, inject.most <= 0), pct(inject.partAfter)]} />
          <Row tap={() => { close(); setWin('dividend'); }} head={{ text: 'Pay a dividend', sub: dividend.outsidePart > 0 ? `${pct(dividend.outsidePart)} goes outside` : 'all of it is yours' }} cells={[money(dividend.most), moved(dividend.ownCash, dividend.most <= 0), pct(dividend.partAfter)]} />
          <Row tap={() => { close(); setWin('sell'); }} head={{ text: 'Sell your shares', sub: listed ? 'and still keep control' : 'once it is public' }} cells={[fewShares(sell.most), moved(sell.ownCash, sell.most <= 0), pct(sell.partAfter)]} />
        </Table>
        {ui.notes && <ExecRead role="CFO" text={read} />}
      </Screen>
      {win === 'dividend' && <DividendWindow s={s} act={act} onClose={() => setWin(null)} />}
      {win === 'sell' && <SellSharesWindow s={s} act={act} start="own" onClose={() => setWin(null)} />}
    </>
  );
}
function HoldingPanel({ s, v, row, name, foot, onClose, openCompany }: { s: GameState; v: E.WealthView; row: E.WealthRow; name: string; foot: ReactNode; onClose: () => void; openCompany: OpenCompany }) {
  const p = E.portfolioView(s), held = row.kind === 'share' ? p.shares.find((x) => x.key === row.id) : row.kind === 'bond' ? p.bonds.find((x) => String(x.id) === row.id) : undefined, own = E.ownStake(s);
  return (
    <Panel title={row.kind === 'own' ? `${name} stake` : row.name} cue={`${pct(row.share)} of your wealth`} onClose={onClose} foot={foot}>
      {(row.kind === 'share' || (row.kind === 'own' && own.listed)) && <CompanyButton onClick={() => openCompany({ key: row.id, from: 'WEALTH', start: 'total' })} />}
      {row.kind === 'cash' && <><Ln label="Your own money, apart from the company's">{usd(row.worth)}</Ln><Ln label="Put into this company so far">{usd(v.entry.putIn)}</Ln><Ln kind="s" label="of that, tax on the way in">{usd(v.entry.paid)}</Ln><Ln label="May still go in tax-free">{usd(v.entry.left)}</Ln><Ln label="Dividends it paid you so far">{usd(v.dividendsHere)}</Ln></>}
      {row.kind === 'own' && <>
        <Ln label="You hold">{own.listed ? `${shares(own.held)} of ${shares(own.shares)} shares` : 'all of it'}</Ln>
        {own.listed && <Ln label={`Worth at ${price(own.price ?? 0)} a share`}>{usd(own.market ?? 0)}</Ln>}
        <Ln label="Your part of its book value">{usd(own.book)}</Ln><Ln label="Dividends to you, last year">{usd(row.income)}</Ln>
      </>}
      {held && <>
        <Ln label="Cost you">{usd(held.cost)}</Ln><Ln label="Would sell for">{usd(held.worth)}</Ln>
        <Ln label="Gain" tone={gainTone(held.worth - held.cost)}>{usd(held.worth - held.cost, true)}{held.cost > 0 ? ` · ${pct(held.worth / held.cost - 1, 1, true)}` : ''}</Ln>
        {row.kind === 'share' ? <Ln label="Dividends to you, last year">{usd(row.income)}</Ln> : <Ln label={`Interest a year, paid back in ${timeLeft(row.weeksLeft ?? 0)}`}>{usd(row.income)}</Ln>}
      </>}
    </Panel>
  );
}
function InjectPanel({ s, act, onClose }: { s: GameState; act: Act; onClose: () => void }) {
  const most = Math.max(0, Math.floor(s.personal.cash / 100)), [n, setN] = useState(Math.min(10_000, most)), p = E.injectPreview(s, n * 100);
  const refusal = n <= 0 ? 'Enter an amount' : p.refusal;
  return (
    <Panel title="Put cash in" cue={`own cash ${usd(s.personal.cash)}`} onClose={onClose} foot={<button className="btn go" disabled={!!refusal} onClick={() => doing(act, onClose)(E.inject(s, n * 100))}>PUT IN {usd(n * 100)}</button>}>
      <Stepper label="Amount" note={p.newShares > 0 ? `for ${shares(p.newShares)} new shares` : 'yours to the company'} value={n} set={setN} step={niceStep(most)} max={most} most={most} show={(x) => '$' + count(x)} />
      <Ln label="Tax on the way in" tone={p.tax > 0 ? 'amber' : undefined}>{usd(p.tax)}</Ln><Ln label="Reaches the company">{usd(p.reaches)}</Ln>
      <Ln label="Still tax-free, before this">{usd(p.freeLeft)}</Ln><Ln label="Tax paid so far, over this company's life">{usd(p.taxPaid)}</Ln>
      <Ln label="Company cash afterwards">{usd(p.companyCashAfter)}</Ln><Ln label="Your own cash afterwards">{usd(p.ownCashAfter)}</Ln>
      <Ln label="Your part of the company"><To from={pct(p.partBefore)} to={pct(p.partAfter)} tone="good" /></Ln>
      {refusal && <p className="amber" style={{ margin: '8px 0 0' }}>{refusal}.</p>}
    </Panel>
  );
}

// --- investing ------------------------------------------------------------------------------------------------------
const FIRST = 7;
function Invest({ s, openOrder, openCompany }: { s: GameState; openOrder: (o: Order) => void; openCompany: OpenCompany }) {
  const v = E.brokerageView(s), [list, setList] = useState<'all' | 'shares' | 'bonds'>('all'), [all, setAll] = useState(false), [allBonds, setAllBonds] = useState(false), [sel, setSel] = useState<string | null>(null);
  // Held first, the largest part on top; the rest in realm order. The own company's shares are traded under FIN, not here.
  const companies = v.companies.filter((c) => c.runBy !== 'you').sort((a, b) => b.part - a.part), bonds = [...v.bonds].sort((a, b) => b.mine - a.mine);
  const few = list === 'all' && !all, shown = few ? companies.slice(0, Math.max(FIRST, companies.filter((c) => c.mine > 0).length)) : companies, hidden = companies.length - shown.length;
  const offers = list === 'all' && !allBonds ? bonds.slice(0, Math.max(FIRST, bonds.filter((b) => b.mine > 0).length)) : bonds;
  const company = companies.find((c) => 's' + c.key === sel), bond = bonds.find((b) => 'b' + b.id === sel), pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null);
  return (
    <Screen chosen={sel} strip={<><Strip cells={[
      ['Own cash', money(v.ownCash), 'to invest'], ['Cost you', money(v.cost), many(v.holdings, 'holding')],
      ['Sells for', money(v.sellsFor), v.gainPct === null ? 'nothing yet' : pct(v.gainPct, 1, true), v.gainPct === null ? '' : gainTone(v.gainPct)], ['Received', money(v.received), 'in all'],
    ]} /><div style={{ flex: 'none', padding: '6px 12px', borderBottom: '1px solid var(--line)' }}><Choice label="Show" value={list} set={(x) => { setList(x); close(); }} options={[['all', 'ALL'], ['shares', `SHARES ${companies.length}`], ['bonds', `BONDS ${bonds.length}`]]} /></div></>}
      dock={company ? <CompanyPanel s={s} c={company} onClose={close} openOrder={openOrder} openCompany={openCompany} /> : bond ? <BondPanel s={s} b={bond} onClose={close} openOrder={openOrder} openCompany={openCompany} /> : undefined}>
      {list !== 'bonds' && <>
        <Sec title="OpsX · shares" right={`computer-run: own up to ${pct(v.ownershipCap, 0)}`} />
        <Table cols={[['Company', 37], ['Price', 19], ['Year', 17], ['Pays', 12], ['Yours', 15]]}>
          {shown.map((c) => <Row key={c.key} sel={sel === 's' + c.key} tap={() => pick('s' + c.key)} head={{ text: <>{c.name} <Grade name={c.gradeName} /></>, sub: c.mine > 0 ? `${fewShares(c.mine)} shares` : undefined }}
            cells={[c.worthless ? 'none' : price(c.price), c.yearChange === null ? '–' : { text: pct(c.yearChange, 1, true), tone: gainTone(c.yearChange) }, c.dividendYield === null ? '–' : pct(c.dividendYield), c.mine > 0 ? { text: partText(c.part), tone: 'amber' } : '–']} />)}
        </Table>
        {!companies.length && <div className="pad sub">No company has its shares on the market.</div>}
        {hidden > 0 && <button className="more" aria-expanded={false} onClick={() => setAll(true)}>{hidden} MORE COMPAN{hidden === 1 ? 'Y' : 'IES'}<Chev dir="d" /></button>}
        {list === 'all' && all && companies.length > FIRST && <button className="more" aria-expanded onClick={() => { setAll(false); close(); }}>SHOW FEWER COMPANIES<Chev dir="u" /></button>}
      </>}
      {list !== 'shares' && <>
        <Sec title="OpsX · bonds on offer" right="price per $100" />
        <Table cols={[['Issuer', 39], ['Pays', 13], ['Left', 16], ['Price', 16], ['Yours', 16]]}>
          {offers.map((b) => <Row key={b.id} sel={sel === 'b' + b.id} tap={() => pick('b' + b.id)} head={{ text: <>{b.name} <Grade name={b.gradeName} /></>, sub: `${short(b.onOffer)} on offer` }}
            cells={[pct(b.coupon), timeLeft(b.weeksLeft), '$' + one(b.price / 100), b.mine > 0 ? { text: money(b.mine), tone: 'amber' } : '–']} />)}
        </Table>
        {bonds.length > offers.length && <button className="more" aria-expanded={false} onClick={() => setAllBonds(true)}>{bonds.length - offers.length} MORE BOND{bonds.length - offers.length === 1 ? '' : 'S'}<Chev dir="d" /></button>}
        {!bonds.length && <div className="pad sub">No company has bonds out right now. They sell them at the end of a quarter.</div>}
      </>}
    </Screen>
  );
}
export const Grade = ({ name }: { name: string }) => <span className={'mono ' + gradeTone(name)} style={{ fontSize: 11 }}>{name}</span>;
function CompanyPanel({ s, c, onClose, openOrder, openCompany }: { s: GameState; c: E.CompanyRow; onClose: () => void; openOrder: (o: Order) => void; openCompany: OpenCompany }) {
  const v = E.shareView(s, c.key), mine = E.portfolioView(s).shares.find((x) => x.key === c.key);
  return (
    <Panel title={c.name} cue={<>rated <Grade name={c.gradeName} /></>} onClose={onClose} foot={<><button className="btn" onClick={() => openOrder({ kind: 'share', key: c.key, side: 'buy' })}>BUY</button><button className="btn" disabled={c.mine <= 0} onClick={() => openOrder({ kind: 'share', key: c.key, side: 'sell' })}>SELL</button></>}>
      <CompanyButton onClick={() => openCompany({ key: c.key, from: 'INVEST', start: 'share' })} />
      <Ln label="Run by">{c.runBy === 'computer' ? 'the computer, no takeovers' : 'another player'}</Ln>
      <Ln label="The whole company is worth">{c.worthless ? 'less than it owes' : usd(v?.fair ?? 0)}</Ln>
      <Ln label="You could buy, this week">{manyShares(c.canBuy)}</Ln>
      {c.capRoom !== null && <Ln label={`Left for you under the ${pct(F.aiOwnershipCap, 0)} limit`}>{c.capRoom > 0 ? manyShares(c.capRoom) : 'none'}</Ln>}
      {mine ? <><Ln label={`Your ${manyShares(c.mine)} cost`}>{usd(mine.cost)}</Ln><Ln label="They would sell for" tone={gainTone(mine.worth - mine.cost)}>{usd(mine.worth)}</Ln></> : <Ln label="You hold">none</Ln>}
    </Panel>
  );
}
function BondPanel({ s, b, onClose, openOrder, openCompany }: { s: GameState; b: E.BondRow; onClose: () => void; openOrder: (o: Order) => void; openCompany: OpenCompany }) {
  const mine = E.portfolioView(s).bonds.find((x) => x.id === b.id);
  return (
    <Panel title={`${b.name} bond`} cue={<>rated <Grade name={b.gradeName} /></>} onClose={onClose} foot={<><button className="btn" disabled={b.issuer === E.keyOf(s)} onClick={() => openOrder({ kind: 'bond', id: b.id, side: 'buy' })}>BUY</button><button className="btn" disabled={b.mine <= 0} onClick={() => openOrder({ kind: 'bond', id: b.id, side: 'sell' })}>SELL</button></>}>
      <CompanyButton onClick={() => openCompany({ key: b.issuer, from: 'INVEST', start: 'total' })} />
      <Ln label="Yearly interest on each $100">{rate(b.coupon)}</Ln><Ln label="Earns a year, bought now and held to the end">{rate(b.yield)}</Ln>
      <Ln label="Paid back in">{timeLeft(b.weeksLeft)}</Ln><Ln label="On offer">{usd(b.onOffer)}</Ln>
      {mine ? <Ln label={`Your ${usd(b.mine)} cost · would sell for`}>{usd(mine.cost)} · <span className={gainTone(mine.worth - mine.cost)}>{usd(mine.worth)}</span></Ln> : <Ln label="You hold">none</Ln>}
    </Panel>
  );
}
const SIDES: [Side, string][] = [['buy', 'BUY'], ['sell', 'SELL']];
/** Why our company may not be able to carry a takeover, and the figures behind it. The order can still be given. */
function TakeoverWarning({ w, name }: { w: E.TakeoverWarning; name: string }) {
  return <>
    <Note bad head={`Warning: this can sink ${name}.`}>{w.reasons.map((r) => r.text).join(' ')} {w.assumes}</Note>
    <Ln kind="s" label="New debt, with what the other company owes" tone="amber">{usd(w.debt.added)}</Ln>
    <Ln kind="s" label="Interest a week, afterwards">{usd(w.interest)}</Ln><Ln kind="s" label="Paid back on loans a week">{usd(w.repayments)}</Ln>
    <Ln kind="s" label="Both earned a week, over the last year" tone={w.profit < w.interest + w.repayments ? 'bad' : ''}>{usd(w.profit)}</Ln>
    <Ln kind="s" label="Cash and unused credit, afterwards">{usd(w.funds)}</Ln>
    <Ln kind="s" label="which lasts, if nothing changes" tone={w.weeks !== null ? 'bad' : ''}>{w.weeks === null ? 'as long as the loan runs' : `about ${many(w.weeks, 'week')}`}</Ln>
    <Ln kind="s" label="Credit rating, by these figures"><To from={w.rating.before} to={w.rating.after} tone={gradeTone(w.rating.after)} /></Ln>
    {w.load.after !== null && <Ln kind="s" label="Complexity load, of the cap"><To from={pct(w.load.before)} to={pct(w.load.after)} tone={w.load.after > 1 ? 'bad' : ''} /></Ln>}
  </>;
}
/** An order for a company's shares. When the engine says it goes past half, the whole takeover is listed with it. */
export function ShareOrder({ s, act, company, start, onClose }: { s: GameState; act: Act; company: string; start: Side; onClose: () => void }) {
  const [side, setSide] = useState<Side>(start), [typed, setTyped] = useState<number | null>(null), [by, setBy] = useState<'shares' | 'money'>('shares'), [dollars, setDollars] = useState(1000);
  const row = E.brokerageView(s).companies.find((c) => c.key === company), base = useMemo(() => E.shareOrderPreview(s, company, 0, side), [s, s.tick, s.personal.cash, company, side]);
  const limit = side === 'buy' ? base.weekLeft : base.held, step = niceStep(Math.max(base.most, 1)), mostDollars = side === 'buy' ? Math.floor(base.mostCash / 100) : Math.ceil(base.mostCash / 100), n = by === 'money' ? (side === 'sell' && dollars === mostDollars ? base.most : E.sharesForMoney(s, company, dollars * 100, side)) : typed ?? Math.min(base.most, step * 10);
  // A takeover is worked out on a copy of the whole realm, so only when something it depends on has changed.
  const p = useMemo(() => E.shareOrderPreview(s, company, n, side), [s, s.tick, s.personal.cash, s.ledger.cash, s.ledger.revolver, base.held, base.weekLeft, company, n, side]);
  // A takeover is paid by the company: from cash, then the credit line, then a loan of its own.
  const t = p.takeover, pay = usePay(s, t?.bill ?? 0, { funds: t ?? { cashShort: 0, creditAvailable: 0, canIssueBond: false }, loan: t?.loan }), name = briefName(E.companyNameOf(s)), over = p.partAfter > 0.5, buy = side === 'buy';
  const refusal = n <= 0 ? (base.most > 0 ? (by === 'money' ? 'Enter a larger amount' : 'Enter a number of shares') : E.shareOrderPreview(s, company, 1, side).refusal ?? p.refusal) : p.refusal;
  const above = t ? `${pct(t.premiumRate)} above the market value` : 'with a premium on the market value';
  const past = E.isPublic(s) ? `Past 50% ${name} takes it over. Its founder is paid in cash, ${above}, and all other shares become shares of ${name}.`
    : `Past 50% ${name} takes it over. ${name} is private, so every other shareholder is paid in cash, ${above}. It stays private.`;
  if (!row) return null;
  return (
    <Window title={`${p.name} · shares`} cue="trades at once" onClose={onClose} strip={<Strip cells={[
      ['Price', row.worthless ? 'none' : price(row.price), row.yearChange === null ? 'no year yet' : `${pct(row.yearChange, 1, true)} year`, row.yearChange === null ? '' : gainTone(row.yearChange)], ['Run by', row.runBy === 'computer' ? 'computer' : row.runBy === 'you' ? 'you' : 'a player', `rated ${row.gradeName}`],
      ['You hold', partText(p.partBefore), fewShares(p.held)], ['After', partText(p.partAfter), over ? 'over half' : fewShares(p.heldAfter), over ? 'amber' : '', over ? 'amber' : ''],
    ]} />} confirm={{ label: t ? 'BUY AND TAKE OVER' : `${buy ? 'BUY' : 'SELL'} ${manyShares(p.stopped && p.trades > 0 ? p.trades : n).toUpperCase()}`, refusal, pay, run: () => doing(act, onClose)(buy ? E.buyShares(s, company, p.stopped && p.trades > 0 ? p.trades : n, { confirmTakeover: p.crossesControl, credit: pay.credit }) : E.sellShares(s, company, n)) }}>
      <div style={{ padding: '7px 0 2px' }}><Choice label="Side" value={side} set={(x) => { setSide(x); setTyped(null); }} options={SIDES} /></div>
      <div style={{ padding: '4px 0 2px' }}><Choice label="Order by" value={by} set={setBy} options={[['shares', 'BY SHARES'], ['money', 'BY AMOUNT']]} /></div>
      {by === 'shares' ? <ShareStepper label={buy ? 'Shares to buy' : 'Shares to sell'} note={buy ? `${shares(base.weekLeft)} left this week (${pct(F.buyPerTick, 0)})` : `you hold ${shares(p.held)}`} value={n} set={setTyped} step={step} max={limit} most={base.most} />
        : <Stepper label={buy ? 'Spend, at most' : 'Raise, at most'} note={`that ${buy ? 'buys' : 'sells'} ${manyShares(n)}`} value={dollars} set={setDollars} step={niceStep(Math.max(dollars, 1000))} most={mostDollars} show={(x) => '$' + count(x)} />}
      {buy && base.capRoom !== null && <Ln label={`Left for you under the ${pct(F.aiOwnershipCap, 0)} limit`}>{base.capRoom > 0 ? manyShares(base.capRoom) : 'none'}</Ln>}
      <Ln kind="b" label={buy ? `You pay, from your own ${usd(s.personal.cash)}` : 'You get'}>{p.cash < 100_00 ? price(p.cash) : usd(p.cash)}</Ln>
      {p.fresh > 0 && <Ln label="New shares the company sells for this">{shares(p.fresh)}</Ln>}
      {p.stopped && p.trades > 0 && <Note bad head={`This order stops at half: ${manyShares(p.trades)}.`}>{p.stopped.why}.</Note>}
      {t && <Note bad head="This order takes over the company.">{past}</Note>}
      {t?.warning && <TakeoverWarning w={t.warning} name={name} />}
      {!t && p.crossesControl && <Note bad head="This order would take over the company.">{past}</Note>}
      {t && <>
        <Ln label="Its shares count for, each">{price(t.price)}</Ln>
        {t.path === 'cash' ? <><Ln kind="b" label={`${name} pays all other holders, in cash`}>{usd(t.bill)}</Ln><Ln kind="s" label="to its founder">{usd(t.toFounder)}</Ln><Ln kind="s" label="to everyone else">{usd(t.toOthers)}</Ln></>
          : <Ln kind="b" label={`${name} pays its founder, in cash`}>{usd(t.bill)}</Ln>}
        <Ln kind="s" label={`of that, the ${pct(t.premiumRate)} premium for giving up the company`}>{usd(t.premium)}</Ln>
        <Ln kind="s" label="from its cash">{usd(t.fromCash)}</Ln><Ln kind="s" label="from its credit line">{usd(t.fromCredit)}</Ln>
        {t.loan > 0 ? <Ln kind="s" label={`${one(t.loanWeeks / 48).replace('.0', '')}-year loan at ${pct(t.loanRate)}`} tone="amber">{usd(t.loan)} · {usd(t.loanWeekly)} a week</Ln> : <Ln kind="s" label="with a loan">none needed</Ln>}
        {t.path === 'shares' ? <>
          <Ln label={`All other shares become shares of ${name}, at`}>{price(t.buyerPrice)}</Ln>
          <Ln kind="s" label="new shares for you">{shares(t.newForYou)}</Ln><Ln kind="s" label="new shares for the other holders">{shares(t.newForOthers)}</Ln>
        </> : <p className="sub" style={{ margin: '4px 0' }}>{name} stays private and gives out no shares. What you hold of the other company goes into it.</p>}
        {t.entryTax > 0 && <><Ln label="Entry tax, from your own cash" tone="amber">{usd(t.entryTax)}</Ln><Ln kind="s" label="on what you paid for your shares in all">{usd(t.counted)}</Ln></>}
        <Ln kind="b" label={`All it costs: this order${t.entryTax > 0 ? ', the entry tax' : ''} and what ${name} pays`}>{usd(t.total)}</Ln>
        <Ln label={`${name} gets`}>{many(t.buildings, 'building')} · {usd(t.cashGained)} cash</Ln>
        {t.severance + t.severanceOwed > 0 && <Ln kind="s" label="after the severance of its executives, out of its cash" tone="amber">{usd(t.severance + t.severanceOwed)}</Ln>}
        <Ln kind="s" label="and takes on debts and taxes of" tone={t.debtsAssumed > 0 ? 'amber' : ''}>{usd(t.debtsAssumed)}</Ln>
        <Ln label="All its debt"><To from={usd(E.debtOf(s))} to={usd(t.debtAfter)} tone="amber" /></Ln>
        <Ln label="Complexity load"><To from={pct(t.loadBefore)} to={pct(t.loadAfter)} tone={t.loadAfter > 1 ? 'bad' : ''} /></Ln>
        <Ln label="Work your people get done"><To from={pct(t.workBefore)} to={pct(t.workAfter)} tone={t.workAfter < t.workBefore ? 'bad' : ''} /></Ln>
        <Ln label="Overhead a week, afterwards">{usd(t.overheadAfter)}</Ln>
        <Ln label="Credit rating"><To from={t.gradeBefore} to={t.gradeAfter} tone={gradeTone(t.gradeAfter)} /></Ln>
        <Ln label={`Your part of ${name}`}><To from={pct(t.ownPartBefore)} to={pct(t.ownPartAfter)} tone={t.ownPartAfter < t.ownPartBefore ? 'amber' : 'good'} /></Ln>
        {t.loadAfter > 1 && <Note bad head="More than you can manage.">Sell buildings before next week, or this can sink your company.</Note>}
      </>}
      <Ln label="Average price per share">{p.cash > 0 ? price(p.average) : '–'}</Ln>
      <Ln label="Cost of trading, in that">{usd(p.tradingCost)}</Ln>
      <Ln label="Your order moves the price">{pct(p.priceMove, 2, true)}</Ln>
      {!t && <Ln label={`Your part of ${p.name}`}><To from={pct(p.partBefore, 2)} to={pct(p.partAfter, 2)} tone="amber" /></Ln>}
      {!t && buy && p.toControl > 0 && <Ln label="Shares you still lack for a takeover">{shares(Math.max(0, p.toControl - Math.max(0, p.heldAfter - p.held)))}</Ln>}
      <Ln label="Your own cash afterwards">{usd(p.ownCashAfter)}</Ln>
    </Window>
  );
}
function BondOrder({ s, act, id, start, onClose }: { s: GameState; act: Act; id: number; start: Side; onClose: () => void }) {
  const [side, setSide] = useState<Side>(start), [typed, setTyped] = useState<number | null>(null), b = E.brokerageView(s).bonds.find((x) => x.id === id), base = E.bondOrderPreview(s, id, 0, side), buy = side === 'buy';
  if (!b) return null;
  const n = typed ?? Math.min(base.most, 10 * base.lot) / 100, p = E.bondOrderPreview(s, id, n * 100, side), refusal = n <= 0 ? (base.most > 0 ? 'Enter an amount' : E.bondOrderPreview(s, id, base.lot, side).refusal) : p.refusal;
  return (
    <Window title={`${b.name} · bond`} cue="trades at once" onClose={onClose} strip={<Strip cells={[
      ['Price', '$' + one(b.price / 100), 'per $100'], ['Pays', pct(b.coupon), `yields ${pct(b.yield)}`], ['Left', timeLeft(b.weeksLeft), `rated ${b.gradeName}`], ['After', money(p.heldAfter), `now ${short(p.held)}`],
    ]} />} confirm={{ label: `${buy ? 'BUY' : 'SELL'} ${usd(n * 100)} BOND`, refusal, run: () => doing(act, onClose)(buy ? E.buyBond(s, id, n * 100) : E.sellBond(s, id, n * 100)) }}>
      <div style={{ padding: '7px 0 2px' }}><Choice label="Side" value={side} set={(x) => { setSide(x); setTyped(null); }} options={SIDES} /></div>
      <Stepper label="Amount of the loan" note={`steps of ${usd(p.lot)}`} value={n} set={setTyped} step={p.lot / 100} max={(buy ? b.onOffer : b.mine) / 100} most={base.most / 100} show={(x) => '$' + count(x)} />
      <Ln label={buy ? 'On offer' : 'You hold'}>{usd(buy ? b.onOffer : b.mine)}</Ln>
      <Ln kind="b" label={buy ? `You pay, from your own ${usd(s.personal.cash)}` : 'You get'}>{usd(p.cash)}</Ln>
      <Ln label="That is, per $100">{p.cash > 0 ? price(p.per100) : '–'}</Ln><Ln label="Cost of trading, in that">{usd(p.tradingCost)}</Ln>
      <Ln label="Your order moves the price">{pct(p.priceMove, 2, true)}</Ln>
      <Ln label={buy ? `It pays you, every ${p.paymentWeeks} weeks` : `Interest you give up, every ${p.paymentWeeks} weeks`}>{usd(p.perPayment)}</Ln>
      <Ln label="Paid back in full in">{timeLeft(b.weeksLeft)}</Ln>
      <Ln label="Your own cash afterwards">{usd(p.ownCashAfter)}</Ln>
    </Window>
  );
}

// --- skills ----------------------------------------------------------------------------------------------------------
const SPAN_LOAD: Record<Span, string> = { workforce: 'Employees', footprint: 'buildings', vertical: 'different products' };
/** A bonus to learning speed, with a second decimal while it is too small for one. */
const bonus = (x: number): string => pct(x, x > 0 && x < 0.001 ? 2 : 1, true);
const SPAN_SHORT: Record<Span, string> = { workforce: 'Workforce', footprint: 'Footprint', vertical: 'Vertical' };
function Skills({ s, act }: { s: GameState; act: Act }) {
  const v = E.skillsView(s), [sel, setSel] = useState<string | null>(null), pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null);
  const over = v.ratio > 1, span = v.spans.find((x) => x.id === sel), industry = v.industries.find((x) => x.domain === sel);
  const mark = Math.min(1, v.fullAt);
  return (
    <Screen chosen={sel} strip={<><Strip cells={[
      ['Load', one(v.load), `of cap ${one(v.cap)}`], ['Load / cap', pct(v.ratio), over ? 'over the cap' : 'within cap', over ? 'amber' : ''],
      ['Learning', pct(v.learning), v.load > 0 ? 'of full rate' : 'nothing runs', v.learning >= 1 ? 'good' : ''], v.weeksHeld >= v.weeksNeeded ? ['Bonus', bonus(v.bonusNow), 'if closed', v.bonusNow > 0 ? 'good' : ''] : ['Bonus', `${v.weeksHeld} of ${v.weeksNeeded}`, 'weeks held'],
    ]} /><div style={{ flex: 'none', padding: '6px 12px 2px', borderBottom: '1px solid var(--line)' }}>
      <div role="img" aria-label={`Load ${one(v.load)} of cap ${one(v.cap)}; learning is fastest from ${pct(v.fullAt, 0)} of the cap`} style={{ position: 'relative', height: 6, borderRadius: 1, background: 'var(--line)' }}>
        <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.min(1, v.ratio) * 100}%`, background: over ? 'var(--bad)' : 'var(--amber)' }} /><span style={{ position: 'absolute', left: `${mark * 100}%`, top: -3, bottom: -3, width: 2, background: 'var(--text)' }} /></div>
      <div className="mono muted" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, paddingTop: 3 }}><span>load {one(v.load)}</span><span>fastest from {pct(v.fullAt, 0)}, the mark</span><span>cap {one(v.cap)}</span></div>
    </div></>} dock={industry ? <CoursePanel key={industry.domain} s={s} domain={industry.domain} act={act} onClose={close} /> : span && (
      <Panel title={`${SPAN_SHORT[span.id]} · level ${one(span.level)}`} cue="kept across companies" onClose={close}>
        <Ln label={`Carries the load of ${SPAN_LOAD[span.id]}`}>{one(span.load)} · {pct(span.loadShare)}</Ln>
        <Ln label="Level when this company started">{one(span.level - span.growth)}</Ln><Ln label="Gained since" tone="good">+{span.growth.toFixed(2)}</Ln>
        <Ln label="Learning speed, raised by closing a company">{pct(span.speed)}</Ln>
        <Ln label="Pace, slowed by its growth, now and if closed"><To from={pct(span.rest.paceNow, 0)} to={pct(span.rest.paceAfter, 0)} tone="good" /></Ln>
        <p className="sub" style={{ margin: '8px 0 0' }}>The higher the level, the more load your people can carry before work slows down. It grows fastest when this kind of load is a large part of the whole.</p>
      </Panel>
    )}>
      <Sec title="Three spans" right={`level ${one(v.startLevel)} at the start`} />
      <Table cols={[['Span', 34], ['Level', 17], ['This run', 18], ['Speed', 14], ['Load', 17]]}>
        {v.spans.map((x) => <Row key={x.id} sel={sel === x.id} tap={() => pick(x.id)} head={{ text: SPAN_SHORT[x.id], sub: SPAN_LOAD[x.id] }} cells={[one(x.level), { text: `+${one(x.growth)}`, tone: x.growth >= 0.05 ? 'good' : '' }, pct(x.speed, 0), { text: one(x.load), sub: v.load > 0 ? pct(x.loadShare) : undefined }]} />)}
      </Table>
      <Sec title="Studying now" right="one course at a time" />
      <Table cols={[['Course', 40], ['Done', 19], ['Left', 18], ['Levels', 23]]}>
        {v.study ? <Row sel={false} tap={() => setSel(v.study!.domain)} head={{ text: v.study.name, sub: `in ${v.study.industry}` }} cells={[`${v.study.weeksDone} wk`, `${v.study.weeksLeft} wk`, v.study.levels > 0 ? { text: `+${one(v.study.levels)}`, tone: 'good' } : '–']} />
          : <Row head={{ text: 'Nothing', sub: 'choose an industry below' }} cells={['–', '–', '–']} />}
      </Table>
      <Sec title="Industry experience" right="best known counts in full" />
      <Table cols={[['Industry', 37], ['Level', 16], ['Workforce', 22], ['Off load', 25]]}>
        {v.industries.map((x) => <Row key={x.domain} sel={sel === x.domain} tap={() => pick(x.domain)} head={{ text: x.name, sub: x.status, subTone: v.study?.domain === x.domain ? 'amber' : undefined }}
          cells={[one(x.level), pct(x.skill), x.relief > 0 ? { text: pct(-x.relief), tone: 'good' } : '–']} />)}
      </Table>
    </Screen>
  );
}
function CoursePanel({ s, domain, act, onClose }: { s: GameState; domain: IndustryDomain; act: Act; onClose: () => void }) {
  const [pick, setPick] = useState<number | null>(null), first = E.courseView(s, domain).courses.find((c) => c.state === 'open')?.level;
  const level = pick ?? first, v = E.courseView(s, domain, level), chosen = v.courses.find((c) => c.level === level && c.state === 'open'), free = v.weeksUntilFree;
  const state = (c: E.CourseRow): Cell => c.state === 'held' ? { text: 'HELD', tone: 'good' } : c.state === 'studying' ? { text: `${free} WK`, tone: 'amber' } : c.state === 'closed' ? { text: 'CLOSED', tone: 'muted' } : free ? { text: `${free} WK`, tone: 'amber' } : { text: 'OPEN', tone: c.refusal ? 'muted' : 'amber' };
  const needs = (c: E.CourseRow) => (/needs the ([\w']+)/i.exec(c.reason ?? '')?.[1] ?? '').toLowerCase();
  const sub = (c: E.CourseRow): string => c.state === 'held' ? 'finished' : c.state === 'studying' ? 'studying now' : c.state === 'closed' ? (needs(c) ? `needs the ${needs(c)}` : c.reason ?? '') : free ? 'after your current one' : c.refusal ? c.refusal.toLowerCase() : c.rounds ? `${many(c.rounds, 'round')} finished` : 'can start now';
  return (
    <Panel title={`${v.industry} · level ${one(v.level)}`} cue={`own cash ${money(v.ownCash)}`} onClose={onClose} foot={
      free ? <button className="btn" disabled style={{ whiteSpace: 'normal', fontFamily: 'var(--sans)', fontWeight: 400, opacity: 0.8 }}>Enroll opens in {many(free, 'week')},<br />when the {v.study?.name.toLowerCase().replace(/^b/, 'B')} in {v.study?.industry} ends</button>
        : chosen && <button className="btn go" disabled={!!chosen.refusal} onClick={() => act(E.enroll(s, domain, chosen.level))}>ENROLL · {usd(chosen.cost)} · {chosen.weeks} WEEKS</button>}>
      <Table cols={[['Course', 37], ['Cost', 19], ['Weeks', 14], ['Levels', 14], ['', 16]]}>
        {v.courses.map((c) => <Row key={c.level} sel={chosen?.level === c.level && !free} tap={c.state === 'open' ? () => setPick(c.level) : undefined} head={{ text: c.name, sub: sub(c), subTone: c.state === 'open' && free ? 'amber' : undefined }}
          cells={[usd(c.cost), String(c.weeks), c.levels ? `+${one(c.levels)}` : '–', state(c)]} />)}
      </Table>
      {v.next && <><Ln label={`Workforce skill, after the ${v.next.name.toLowerCase()}`}><To from={pct(v.next.skillBefore)} to={pct(v.next.skillAfter)} tone="good" /></Ln>
        <Ln label={`Load taken off ${v.industry}, after it`}><To from={pct(v.next.reliefBefore)} to={pct(v.next.reliefAfter)} tone="good" /></Ln></>}
      {domain === 'FINANCIAL_SERVICES' && <Ln label={`${K.securitiesCourse.name}`}>needed to go public</Ln>}
    </Panel>
  );
}

// --- reset ------------------------------------------------------------------------------------------------------------
function Reset({ s, act }: { s: GameState; act: Act }) {
  const [give, setGive] = useState(0), [w, setW] = useState<Record<Span, number>>({ workforce: 1, footprint: 1, vertical: 1 }), [asking, setAsking] = useState(false);
  const v = E.resetView(s, give / 100, w), parts = w.workforce + w.footprint + w.vertical, name = briefName(E.companyNameOf(s)), minus = (c: number): Cell => (c > 0 ? { text: usd(-c), tone: 'bad' } : { text: '$0' });
  const gated = v.weeksNeeded > 0, ready = v.weeksShort === 0;
  return (
    <>
      <Screen strip={<Strip cells={[
        gated ? [`Held ${pct(K.resetGateRatio, 0)}`, `${v.weeksAtCap} of ${v.weeksNeeded}`, ready ? 'bonus is open' : `${v.weeksShort} wk short`, ready ? 'good' : 'amber'] : ['Exit tax', money(v.tax), `over ${short(v.taxFree)}`],
        ['Take home', money(v.payout), v.payout < 0 ? 'you pay in' : 'after tax', v.payout < 0 ? 'bad' : ''], ['Growth', pct(v.growth, 1, true), 'this run', v.growth > 0 ? 'good' : ''],
        ['Bonus', bonus(v.pointsWhenReady), ready ? 'if closed' : `after ${v.weeksNeeded} wk`, ready && v.points > 0 ? 'good' : ''],
      ]} />} dock={
        <aside className="panel dock" aria-label="Reset plan" style={{ paddingTop: 8 }}>
          <div className="dh" style={{ minHeight: 24, marginRight: 0 }}><h2>Reset plan</h2><span>bonus <span className={v.points > 0 ? 'good' : 'amber'}>{ready ? (v.points > 0 ? `${bonus(v.points)} learning speed` : 'none: no growth yet') : `none until ${v.weeksNeeded} weeks`}</span></span></div>
          <Stepper label="Give up cash" note={`${usd(v.given)}${give === 0 ? ' · a larger bonus for cash' : v.pointsWhenReady > 0 ? ` · makes the bonus ${pct(v.giveLift)} larger` : ' · there is no bonus to raise'}`} value={give} set={setGive} step={5} max={100} typed={false} width={62} show={(x) => `${x}%`} />
          {v.gainedWhenReady && E.SPANS.map((k) => <Stepper key={k} label={SPAN_SHORT[k]} note={`${bonus(v.gainedWhenReady[k])} speed · clears ${pct(v.rest[k].cleared, 0)} of slowdown`} value={w[k]} set={(n) => setW({ ...w, [k]: n })} step={1} max={99} typed={false} width={62} show={(x) => `${x} of ${parts}`} />)}
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 8 }}><button className="btn stop" style={{ flex: 'none', width: 138 }} onClick={() => setAsking(true)}>CLOSE COMPANY</button><span className="muted" style={{ fontSize: 11.5 }}>The bonus follows how much your skills grew in this run{gated ? `, once ${v.weeksNeeded} weeks are held` : ''}. A last check opens first.</span></div>
        </aside>
      }>
        <Sec title="If you closed today" right="whole dollars" />
        <Table low cols={[['Line', 44], ['Basis', 28], ['Amount', 28]]}>
          <Row head="Buildings and land" cells={[{ text: 'at market', tone: 'muted' }, usd(v.assets)]} />
          <Row head="Stock" cells={[{ text: `${pct(v.stockAt, 0)} of cost`, tone: 'muted' }, usd(v.stock)]} />
          {(v.research ?? 0) > 0 && <Row head="Research" cells={[{ text: 'to the government', tone: 'muted' }, usd(v.research)]} />}
        {v.heldBonds > 0 && <Row head="Bonds it holds" cells={[{ text: 'to investors', tone: 'muted' }, usd(v.heldBonds)]} />}
          <Row head="Company cash" cells={[{ text: 'in full', tone: 'muted' }, usd(v.cash)]} />
          <Row head="Debts, bonds and tax owed" cells={[{ text: 'paid first', tone: 'muted' }, minus(v.debts)]} />
          {v.severance > 0 && <Row head="Severance of executives" cells={[{ text: 'then', tone: 'muted' }, minus(v.severance)]} />}
          {v.shortfall > 0 && <Row head="Lenders lose" cells={['', { text: usd(v.shortfall), tone: 'amber' }]} />}
          <Row head="Outside holders" cells={[{ text: pct(1 - v.part), tone: 'muted' }, minus(v.outside)]} />
          <Row bold head="Your part" cells={[{ text: pct(v.part), tone: 'muted' }, usd(v.founderPart)]} />
          {v.grantBack > 0 && <Row head="Restart grant goes back" cells={['', minus(v.grantBack)]} />}
          <Row head="Cash given up for bonus" cells={[{ text: `${give}%`, tone: 'muted' }, minus(v.given)]} />
          <Row head="Exit tax on all your cash" cells={[{ text: `over ${short(v.taxFree)}`, tone: 'muted' }, minus(v.tax)]} />
          <Row bold head="Take home" cells={[{ text: 'to own cash', tone: 'muted' }, { text: usd(v.payout), tone: v.payout < 0 ? 'bad' : 'good' }]} />
        </Table>
        <Sec title="Cash you put in" right="over this company's life" />
        <Table low cols={[['', 60], ['', 40]]}>
          <Row head="Put in so far" cells={[usd(v.entry.putIn)]} />
          <Row head="Tax paid on the way in" cells={[{ text: usd(v.entry.paid), tone: v.entry.paid > 0 ? 'amber' : '' }]} />
          <Row head="May still go in tax-free" cells={[usd(v.entry.left)]} />
        </Table>
        <div className="pad lbl" style={{ padding: '4px 12px' }}>After</div>
        <div style={{ padding: '0 12px 8px', borderTop: '1px solid var(--line)' }}><Ln label="You keep">skills, courses, own money</Ln><Ln label="New company starts with">{usd(v.nextInjection)} of your cash</Ln><Ln kind="s" label="and a government grant">{usd(v.grant)}</Ln><Ln label="Companies closed so far">{E.founderOf(s).resets.length}</Ln></div>
      </Screen>
      {asking && <Window title={`Close ${name}?`} cue="a last check" onClose={() => setAsking(false)} confirm={{ label: 'CLOSE THE COMPANY', danger: true, refusal: null, run: () => doing(act, () => { setAsking(false); setGive(0); })(E.resetCompany(s, { give: give / 100, weights: w })) }}>
        {v.points > 0 ? <Note head={`${bonus(v.points)} learning speed`}>for skills that grew {pct(v.growth)} in this run. {E.SPANS.map((k) => `${SPAN_SHORT[k]} ${bonus(v.gained[k])}`).join(', ')}.</Note>
          : <Note head="No bonus today.">{ready ? 'Your skills have not grown in this run.' : `The company has held ${pct(K.resetGateRatio, 0)} of its cap for ${v.weeksAtCap} of ${v.weeksNeeded} weeks, ${v.weeksShort} short.`}{v.given > 0 ? ` The ${usd(v.given)} you chose to give up would buy nothing.` : ''}</Note>}
        <div className="grp">Sold</div>
        <Ln label="Buildings and land, at market">{usd(v.assets)}</Ln><Ln label={`Stock, at ${pct(v.stockAt, 0)} of cost`}>{usd(v.stock)}</Ln>{v.research > 0 && <Ln label="Research, to the government">{usd(v.research)}</Ln>}{v.heldBonds > 0 && <Ln label="Bonds of other companies, to investors">{usd(v.heldBonds)}</Ln>}<Ln label="Cash in the company">{usd(v.cash)}</Ln>
        <div className="grp">Paid first</div>
        <Ln label="Credit line" tone={v.owed.creditLine ? 'bad' : ''}>{usd(-v.owed.creditLine)}</Ln>
        {v.owed.takeoverLoan > 0 && <Ln label="Takeover loan" tone="bad">{usd(-v.owed.takeoverLoan)}</Ln>}
        {v.owed.absenceLoan > 0 && <Ln label="Government absence loan" tone="bad">{usd(-v.owed.absenceLoan)}</Ln>}
        <Ln label={v.owed.bondCount ? many(v.owed.bondCount, 'bond') : 'Bonds'} tone={v.owed.bonds ? 'bad' : ''}>{usd(-v.owed.bonds)}</Ln>
        <Ln label="Taxes and bond interest owed" tone={v.owed.taxesAndInterest ? 'bad' : ''}>{usd(-v.owed.taxesAndInterest)}</Ln>
        {v.severance > 0 && <Ln label="Severance of your executives" tone="bad">{usd(-v.severance)}</Ln>}
        {v.shortfall > 0 && <Ln label="Lenders lose, not you" tone="amber">{usd(v.shortfall)}</Ln>}
        <Ln label={`Outside holders, ${pct(1 - v.part)} of what is left`} tone={v.outside ? 'bad' : ''}>{usd(-v.outside)}</Ln>
        <div className="grp">Yours</div>
        <Ln label={`Your part, ${pct(v.part)}`}>{usd(v.founderPart)}</Ln>
        {v.grantBack > 0 && <Ln label="Restart grant goes back" tone="bad">{usd(-v.grantBack)}</Ln>}
        <Ln label={`Given up for a bonus, ${give}%`} tone={v.given ? 'bad' : ''}>{usd(-v.given)}</Ln>
        <Ln label="Exit tax" tone={v.tax ? 'bad' : ''}>{usd(-v.tax)}</Ln><Ln kind="s" label="on the cash you would hold, your own included">{usd(v.taxed)}</Ln>
        <Ln kind="s" label={v.taxedBefore > v.allowance ? 'free, as it was taxed at an earlier exit, up to' : 'free of tax, up to'}>{usd(v.taxFree)}</Ln>
        <Ln kind="b" label="You take home" tone={v.payout < 0 ? 'bad' : 'good'}>{usd(v.payout)}</Ln>
        <div className="grp">Cash you put into it</div>
        <Ln label="Put in so far">{usd(v.entry.putIn)}</Ln><Ln kind="s" label="tax paid on the way in, not given back" tone={v.entry.paid ? 'amber' : ''}>{usd(v.entry.paid)}</Ln><Ln kind="s" label="could still go in tax-free">{usd(v.entry.left)}</Ln>
        <div className="grp">Kept and new start</div>
        <Ln label="You keep">skills, experience, courses</Ln><Ln kind="s" label="and your investments">{usd(v.investments)}</Ln>
        <Ln label="New company starts with">{usd(v.nextInjection)} of your cash</Ln><Ln kind="s" label="and a government grant">{usd(v.grant)}</Ln><Ln label="Left in your grant reserve">{usd(v.reserve.after)}</Ln>{v.reserve.fullInAfter > 0 && <Ln kind="s" label="full again in">{many(v.reserve.fullInAfter, 'week')}</Ln>}<Ln kind="s" label="Your own cash after that">{usd(v.ownCashAfter)}</Ln>
        <p className="bad" style={{ margin: '8px 0', fontSize: 12.5 }}>This cannot be undone. Every building, contract and share of {name} is gone{gated && v.weeksAtCap > 0 ? `, and the ${many(v.weeksAtCap, 'week')} start again from 0` : ''}.</p>
      </Window>}
    </>
  );
}
