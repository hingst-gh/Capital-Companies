/** One company as anyone may look it up: its main figures, then its statements, all as of the last closed month. Figures come from engine/companyView.ts. */
import { Fragment, useState } from 'react';
import type { ReactNode } from 'react';
import { F } from '../data/finance.ts';
import { RECIPES } from '../data/recipes.ts';
import type { IndustryDomain, ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { GameState, Statements } from '../engine/index.ts';
import { ShareOrder } from './MeScreens.tsx';
import { Chev, Choice, Row, Sec, Strip, Table, fewShares, gradeTone, many, money, monthYear, one, partText, pct, price, usd } from './kit.tsx';
import type { Act, Cell, Cell4, KitPrefs, SetUi } from './kit.tsx';

/** A company to show, where the player came from, and what the switch shows until the player has used it. */
export interface CompanyLink { key: string; from: string; start: 'total' | 'share' }
export type OpenCompany = (link: CompanyLink) => void;
type Tab = 'SUMMARY' | 'INCOME' | 'BALANCE' | 'CASH FLOW';
const TABS: Tab[] = ['SUMMARY', 'INCOME', 'BALANCE', 'CASH FLOW'];
/** Names that fit a strip cell. */
export const SHORT_INDUSTRY: Partial<Record<IndustryDomain, string>> = { MANUFACTURING_LOGISTICS: 'Mfg', MEDIA_CREATIVE_RETAIL: 'Retail' };

/** The way in, for a panel or a sheet about a company. */
export function CompanyButton({ onClick }: { onClick: () => void }) {
  return <button className="more way-in" onClick={onClick}>COMPANY FIGURES<Chev /></button>;
}

// --- changes ------------------------------------------------------------------------------------------------
/** What a rise means for an owner, and whether the figure is a cost, whose size is what counts. */
type Means = 'good' | 'bad' | 'neither';
const toneOf = (d: number, rise: Means): string => (d === 0 || rise === 'neither' ? 'muted' : d > 0 === (rise === 'good') ? 'good' : 'bad');
/** The change in percent; only its direction where a percentage says nothing: from zero, from a loss, or across zero. */
function change(now: number, was: number | null | undefined, rise: Means = 'good', sized = false): Cell {
  if (was === null || was === undefined) return { text: '–', tone: 'muted' };
  if (now === was) return { text: '0.0%', tone: 'muted' };
  const usable = was !== 0 && now * was >= 0 && (was > 0 || sized), x = usable ? Math.abs(now / was) - 1 : NaN;
  if (!usable || x > 9.99) return { text: now > was ? 'up' : 'down', tone: toneOf(now - was, rise) };
  return { text: pct(x, 1, true), tone: Math.abs(x) < 0.0005 ? 'muted' : toneOf(x, rise) };
}
/** The change of a ratio in its own unit: −0.2 pt, −0.1x. */
function moved({ now, was }: E.NowWas, unit: ' pt' | 'x' | '', rise: Means): { text: string; tone: string } | null {
  if (now === null || was === null) return null;
  const d = Number(((now - was) * (unit === ' pt' ? 100 : 1)).toFixed(1)) || 0;
  return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${one(Math.abs(d))}${unit}`, tone: toneOf(d, rise) };
}
const cents = (c: number): string => { const text = price(c); return text.length > 13 ? money(c) : text; };
const month = (tick: number): string => monthYear(E.dateOf(tick)).slice(0, 3);
/** "12 months", or what a young company has. */
const covered = (b: { monthsCovered: number; sinceFounding: boolean }): string => (b.sinceFounding ? `${many(b.monthsCovered, 'month')} since founding` : `${many(b.monthsCovered, 'full month')} so far`);

// --- the page ---------------------------------------------------------------------------------------------------
export function CompanyPage({ s, link, ui, setUi, act, back }: { s: GameState; link: CompanyLink; ui: KitPrefs; setUi: SetUi; act: Act; back: () => void }) {
  const [tab, setTab] = useState<Tab>('SUMMARY'), [order, setOrder] = useState<'buy' | 'sell' | null>(null), v = E.companySummary(s, link.key);
  const books = v?.books, hold = v?.holding, limit = pct(F.aiOwnershipCap, 0);
  const about = v && [v.listed && ((v.industry === 'MEDIA_CREATIVE_RETAIL' ? SHORT_INDUSTRY[v.industry] : v.industryName) ?? 'no buildings yet'), v.listed && `founded Y${v.founded.year}`, v.runBy === 'computer' ? `computer-run, own up to ${limit}` : v.runBy === 'you' ? 'your company' : "another player's company"].filter(Boolean).join(' · ');
  return (
    <>
      <div className="co-head">
        <button aria-label={`Back to ${link.from}`} onClick={back}><Chev dir="l" />{link.from}</button>
        <div><h1>{v?.name ?? link.key}</h1><span>{about ?? 'no longer in business'}</span></div>
      </div>
      {!v ? <div className="body"><p className="pad sub">This company no longer exists.</p></div> : !v.listed ? <Private s={s} v={v} /> : <>
        <Strip cells={marketCells(v)} />
        <div className="body">
          {!books ? <p className="pad sub">Its first month has not closed yet, so there are no figures to show.</p>
            : tab === 'SUMMARY' ? <Summary s={s} v={v} books={books} per={(ui.figures ?? link.start) === 'share'} setPer={(x) => setUi({ figures: x })} open={setTab} />
            : <StatementTab s={s} company={link.key} tab={tab} />}
        </div>
        {hold?.canTrade && <div className="co-hold">
          <div>{hold.shares > 0 ? <><span>You hold <span className="mono">{fewShares(hold.shares)}</span> share{fewShares(hold.shares) === '1' ? '' : 's'}</span><small>{partText(hold.part)} · {money(hold.value)}</small></> : <span>You hold none</span>}</div>
          <button className="btn" disabled={hold.shares <= 0} onClick={() => setOrder('sell')}>SELL</button><button className="btn go" onClick={() => setOrder('buy')}>BUY</button>
        </div>}
        <div className="subnav" role="tablist" aria-label="Company">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
        {order && <ShareOrder s={s} act={act} company={link.key} start={order} onClose={() => setOrder(null)} />}
      </>}
    </>
  );
}
function marketCells(v: E.CompanySummary): Cell4[] {
  const m = v.market!, b = v.books, p = m.price, young = b && b.monthsCovered < 12, by = p.now !== null && p.was ? change(p.now, p.was) : null;
  const y = moved(m.dividendYield, ' pt', 'good'), e = moved(m.priceToEarnings, '', 'bad'), order = ['AAA', 'AA', 'A', 'BBB', 'BB', 'B', 'CCC', 'D'], step = m.ratingWas === null ? 0 : order.indexOf(m.ratingWas) - order.indexOf(m.rating);
  return [
    ['Share price', p.now === null ? 'none' : price(p.now), p.now === null ? 'owes too much' : by ? `live ${by.text as string}` : 'live', by?.tone],
    ['Yield', m.dividendYield.now === null ? '–' : pct(m.dividendYield.now), young ? `in ${many(b.monthsCovered, 'month')}` : y?.text, young ? '' : y?.tone],
    ['P/E', m.priceToEarnings.now === null ? '–' : one(m.priceToEarnings.now), m.priceToEarnings.now === null ? (b && b.year.netIncome <= 0 ? 'no profit' : '') : young ? 'yearly rate' : e?.text, young ? '' : e?.tone],
    ['Rating', m.rating, m.ratingWas === null ? 'first rating' : step === 0 ? 'no change' : `was ${m.ratingWas}`, step > 0 ? 'good' : step < 0 ? 'bad' : '', gradeTone(m.rating)],
  ];
}
function Head({ title, toTick, children }: { title: string; toTick: number; children?: ReactNode }) {
  return <div className="co-sec"><div><h2>{title}</h2><span>as of {monthYear(E.dateOf(toTick))} close</span></div>{children}</div>;
}
function Band({ text, right }: { text: string; right?: string }) { return <tr className="band"><th scope="rowgroup" colSpan={3}><span><span>{text}</span><span>{right}</span></span></th></tr>; }

// --- summary -------------------------------------------------------------------------------------------------------
function Summary({ s, v, books: b, per, setPer, open }: { s: GameState; v: E.CompanySummary; books: E.CompanyBooks; per: boolean; setPer: (x: 'total' | 'share') => void; open: (t: Tab) => void }) {
  type Key = keyof E.Flows | keyof E.Levels;
  const all = { ...b.year, ...b.balance }, young = b.monthsCovered < 12, m = v.market!;
  const amount = (k: Key): string => (!per ? money(all[k]) : b.perShare[k] === 0 && all[k] !== 0 ? 'under $0.01' : cents(b.perShare[k]));
  // The year a month earlier where the books hold it, else the closed month against the one before.
  const now = b.priorYear ? b.year : b.month, was = b.priorYear ?? b.priorMonth, versus = `${month(b.toTick)} vs ${month(b.toTick - 4)}`;
  // Dividends are paid once a quarter: a month with a payment and one without say nothing about each other.
  const paid = !b.priorYear && was && (now.dividends === 0) !== (was.dividends === 0) ? null : was?.dividends;
  const flow = (k: keyof E.Flows, name: string, tab: Tab) => <Row head={name} tap={() => open(tab)} cells={[amount(k), change(now[k], k === 'dividends' ? paid : was?.[k])]} />;
  const level = (k: keyof E.Levels, name: string, rise: Means = 'good') => <Row head={name} tap={() => open('BALANCE')} cells={[amount(k), change(b.balance[k], b.priorBalance?.[k], rise)]} />;
  const ratio = (name: string, x: E.NowWas, text: string, unit: ' pt' | 'x', rise: Means) => <Row head={name} cells={[text, moved(x, unit, rise) ?? { text: '–', tone: 'muted' }]} />;
  return (
    <>
      <Head title="Figures" toTick={b.toTick}><Choice label="Show amounts as" value={per ? 'share' : 'total'} set={setPer} options={[['total', 'TOTAL'], ['share', 'PER SHARE']]} /></Head>
      <div className="figs"><Table cols={[['Figure', 34], [per ? 'Amount per share' : 'Amount in total', 38], ['vs last month', 28]]}>
        <Band text="Last 12 months" right={[young && covered(b), !b.priorYear && b.priorMonth && versus].filter(Boolean).join(' · ')} />
        {flow('revenue', 'Revenue', 'INCOME')}{flow('ebitda', 'EBITDA', 'INCOME')}{flow('netIncome', 'Net profit', 'INCOME')}{flow('dividends', 'Dividends', 'CASH FLOW')}
        <Band text={`At ${month(b.toTick)} close`} />
        {level('debt', 'Debt', 'bad')}{level('cash', 'Cash')}{level('totalAssets', 'Assets')}{level('equity', 'Equity')}
      </Table></div>
      <Sec title="Ratios" right={young ? 'at a yearly rate' : 'same either way'} />
      <div className="figs ratios"><Table low cols={[['', 34], ['', 38], ['', 28]]}>
        {ratio('Debt to EBITDA', b.debtToEbitda, b.balance.debt === 0 ? 'no debt' : b.debtToEbitda.now === null ? 'no EBITDA' : `${one(b.debtToEbitda.now)}x`, 'x', 'bad')}
        {ratio('Return on assets', b.returnOnAssets, pct(b.returnOnAssets.now), ' pt', 'good')}
      </Table></div>
      {m.onlyPrice && !young && <p className="co-note">Its published books go back 12 months, so changes in the yearly amounts are {versus}, and those of yield and P/E come from the share price alone.</p>}
      <Sec title="Market share" right={`in ${monthYear(E.dateOf(b.toTick))}`} />
      <div className="figs ratios"><ShareTable s={s} company={v.key} low /></div>
    </>
  );
}

// --- market share ----------------------------------------------------------------------------------------------------
const points = (x: E.MonthShare): Cell => moved({ now: x.share, was: x.was }, ' pt', 'good') ?? { text: '–', tone: 'muted' };
/** A company's share of each product it sold in the last closed month. */
function ShareTable({ s, company, low }: { s: GameState; company: string; low?: boolean }) {
  const rows = E.companyShares(s, company)?.rows;
  if (!rows?.length) return <p className="pad sub" style={{ margin: 0 }}>{rows ? 'It sold nothing that month.' : notYet(s)}</p>;
  return <Table low={low} cols={[['Product', 42], ['Share of sales', 30], ['vs last month', 28]]}>{rows.map((x) => <Row key={x.product} head={RECIPES[x.product].name} cells={[partText(x.share), points(x)]} />)}</Table>;
}
const notYet = (s: GameState): string => `Figures appear after ${s.tick < 4 ? 'the first' : 'this'} month closes.`;
/** On a product's sheet: who sold it in the last closed month. A row opens the company's page. */
export function WhoSold({ s, product, openCompany }: { s: GameState; product: ProductId; openCompany: OpenCompany }) {
  const m = E.marketShares(s, product), at = m && monthYear(E.dateOf(m.toTick));
  return (
    <div className="who-sold">
      <div className="lbl">Who sold it{at && ` in ${at}`}</div>
      {!m?.rows.length ? <p className="sub">{m ? `No company sold any in ${at}.` : notYet(s)}</p>
        : <Table cols={[['Company', 33], ['Share', 16], ['vs last month', 29], ['Avg price', 22]]}>{m.rows.map((x) => <Row key={x.key} tap={() => openCompany({ key: x.key, from: 'PRICES', start: 'total' })} head={x.key === E.keyOf(s) ? 'Us' : x.name} cells={[partText(x.share), points(x), x.avgPrice < 1000_00 ? price(x.avgPrice) : usd(x.avgPrice)]} />)}</Table>}
      <div className="lbl">About</div>
    </div>
  );
}

// --- statements ------------------------------------------------------------------------------------------------------
interface Line { label: string; get: (x: Statements) => number; bold?: boolean; sub?: boolean; /** A cost or something owed: more of it is worse. */ cost?: boolean; neither?: boolean; hideZero?: boolean }
/** The lines of the player's own statements under FIN. Costs are below zero. */
const INCOME: Line[] = [
  { label: 'Revenue', get: (x) => x.income.revenue }, { label: 'Cost of goods sold', get: (x) => -x.income.cogs, cost: true }, { label: 'Gross profit', get: (x) => x.income.grossProfit, bold: true },
  { label: 'Wages', get: (x) => -x.income.wages, cost: true, sub: true }, { label: 'Maintenance', get: (x) => -x.income.maintenance, cost: true, sub: true }, { label: 'SG&A and admin', get: (x) => -x.income.sga, cost: true, sub: true },
  { label: 'Freight', get: (x) => -x.income.freight, cost: true, sub: true, hideZero: true }, { label: 'Land rent', get: (x) => -x.income.rent, cost: true, sub: true, hideZero: true },
  { label: 'Executive pay', get: (x) => -x.income.execPay, cost: true, sub: true, hideZero: true }, { label: 'Recruiting fees', get: (x) => -x.income.hiring, cost: true, sub: true, hideZero: true }, { label: 'Severance', get: (x) => -x.income.severance, cost: true, sub: true, hideZero: true },
  { label: 'Depreciation', get: (x) => -x.income.depreciation, cost: true, sub: true }, { label: 'Property tax', get: (x) => -x.income.propertyTax, cost: true, sub: true },
  { label: 'Operating profit', get: (x) => x.income.ebit, bold: true }, { label: 'Interest', get: (x) => -x.income.interest, cost: true },
  { label: 'Income from bonds held', get: (x) => x.income.bondIncome, hideZero: true }, { label: 'Loss on disposals', get: (x) => -x.income.disposal, cost: true, hideZero: true },
  { label: 'Income tax', get: (x) => -x.income.incomeTax, cost: true }, { label: 'Net profit', get: (x) => x.income.netIncome, bold: true },
];
type Balance = Statements['balance'];
const BALANCE: (Omit<Line, 'get'> & { get: (b: Balance) => number })[] = [
  { label: 'Cash', get: (b) => b.cash }, { label: 'Inventory', get: (b) => b.inventory }, { label: 'Facilities (net)', get: (b) => b.netPpe }, { label: 'Land', get: (b) => b.land, hideZero: true },
  { label: 'Surveys and finds', get: (b) => b.surveys, hideZero: true }, { label: 'Research bought', get: (b) => b.research, hideZero: true }, { label: 'Paid above asset value', get: (b) => b.goodwill, hideZero: true }, { label: 'Bonds of other companies', get: (b) => b.bondsHeld, hideZero: true }, { label: 'Total assets', get: (b) => b.totalAssets, bold: true },
  { label: 'Credit line', get: (b) => b.revolver, cost: true }, { label: 'Overdraft', get: (b) => b.overdraft, cost: true, hideZero: true }, { label: 'Government tax loan', get: (b) => b.taxLoan, cost: true, hideZero: true },
  { label: 'Takeover loan', get: (b) => b.acquisitionLoan, cost: true, hideZero: true }, { label: 'Government absence loan', get: (b) => b.absenceLoan, cost: true, hideZero: true }, { label: 'Bonds and interest', get: (b) => b.bonds + b.bondInterest, cost: true, hideZero: true },
  { label: 'Taxes payable', get: (b) => b.taxesPayable, cost: true }, { label: 'Taxes due (prior year)', get: (b) => b.taxesDuePriorYear, cost: true }, { label: 'Total liabilities', get: (b) => b.totalLiabilities, cost: true, bold: true },
  { label: 'Paid-in capital', get: (b) => b.paidIn }, { label: 'Retained earnings', get: (b) => b.retained }, { label: 'Total equity', get: (b) => b.equity, bold: true },
];
const CASH: Line[] = [
  { label: 'Cash from operations', get: (x) => x.cash.operating }, { label: 'Cash from investing', get: (x) => x.cash.investing, neither: true }, { label: 'Cash from financing', get: (x) => x.cash.financing, neither: true }, { label: 'Net change in cash', get: (x) => x.cash.net, bold: true },
];
interface Figures { label: string; now: number; was: number | null; last: number; bold?: boolean; sub?: boolean; rise: Means; sized?: boolean; perShare?: boolean; noChange?: boolean }
const shown = (r: Figures, c: number | null): string => (c === null ? '–' : !r.perShare ? usd(c) : Math.abs(c) < 0.5 && c !== 0 ? 'under $0.01' : cents(c));
/** Statement tables: whole dollars, with each column set just small enough for its longest amount. The parts are widths in percent. */
function Lines({ cols, parts, balance }: { cols: [string, number][]; parts: Figures[][]; balance?: boolean }) {
  const other = (r: Figures) => (balance ? r.was : r.last), all = parts.flat();
  const size = (width: number, of: (r: Figures) => number | null) => ({ fontSize: `min(12px, calc(((min(100vw, 480px) - 12px) * ${width / 100} - 9px) / ${(Math.max(...all.map((r) => shown(r, of(r)).length)) * 0.602).toFixed(2)}))` });
  const a = size(cols[1][1], (r) => r.now), b = size(cols[balance ? 2 : 3][1], other);
  return parts.map((rows, n) => (
    <Fragment key={n}>
      {n > 0 && <Sec title="From this statement" />}
      <Table low cols={n > 0 ? cols.map(([, w]) => ['', w]) : cols}>
        {rows.map((r) => {
          const by: Cell = r.noChange ? { text: '–', tone: 'muted' } : change(r.now, r.was, r.rise, r.sized), now: Cell = { text: <span style={a}>{shown(r, r.now)}</span> }, then: Cell = { text: <span style={b}>{shown(r, other(r))}</span>, tone: r.bold ? '' : 'sub' };
          return <Row key={r.label} bold={r.bold} head={r.sub ? { text: <span className="in">{r.label}</span> } : r.label} cells={balance ? [now, then, by] : [now, by, then]} />;
        })}
      </Table>
    </Fragment>
  ));
}
const TITLE = { INCOME: 'Income statement', BALANCE: 'Balance sheet', 'CASH FLOW': 'Cash flow' };
function StatementTab({ s, company, tab }: { s: GameState; company: string; tab: Exclude<Tab, 'SUMMARY'> }) {
  const st = E.companyStatements(s, company);
  if (!st) return null;
  const at = monthYear(E.dateOf(st.toTick)), prior = monthYear(E.dateOf(st.toTick - 4)), months = many(st.monthsCovered, 'month'), young = st.monthsCovered < 12;
  const flows = (lines: Line[]): Figures[] => lines.map((l) => ({ ...l, now: l.get(st.month), was: st.priorMonth && l.get(st.priorMonth), last: l.get(st.year), rise: l.neither ? 'neither' as const : l.cost ? 'bad' as const : 'good' as const, sized: l.cost || l.neither })).filter((r) => !r.hideZero || r.now !== 0 || !!r.was || r.last !== 0);
  const each = (x: Statements | null) => x && E.perShare(x.income.netIncome, st.shares), ebitda = (x: Statements | null) => x && E.ebitdaOf(x), paid = st.dividends;
  const cols: [string, number][] = [['Line', 35], [at, 23], [st.priorMonth ? `vs ${prior.slice(0, 3)}` : 'Change', 17], [months, 25]];
  return (
    <div className="stmt">
      <Head title={TITLE[tab]} toTick={st.toTick}><span className="co-right">{young && tab !== 'BALANCE' ? covered(st) : 'whole company'}</span></Head>
      {tab === 'BALANCE' ? <Lines balance cols={[['Line', 36], [at, 24], [st.toTick > 4 ? prior : 'Opening', 24], ['Change', 16]]} parts={[
        BALANCE.map((l) => ({ ...l, now: l.get(st.month.balance), was: l.get(st.priorBalance), last: 0, rise: l.cost ? 'bad' as const : 'good' as const })).filter((r) => !r.hideZero || r.now !== 0 || r.was !== 0),
      ]} /> : tab === 'INCOME' ? <Lines cols={cols} parts={[flows(INCOME), [
        { label: 'EBITDA', now: ebitda(st.month)!, was: ebitda(st.priorMonth), last: ebitda(st.year)!, rise: 'good' }, { label: 'Profit per share', now: each(st.month)!, was: each(st.priorMonth), last: each(st.year)!, rise: 'good', perShare: true },
      ]]} /> : <Lines cols={cols} parts={[flows(CASH), [
        { label: 'Dividends paid', now: paid.month, was: paid.priorMonth, last: paid.year, rise: 'good', noChange: (paid.month === 0) !== (paid.priorMonth === 0) },
        { label: 'Cash at the end', now: st.month.balance.cash, was: st.priorBalance.cash, last: st.year.balance.cash, rise: 'good' },
      ]]} />}
    </div>
  );
}

// --- a company that is not listed -----------------------------------------------------------------------------------------
function Private({ s, v }: { s: GameState; v: E.CompanySummary }) {
  const toTick = E.companyShares(s, v.key)?.toTick;
  return (
    <>
      <Strip cells={[
        ['Industry', v.industry ? SHORT_INDUSTRY[v.industry] ?? v.industryName! : 'none yet', v.products === null ? '' : many(v.products, 'product')], ['Age', `${v.ageWeeks} wk`, `since ${monthYear(v.founded)}`], ['City', v.city ?? 'none yet', 'home city'], ['Shares', 'Private', 'not listed'],
      ]} />
      <div className="body">
        {toTick === undefined ? <Sec title="Market share" /> : <Head title="Market share" toTick={toTick} />}
        <ShareTable s={s} company={v.key} />
        <p className="pad" style={{ margin: 0 }}><b style={{ display: 'block' }}>Private company: statements are not published.</b><span className="muted" style={{ fontSize: 12 }}>Only companies with listed shares publish them.</span></p>
      </div>
    </>
  );
}
