/**
 * One company as anyone may look it up: its main figures, then its statements, all as of the last closed month. Laid out as in the sandbox
 * (`src/app/Company.tsx`). The figures are those of `view.companies`, and the full statements are asked for when one is opened.
 */
import { Fragment, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { gradePlace, industryName, productName } from '../catalog.ts';
import { LiveError, sayError } from '../client.ts';
import type { Client } from '../client.ts';
import { gradeTone, money, one, pct, price } from '../format.ts';
import { Chev, MONTH, Row, Strip, Table, Title, YEAR_MONTHS, fewShares, lastClose, many, monthOf, monthYear, partText, usd } from '../figures.tsx';
import type { Cell, Cell4 } from '../figures.tsx';
import type { Company, CompanyStatements, PlayerView, Statement } from '../types.ts';
import { GLOSSARY } from '../glossary.ts';
import { Badge, Choice, Panel } from '../ui.tsx';
import type { Prefs } from '../ui.tsx';
import { ShareOrder } from './tradeWindows.tsx';

/** Opens a company's page over the screen the player is on. `from` stands on the way back. */
export type OpenCompany = (id: string, from: string) => void;
interface PageProps { v: PlayerView; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; client: Client }
/** A screen that companies can be opened from. It stays as it was under the company's page. */
export function WithCompany({ children, ...p }: PageProps & { children: (open: OpenCompany) => ReactNode }) {
  const [at, setAt] = useState<{ id: string; from: string } | null>(null);
  return (
    <>
      {at && <CompanyPage key={at.id} {...p} id={at.id} from={at.from} back={() => setAt(null)} />}
      <div className={at ? 'under' : undefined} style={{ display: at ? 'none' : 'contents' }}>{children((id, from) => setAt({ id, from }))}</div>
    </>
  );
}

const TABS = ['SUMMARY', 'INCOME', 'BALANCE', 'CASH FLOW'] as const;
type Tab = (typeof TABS)[number];
/** Names that fit a strip cell and the line under a company's name. */
const SHORT_INDUSTRY: Record<string, string> = { MANUFACTURING_LOGISTICS: 'Mfg', MEDIA_CREATIVE_RETAIL: 'Retail' };
export const shortIndustry = (id: string): string => SHORT_INDUSTRY[id] ?? industryName(id);
export const Grade = ({ name }: { name: string }) => <span className={'mono ' + gradeTone(name)} style={{ fontSize: 11 }}>{name}</span>;
export const NONE: Cell = { text: '–', tone: 'muted' };

// --- changes --------------------------------------------------------------------------------
type Figure = number | null | undefined;
/** What a rise means for an owner. */
type Means = 'good' | 'bad' | 'neither';
const toneOf = (d: number, rise: Means): string => (d === 0 || rise === 'neither' ? 'muted' : d > 0 === (rise === 'good') ? 'good' : 'bad');
/** The change in percent; only its direction where a percentage says nothing: from zero, from a loss, or across zero. `sized`: a cost, whose size is what counts. */
function change(now: Figure, was: Figure, rise: Means = 'good', sized = false): { text: string; tone?: string } {
  if (now === null || now === undefined || was === null || was === undefined) return { text: '–', tone: 'muted' };
  if (now === was) return { text: '0.0%', tone: 'muted' };
  const usable = was !== 0 && now * was >= 0 && (was > 0 || sized), x = usable ? Math.abs(now / was) - 1 : NaN;
  if (!usable || x > 9.99) return { text: now > was ? 'up' : 'down', tone: toneOf(now - was, rise) };
  return { text: pct(x, 1, true), tone: Math.abs(x) < 0.0005 ? 'muted' : toneOf(x, rise) };
}
interface NowWas { now: number | null; was: number | null }
/** The change of a ratio in its own unit: −0.2 pt, −0.1x. */
function moved({ now, was }: NowWas, unit: ' pt' | 'x' | '', rise: Means): { text: string; tone: string } | null {
  if (now === null || was === null) return null;
  const d = Number(((now - was) * (unit === ' pt' ? 100 : 1)).toFixed(1)) || 0;
  return { text: `${d > 0 ? '+' : d < 0 ? '−' : ''}${one(Math.abs(d))}${unit}`, tone: toneOf(d, rise) };
}

// --- what is worked out here ----------------------------------------------------------------
type Summary = NonNullable<Company['summary']>;
type Year = NonNullable<Summary['current']>;
type Flow = 'revenue' | 'ebitda' | 'netIncome' | 'dividends';
type Level = 'debt' | 'cash' | 'totalAssets' | 'equity';
const over = (a: Figure, b: Figure): number | null => (typeof a === 'number' && typeof b === 'number' && b > 0 ? a / b : null);
/** Shares are counted in thousandths. */
const perShare = (total: Figure, shares: number | null): number | null => { const x = over(total, shares); return x === null ? null : Math.round(x * 1000) || 0; };
interface Books { now: Year; /** The same 12 months a month earlier, when the books hold all of them. */ priorYear: Year | null; /** The balance a month earlier. */ before: Year | null; young: boolean; sinceFounding: boolean }
function booksOf(v: PlayerView, c: Company): Books | null {
  const now = c.summary?.current, before = c.summary?.prior ?? null;
  if (!now) return null;
  const whole = (y: Year | null): boolean => y?.monthsCovered === YEAR_MONTHS;
  return { now, before, priorYear: whole(now) && whole(before) ? before : null, young: !whole(now), sinceFounding: c.ageWeeks !== null && now.monthsCovered * MONTH === now.toTick - (v.tick - c.ageWeeks) };
}
/** "12 months", or what a young company has. */
const covered = (b: Books): string => (b.sinceFounding ? `${many(b.now.monthsCovered, 'month')} since founding` : `${many(b.now.monthsCovered, 'full month')} so far`);
const cents = (c: number): string => { const text = price(c); return text.length > 13 ? money(c) : text; };

/** A company as we may see it. The list everybody gets leaves out what a private company keeps to itself and rounds some parts of the market; our own are in `me.about`. */
function aboutOf(v: PlayerView, id: string): Company | undefined {
  const c = v.companies.find((x) => x.id === id);
  return c && id === v.me.company.id ? { ...c, mainCity: v.me.about.mainCity, marketShare: v.me.about.marketShare, marketShareBefore: v.me.about.marketShareBefore, unitShare: v.me.about.unitShare } : c;
}

// --- the page -------------------------------------------------------------------------------
export function CompanyPage({ v, prefs, setPrefs, client, id, from, back, start = 'SUMMARY' }: PageProps & { id: string; from: string; back: () => void; start?: Tab }) {
  const [order, setOrder] = useState<'buy' | 'sell' | null>(null), [line, setLine] = useState<string | null>(null), body = useRef<HTMLDivElement>(null);
  useEffect(() => { if (line) body.current?.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' }); }, [line]);
  const [tab, show] = useState<Tab>(start), setTab = (t: Tab) => { setLine(null); show(t); }, c = aboutOf(v, id), b = c ? booksOf(v, c) : null, got = useStatements(client, id, v.tick, tab !== 'SUMMARY' && b !== null);
  const limit = v.me.founder.investing.ownershipCap, mine = id === v.me.company.id, held = v.me.founder.investing.companies.find((x) => x.key === id)?.mine ?? 0, s = c?.summary;
  const about = c && [
    c.listed && (c.industry ? shortIndustry(c.industry) : 'no buildings yet'), c.listed && c.ageWeeks !== null && `founded Y${monthOf(v.tick - c.ageWeeks + 1).year}`,
    mine ? 'your company' : c.kind === 'computer' ? `computer-run, own up to ${pct(limit, 0)}` : "another player's company",
  ].filter(Boolean).join(' · ');
  return (
    <>
      <div className="co-head">
        <button aria-label={`Back to ${from}`} onClick={back}><Chev dir="l" />{from}</button>
        <div><h1>{c?.name ?? id}</h1><span>{about ?? 'no longer in business'}</span></div>
      </div>
      {!c ? <div className="body"><p className="pad sub">This company no longer exists.</p></div> : !c.listed || !s ? <Private v={v} c={c} /> : <>
        <Strip cells={marketCells(c, s, b)} />
        <div className="body" ref={body}>
          {!b ? <p className="pad sub">Its first month has not closed yet, so there are no figures to show.</p>
            : tab === 'SUMMARY' ? <SummaryTab v={v} c={c} s={s} b={b} per={(prefs.figures ?? 'total') === 'share'} setPer={(figures) => setPrefs({ figures })} open={setTab} />
            : got.st ? <StatementTab tab={tab} st={got.st} s={s} b={b} line={line} explain={setLine} /> : <p className="pad sub">{got.said || 'Loading the statements…'}{got.retry && <button className="btn" style={{ display: 'block', marginTop: 10 }} onClick={got.retry}>TRY AGAIN</button>}</p>}
        </div>
        {line && tab !== 'SUMMARY' && got.st && <LineNote line={line} onClose={() => setLine(null)} />}
        {!mine && !s.worthless && <div className="over-nav" style={{ flex: 'none' }}>
          <div className="co-hold">
            <div>{held > 0 ? <><span>You hold <span className="mono">{fewShares(held)}</span> share{fewShares(held) === '1' ? '' : 's'}</span><small>{partText(over(held, s.sharesNow))} · {money(s.priceNow === null ? null : (s.priceNow * held) / 1000)}</small></> : <span>You hold none</span>}</div>
            <button className="btn" disabled={held <= 0} onClick={() => setOrder('sell')}>SELL</button><button className="btn go" onClick={() => setOrder('buy')}>BUY</button>
          </div>
        </div>}
        <div className="subnav" role="tablist" aria-label="Company">{TABS.map((t) => <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>{t}</button>)}</div>
      </>}
      {order && <ShareOrder v={v} company={id} start={order} onClose={() => setOrder(null)} />}
    </>
  );
}
function marketCells(c: Company, s: Summary, b: Books | null): Cell4[] {
  // What the page would have shown a month earlier. Without the books of that year, today's figures at the price of then.
  const now = s.worthless ? null : s.priceNow, was = s.prior?.price ?? null, scale = b ? YEAR_MONTHS / b.now.monthsCovered : 0, base = b && (b.priorYear ?? b.now), worth = (p: number | null): number | null => (p === null || s.sharesNow === null ? null : (p * s.sharesNow) / 1000);
  const earnings = (y: Year | null, p: number | null): number | null => over(worth(p), y?.netIncome == null ? null : y.netIncome * scale);
  const yields = { now: over(b?.now.dividends, worth(now)), was: over(base?.dividends, worth(was)) }, pe = { now: earnings(b?.now ?? null, now), was: earnings(base, was) };
  const by = now !== null && was !== null ? change(now, Math.round(was)) : null, y = moved(yields, ' pt', 'good'), e = moved(pe, '', 'bad'), grade = c.rating?.grade ?? null, before = s.prior?.rating ?? null, step = before === null || grade === null ? 0 : gradePlace(before) - gradePlace(grade);
  return [
    ['Share price', now === null ? 'none' : price(now), now === null ? 'owes too much' : by ? `live ${by.text}` : 'live', by?.tone],
    ['Yield', yields.now === null ? '–' : pct(yields.now), b?.young ? `in ${many(b.now.monthsCovered, 'month')}` : y?.text, b?.young ? '' : y?.tone],
    ['P/E', pe.now === null ? '–' : one(pe.now), pe.now === null ? (b && (b.now.netIncome ?? 0) <= 0 ? 'no profit' : '') : b?.young ? 'yearly rate' : e?.text, b?.young ? '' : e?.tone],
    ['Rating', grade ?? '–', before === null ? 'first rating' : before === grade ? 'no change' : `was ${before}`, step > 0 ? 'good' : step < 0 ? 'bad' : '', grade ? gradeTone(grade) : ''],
  ];
}
function Head({ title, toTick, children }: { title: string; toTick: number; children?: ReactNode }) {
  return <div className="co-sec"><div><h2>{title}</h2><span>as of {monthYear(toTick)} close</span></div>{children}</div>;
}
function Band({ text, right }: { text: string; right?: string }) { return <tr className="band"><th scope="rowgroup" colSpan={3}><span><span>{text}</span><span>{right}</span></span></th></tr>; }

// --- summary --------------------------------------------------------------------------------
function SummaryTab({ v, c, s, b, per, setPer, open }: { v: PlayerView; c: Company; s: Summary; b: Books; per: boolean; setPer: (x: 'total' | 'share') => void; open: (t: Tab) => void }) {
  const { now: y, priorYear, before } = b, month = s.months.at(-1), priorMonth = s.months.at(-2), name = (tick: number): string => monthYear(tick).slice(0, 3);
  const amount = (k: Flow | Level): string => {
    const all = y[k], each = perShare(all, s.sharesNow);
    return all === null ? '–' : !per ? money(all) : each === null ? '–' : each === 0 && all !== 0 ? 'under $0.01' : cents(each);
  };
  // The year a month earlier where the books hold it, else the closed month against the one before.
  const now = priorYear ? y : month, was = priorYear ?? priorMonth, versus = `${name(y.toTick)} vs ${name(y.toTick - MONTH)}`;
  // Dividends are paid once a quarter: a month with a payment and one without say nothing about each other.
  const paid = !priorYear && now && was && (now.dividends === 0) !== (was.dividends === 0) ? null : was?.dividends;
  const flow = (k: Flow, text: string, tab: Tab) => <Row head={text} tap={() => open(tab)} cells={[amount(k), change(now?.[k], k === 'dividends' ? paid : was?.[k])]} />;
  const level = (k: Level, text: string, rise: Means = 'good') => <Row head={text} tap={() => open('BALANCE')} cells={[amount(k), change(y[k], before?.[k], rise)]} />;
  const scale = YEAR_MONTHS / y.monthsCovered, atRate = (x: number | null): number | null => (x === null ? null : x * scale);
  const debt: NowWas = { now: over(y.debt, atRate(y.ebitda)), was: priorYear && over(priorYear.debt, priorYear.ebitda) }, assets: NowWas = { now: over(atRate(y.netIncome), y.totalAssets), was: priorYear && over(priorYear.netIncome, priorYear.totalAssets) };
  const ratio = (text: string, x: NowWas, value: string, unit: ' pt' | 'x', rise: Means) => <Row head={text} cells={[value, moved(x, unit, rise) ?? NONE]} />;
  return (
    <>
      <Head title="Figures" toTick={y.toTick}><Choice label="Show amounts as" value={per ? 'share' : 'total'} set={setPer} options={[['total', 'TOTAL'], ['share', 'PER SHARE']]} /></Head>
      <div className="figs"><Table cols={[['Figure', 34], [per ? 'Amount per share' : 'Amount in total', 38], ['vs last month', 28]]}>
        <Band text="Last 12 months" right={[b.young && covered(b), !priorYear && priorMonth && versus].filter(Boolean).join(' · ')} />
        {flow('revenue', 'Revenue', 'INCOME')}{flow('ebitda', 'EBITDA', 'INCOME')}{flow('netIncome', 'Net profit', 'INCOME')}{flow('dividends', 'Dividends', 'CASH FLOW')}
        <Band text={`At ${name(y.toTick)} close`} />
        {level('debt', 'Debt', 'bad')}{level('cash', 'Cash')}{level('totalAssets', 'Assets')}{level('equity', 'Equity')}
      </Table></div>
      <Title text="Ratios" right={b.young ? 'at a yearly rate' : 'same either way'} />
      <div className="figs ratios"><Table low cols={[['', 34], ['', 38], ['', 28]]}>
        {ratio('Debt to EBITDA', debt, y.debt === 0 ? 'no debt' : debt.now === null ? 'no EBITDA' : `${one(debt.now)}x`, 'x', 'bad')}
        {ratio('Return on assets', assets, pct(assets.now), ' pt', 'good')}
      </Table></div>
      {!priorYear && !b.young && <p className="co-note">Its published books go back 12 months, so changes in the yearly amounts are {versus}, and those of yield and P/E come from the share price alone.</p>}
      <Title text="Market share" right={`in ${monthYear(y.toTick)}`} />
      <div className="figs ratios"><ShareTable v={v} c={c} low /></div>
    </>
  );
}

// --- market share ---------------------------------------------------------------------------
/** What the closes do not tell yet. */
export const notYet = (v: PlayerView): string => `Figures appear after ${v.tick < MONTH ? 'the first' : 'this'} month closes.`;
/** A share of a product's sales by units, and how it moved in a month. */
export const sharePoints = (x: { share: number | null; was: number | null }): Cell => moved({ now: x.share, was: x.was }, ' pt', 'good') ?? NONE;
type Sold = PlayerView['market']['products'][string]['lastMonth'];
const soldOf = (v: PlayerView, id: string): Sold | undefined => (v.market.products as Partial<Record<string, PlayerView['market']['products'][string]>>)[id]?.lastMonth;
/** Whether a part of a product's market is in tenths: everybody's figures, or those that only we see of ourselves. */
export const isRough = (v: PlayerView, id: string, own: boolean): boolean => (own ? (v.me.about.rough as string[]).includes(id) : !!soldOf(v, id)?.rough);
/** The same for the month before. */
export const wasRough = (v: PlayerView, id: string, own: boolean): boolean => (own ? (v.me.about.roughBefore as string[]).includes(id) : !!soldOf(v, id)?.roughBefore);
/** A part of the market. The server gives tenths where the exact part would tell what one private company sells. */
export const partOf = (share: number, rough: boolean): string => (!rough ? partText(share) : share === 0 ? 'under 5%' : `~${pct(share, 0)}`);
/** How a part moved. Nothing where one of the two months is in tenths. */
export const movedPart = (x: { share: number; was: number | null }, rough: boolean, before: boolean): Cell => (rough || before ? NONE : sharePoints(x));
/** Why some parts are not exact. */
export const ROUGH = '~ means about. Too few private companies sell this to show exact figures.';
/** Why the change is missing where only the month before is in tenths. */
export const ROUGH_BEFORE = 'No change is shown where too few private companies sold the product the month before.';
/** A company's part of the units sold of each product it sold in the last closed month. */
function ShareTable({ v, c, low }: { v: PlayerView; c: Company; low?: boolean }) {
  const rows = Object.entries(c.unitShare ?? {}), own = c.id === v.me.company.id, rough = (id: string): boolean => isRough(v, id, own), before = (id: string): boolean => wasRough(v, id, own);
  if (!rows.length) return <p className="pad sub" style={{ margin: 0 }}>{c.unitShare ? 'It sold nothing that month.' : notYet(v)}</p>;
  return <>
    <Table low={low} cols={[['Product', 42], ['Share of sales', 30], ['vs last month', 28]]}>{rows.map(([id, x]) => <Row key={id} head={productName(id)} cells={[partOf(x.share, rough(id)), movedPart(x, rough(id), before(id))]} />)}</Table>
    {rows.some(([id]) => rough(id)) && <p className="pad sub" style={{ margin: 0 }}>~ means about. Too few private companies sell {rows.length === 1 ? 'this' : 'such a product'} to show exact figures.</p>}
    {rows.some(([id]) => !rough(id) && before(id)) && <p className="pad sub" style={{ margin: 0 }}>{ROUGH_BEFORE}</p>}
  </>;
}

// --- statements -----------------------------------------------------------------------------
/** Why there are no statements to show, and whether asking again can help. */
export function sayStatements(e: unknown): { said: string; again: boolean } {
  const code = e instanceof LiveError ? e.code : null;
  return code === 'statements_private' ? { said: 'This company is private, so it does not publish its statements.', again: false }
    : code === 'no_such_company' ? { said: 'This company is no longer in business, so it has no statements.', again: false } : { said: sayError(e), again: true };
}
/** Asks for the statements when they are first needed, and again when a new week is published. */
function useStatements(client: Client, id: string, tick: number, wanted: boolean): { st: CompanyStatements | null; said: string; retry?: () => void } {
  const [got, setGot] = useState<{ st: CompanyStatements | null; said: string; again: boolean }>({ st: null, said: '', again: false }), [tries, setTries] = useState(0);
  useEffect(() => {
    if (!wanted) return;
    let gone = false;
    setGot((g) => ({ ...g, said: '', again: false }));
    client.statements(id).then((st) => { if (!gone) setGot({ st, said: '', again: false }); }, (e: unknown) => { if (!gone) setGot({ st: null, ...sayStatements(e) }); });
    return () => { gone = true; };
  }, [client, id, tick, wanted, tries]);
  return { st: got.st, said: got.said, retry: got.again ? () => setTries(tries + 1) : undefined };
}
interface Line<T> { label: string; get: (x: T) => number; bold?: boolean; sub?: boolean; /** A cost or something owed: more of it is worse. */ cost?: boolean; neither?: boolean; hideZero?: boolean }
/** The lines of the player's own statements under FIN. Costs are below zero. */
const INCOME: Line<Statement>[] = [
  { label: 'Revenue', get: (x) => x.income.revenue }, { label: 'Cost of goods sold', get: (x) => -x.income.cogs, cost: true }, { label: 'Gross profit', get: (x) => x.income.grossProfit, bold: true },
  { label: 'Wages', get: (x) => -x.income.wages, cost: true, sub: true }, { label: 'Maintenance', get: (x) => -x.income.maintenance, cost: true, sub: true }, { label: 'SG&A and admin', get: (x) => -x.income.sga, cost: true, sub: true },
  { label: 'Freight', get: (x) => -x.income.freight, cost: true, sub: true, hideZero: true }, { label: 'Land rent', get: (x) => -x.income.rent, cost: true, sub: true, hideZero: true },
  { label: 'Executive pay', get: (x) => -x.income.execPay, cost: true, sub: true, hideZero: true }, { label: 'Recruiting fees', get: (x) => -x.income.hiring, cost: true, sub: true, hideZero: true }, { label: 'Severance', get: (x) => -x.income.severance, cost: true, sub: true, hideZero: true },
  { label: 'Depreciation', get: (x) => -x.income.depreciation, cost: true, sub: true }, { label: 'Property tax', get: (x) => -x.income.propertyTax, cost: true, sub: true },
  { label: 'Operating profit', get: (x) => x.income.ebit, bold: true }, { label: 'Interest', get: (x) => -x.income.interest, cost: true },
  { label: 'Income from bonds held', get: (x) => x.income.bondIncome, hideZero: true }, { label: 'Loss on disposals', get: (x) => -x.income.disposal, cost: true, hideZero: true },
  { label: 'Income tax', get: (x) => -x.income.incomeTax, cost: true }, { label: 'Net profit', get: (x) => x.income.netIncome, bold: true },
];
const BALANCE: Line<Statement['balance']>[] = [
  { label: 'Cash', get: (b) => b.cash }, { label: 'Inventory', get: (b) => b.inventory }, { label: 'Facilities (net)', get: (b) => b.netPpe }, { label: 'Land', get: (b) => b.land, hideZero: true },
  { label: 'Surveys and finds', get: (b) => b.surveys, hideZero: true }, { label: 'Research bought', get: (b) => b.research, hideZero: true }, { label: 'Paid above asset value', get: (b) => b.goodwill, hideZero: true }, { label: 'Bonds of other companies', get: (b) => b.bondsHeld, hideZero: true }, { label: 'Total assets', get: (b) => b.totalAssets, bold: true },
  { label: 'Credit line', get: (b) => b.revolver, cost: true }, { label: 'Overdraft', get: (b) => b.overdraft, cost: true, hideZero: true }, { label: 'Government tax loan', get: (b) => b.taxLoan, cost: true, hideZero: true },
  { label: 'Takeover loan', get: (b) => b.acquisitionLoan, cost: true, hideZero: true }, { label: 'Government absence loan', get: (b) => b.absenceLoan, cost: true, hideZero: true }, { label: 'Bonds and interest', get: (b) => b.bonds + b.bondInterest, cost: true, hideZero: true },
  { label: 'Taxes payable', get: (b) => b.taxesPayable, cost: true }, { label: 'Taxes due (prior year)', get: (b) => b.taxesDuePriorYear, cost: true }, { label: 'Total liabilities', get: (b) => b.totalLiabilities, cost: true, bold: true },
  { label: 'Paid-in capital', get: (b) => b.paidIn }, { label: 'Retained earnings', get: (b) => b.retained }, { label: 'Total equity', get: (b) => b.equity, bold: true },
];
const CASH: Line<Statement>[] = [
  { label: 'Cash from operations', get: (x) => x.cashFlow.operating }, { label: 'Cash from investing', get: (x) => x.cashFlow.investing, neither: true }, { label: 'Cash from financing', get: (x) => x.cashFlow.financing, neither: true }, { label: 'Net change in cash', get: (x) => x.cashFlow.net, bold: true },
];
interface Figures { label: string; now: number | null; was: number | null; last: number | null; bold?: boolean; sub?: boolean; rise: Means; sized?: boolean; perShare?: boolean; noChange?: boolean }
const shown = (r: Figures, c: number | null): string => (c === null ? '–' : r.perShare ? cents(c) : usd(c));
/** The names that FIN has for lines that are called something shorter here. */
const IN_FIN: Record<string, string> = { 'Operating profit': 'Operating profit (EBIT)', 'Net profit': 'Net income', 'Bonds and interest': 'Bonds and interest owed' };
/** What a line of a company's statements means: the note that FIN has for it. */
export const noteOf = (label: string): string | undefined => GLOSSARY[IN_FIN[label] ?? label];
interface Explaining { /** The line whose note is open. */ line?: string | null; explain?: (label: string) => void }
export function LineNote({ line, onClose }: { line: string; onClose: () => void }) {
  return <Panel title={line} onClose={onClose}><div style={{ display: 'flex', gap: 8 }}><Badge role="CFO" /><span className="sub" style={{ fontSize: 12.5 }}>{noteOf(line)}</span></div></Panel>;
}
/** Statement tables: whole dollars, with each column set just small enough for its longest amount. The parts are widths in percent. */
function Lines({ cols, parts, balance, line, explain }: { cols: [string, number][]; parts: Figures[][]; balance?: boolean } & Explaining) {
  const other = (r: Figures) => (balance ? r.was : r.last), all = parts.flat();
  const size = (width: number, of: (r: Figures) => number | null) => ({ fontSize: `min(12px, calc(((min(100vw, 480px) - 12px) * ${width / 100} - 9px) / ${(Math.max(...all.map((r) => shown(r, of(r)).length)) * 0.602).toFixed(2)}))` });
  const a = size(cols[1][1], (r) => r.now), b = size(cols[balance ? 2 : 3][1], other);
  return parts.map((rows, n) => (
    <Fragment key={n}>
      {n > 0 && <Title text="From this statement" />}
      <Table low cols={n > 0 ? cols.map(([, w]) => ['', w]) : cols}>
        {rows.map((r) => {
          const by: Cell = r.noChange ? NONE : change(r.now, r.was, r.rise, r.sized), now: Cell = { text: <span style={a}>{shown(r, r.now)}</span> }, then: Cell = { text: <span style={b}>{shown(r, other(r))}</span>, tone: r.bold ? '' : 'sub' };
          return <Row key={r.label} bold={r.bold} sel={line === r.label} tap={explain && noteOf(r.label) ? () => explain(r.label) : undefined} head={r.sub ? { text: <span className="in">{r.label}</span> } : r.label} cells={balance ? [now, then, by] : [now, by, then]} />;
        })}
      </Table>
    </Fragment>
  ));
}
const TITLE = { INCOME: 'Income statement', BALANCE: 'Balance sheet', 'CASH FLOW': 'Cash flow' };
export function StatementTab({ tab, st, s, b, ...taps }: { tab: Exclude<Tab, 'SUMMARY'>; st: CompanyStatements; s: Summary; b: Books } & Explaining) {
  const now = st.statements.month?.current, was = st.statements.month?.prior ?? null, year = st.statements.year?.current ?? null;
  if (!now) return <p className="pad sub">There is no closed month to show.</p>;
  const at = monthYear(st.toTick), prior = monthYear(st.toTick - MONTH), means = (l: { cost?: boolean; neither?: boolean }): Means => (l.neither ? 'neither' : l.cost ? 'bad' : 'good');
  const flows = (lines: Line<Statement>[]): Figures[] => lines.map((l) => ({ ...l, now: l.get(now), was: was && l.get(was), last: year && l.get(year), rise: means(l), sized: l.cost || l.neither, hide: l.hideZero })).filter((r) => !r.hide || !!r.now || !!r.was || !!r.last);
  const each = (x: Statement | null) => x && perShare(x.income.netIncome, s.sharesNow), ebitda = (x: Statement | null) => x && x.income.ebit + x.income.depreciation;
  // The dividends are no line of a statement. The summary has them, month by month, for the same closes.
  const paidIn = (tick: number): number | null => s.months.find((m) => m.toTick === tick)?.dividends ?? null, paid = paidIn(st.toTick), before = paidIn(st.toTick - MONTH);
  const cols: [string, number][] = [['Line', 35], [at, 23], [was ? `vs ${prior.slice(0, 3)}` : 'Change', 17], ['12 months', 25]];
  return (
    <div className="stmt">
      <Head title={TITLE[tab]} toTick={st.toTick}><span className="co-right">{b.young && tab !== 'BALANCE' ? covered(b) : 'whole company'}</span></Head>
      {tab === 'BALANCE' ? <Lines {...taps} balance cols={[['Line', 36], [at, 24], [prior, 24], ['Change', 16]]} parts={[
        BALANCE.map((l) => ({ ...l, now: l.get(now.balance), was: was && l.get(was.balance), last: null, rise: means(l), hide: l.hideZero })).filter((r) => !r.hide || !!r.now || !!r.was),
      ]} /> : tab === 'INCOME' ? <Lines {...taps} cols={cols} parts={[flows(INCOME), [
        { label: 'EBITDA', now: ebitda(now), was: ebitda(was), last: ebitda(year), rise: 'good' }, { label: 'Profit per share', now: each(now), was: each(was), last: each(year), rise: 'good', perShare: true },
      ]]} /> : <Lines {...taps} cols={cols} parts={[flows(CASH), [
        { label: 'Dividends paid', now: paid, was: before, last: b.young ? null : b.now.dividends, rise: 'good', noChange: (paid === 0) !== (before === 0) },
        { label: 'Cash at the end', now: now.balance.cash, was: was && was.balance.cash, last: year && year.balance.cash, rise: 'good' },
      ]]} />}
    </div>
  );
}

// --- a company that is not listed -----------------------------------------------------------
function Private({ v, c }: { v: PlayerView; c: Company }) {
  const mine = c.id === v.me.company.id, city = c.mainCity === null ? undefined : v.cities.find((x) => x.id === c.mainCity)?.name;
  return (
    <>
      <Strip cells={[
        ['Industry', c.industry ? shortIndustry(c.industry) : 'none yet', c.unitShare ? many(Object.keys(c.unitShare).length, 'product') : ''], ['Age', c.ageWeeks === null ? '–' : `${c.ageWeeks} wk`, c.ageWeeks === null ? '' : `since ${monthYear(v.tick - c.ageWeeks + 1)}`],
        mine ? ['City', city ?? 'none yet', 'home city'] : c.rating ? ['Rating', c.rating.grade, 'has bonds', '', gradeTone(c.rating.grade)] : ['Books', 'Hidden', 'not shown'], ['Shares', 'Private', 'not listed'],
      ]} />
      <div className="body">
        {mine && <>{c.unitShare ? <Head title="Market share" toTick={lastClose(v)} /> : <Title text="Market share" />}<ShareTable v={v} c={c} /></>}
        <p className="pad" style={{ margin: 0 }}><b style={{ display: 'block' }}>Private company: statements are not published.</b><span className="muted" style={{ fontSize: 12 }}>Only companies with listed shares publish them. {mine ? 'Other players are not told your home city or your market share.' : 'What it sells, where it stands and its market share are private too. Its credit rating shows only while it has bonds on offer or not yet paid back.'}</span></p>
      </div>
    </>
  );
}
