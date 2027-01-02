/** FIN: our own statements and taxes. Laid out as in the sandbox (`src/app/App.tsx`, Finance). FUNDING is in `Funding.tsx`. */
import { useState } from 'react';
import type { ReactNode } from 'react';
import { buildingName, isLab, productName, rules, userName } from '../catalog.ts';
import type { Client } from '../client.ts';
import { useDesktop, useRoom } from '../desktop.ts';
import { bookNote } from '../../research/parts.tsx';
import { MONTHS, bare, clean, count, many, one, pct, usd } from '../format.ts';
import { MONTH, Row, Screen, SubNav, Table, goods, monthOf } from '../figures.tsx';
import type { Cell } from '../figures.tsx';
import { GLOSSARY } from '../glossary.ts';
import { usePast } from '../past.ts';
import type { PlayerView, Statement } from '../types.ts';
import { Badge, Choice, ExecRead, Kpi, Panel, Sec, change } from '../ui.tsx';
import type { Line, Prefs } from '../ui.tsx';
import type { FundingWindow } from '../window.tsx';
import type { OpsTab } from './Ops.tsx';
import { Funding } from './Funding.tsx';
import { emptyRule } from './Land.tsx';
import { TaxWindow } from './moneyWindows.tsx';

type Report = 'month' | 'quarter' | 'year';
type Versus = NonNullable<Prefs['versus']>;
const TABS = ['IS', 'BS', 'CF', 'FUNDING', 'TAX'] as const;
type Tab = (typeof TABS)[number];
type FinLine = Line & { /** Part of the line above. */ sub?: boolean };

const LINES: Record<'IS' | 'BS' | 'CF', FinLine[]> = {
  IS: [
    { label: 'Revenue', get: (x) => x.income.revenue },
    { label: 'Cost of goods sold', get: (x) => -x.income.cogs, costUp: true },
    { label: 'Gross profit', get: (x) => x.income.grossProfit, bold: true },
    { label: 'Wages', get: (x) => -x.income.wages, costUp: true, sub: true },
    { label: 'Maintenance', get: (x) => -x.income.maintenance, costUp: true, sub: true },
    { label: 'SG&A and admin', get: (x) => -x.income.sga, costUp: true, sub: true },
    { label: 'Freight', get: (x) => -x.income.freight, costUp: true, sub: true, hideZero: true },
    { label: 'Land rent', get: (x) => -x.income.rent, costUp: true, sub: true, hideZero: true },
    { label: 'Executive pay', get: (x) => -x.income.execPay, costUp: true, sub: true, hideZero: true },
    { label: 'Recruiting fees', get: (x) => -x.income.hiring, costUp: true, sub: true, hideZero: true },
    { label: 'Severance', get: (x) => -x.income.severance, costUp: true, sub: true, hideZero: true },
    { label: 'Depreciation', get: (x) => -x.income.depreciation, costUp: true, sub: true },
    { label: 'Property tax', get: (x) => -x.income.propertyTax, costUp: true, sub: true },
    { label: 'Operating profit (EBIT)', get: (x) => x.income.ebit, bold: true },
    { label: 'Interest', get: (x) => -x.income.interest, costUp: true },
    { label: 'Income from bonds held', get: (x) => x.income.bondIncome, hideZero: true },
    { label: 'Loss on disposals', get: (x) => -x.income.disposal, costUp: true, hideZero: true },
    { label: 'Income tax', get: (x) => -x.income.incomeTax, costUp: true },
    { label: 'Net income', get: (x) => x.income.netIncome, bold: true },
  ],
  BS: [
    { label: 'Cash', get: (x) => x.balance.cash }, { label: 'Inventory', get: (x) => x.balance.inventory },
    { label: 'Facilities (net)', get: (x) => x.balance.netPpe }, { label: 'Land', get: (x) => x.balance.land, hideZero: true }, { label: 'Surveys and finds', get: (x) => x.balance.surveys, hideZero: true },
    { label: 'Research bought', get: (x) => x.balance.research, hideZero: true }, { label: 'Paid above asset value', get: (x) => x.balance.goodwill, hideZero: true }, { label: 'Bonds of other companies', get: (x) => x.balance.bondsHeld, hideZero: true }, { label: 'Total assets', get: (x) => x.balance.totalAssets, bold: true },
    { label: 'Credit line', get: (x) => x.balance.revolver, costUp: true }, { label: 'Overdraft', get: (x) => x.balance.overdraft, costUp: true, hideZero: true },
    { label: 'Government tax loan', get: (x) => x.balance.taxLoan, costUp: true, hideZero: true }, { label: 'Takeover loan', get: (x) => x.balance.acquisitionLoan, costUp: true, hideZero: true },
    { label: 'Government absence loan', get: (x) => x.balance.absenceLoan, costUp: true, hideZero: true },
    { label: 'Bonds and interest owed', get: (x) => x.balance.bonds + x.balance.bondInterest, costUp: true, hideZero: true },
    { label: 'Taxes payable', get: (x) => x.balance.taxesPayable, costUp: true }, { label: 'Taxes due (prior year)', get: (x) => x.balance.taxesDuePriorYear, costUp: true },
    { label: 'Total liabilities', get: (x) => x.balance.totalLiabilities, bold: true, costUp: true },
    { label: 'Paid-in capital', get: (x) => x.balance.paidIn }, { label: 'Retained earnings', get: (x) => x.balance.retained }, { label: 'Total equity', get: (x) => x.balance.equity, bold: true },
  ],
  CF: [
    { label: 'Cash from operations', get: (x) => x.cashFlow.operating }, { label: 'Cash from investing', get: (x) => x.cashFlow.investing },
    { label: 'Cash from financing', get: (x) => x.cashFlow.financing }, { label: 'Net change in cash', get: (x) => x.cashFlow.net, bold: true },
  ],
};

// --- periods --------------------------------------------------------------------------------
function periodLabel(end: number, report: Report): string {
  const d = monthOf(end);
  return report === 'month' ? `${MONTHS[d.month - 1]} Y${d.year}` : report === 'quarter' ? `Q${Math.ceil(d.month / 3)} Y${d.year}` : `Y${d.year}`;
}
const TWELVE = 'Last 12M';
interface Period { cur: Statement; cmp: Statement | null; label: string; cmpLabel: string; closed: boolean; /** Against the last 12 months a change says nothing. */ longer: boolean }
/** The last closed period and the one it is compared with, or the books to date while none has closed. */
export function periodOf(v: PlayerView, report: Report, versus: Versus): Period {
  const { toDate, [report]: p, year } = v.me.money.statements;
  if (!p.current) return { cur: toDate, cmp: null, label: 'to date', cmpLabel: '', closed: false, longer: false };
  const cmp = versus === 'prior' ? p.prior : versus === 'yoy' ? p.yearAgo : year.current, longer = versus === 't12m';
  return { cur: p.current, cmp, label: periodLabel(p.current.toTick, report), cmpLabel: !cmp ? '' : longer ? TWELVE : periodLabel(cmp.toTick, report), closed: true, longer };
}
/** On a desktop every period the server sent stands beside the chosen one: the one before it, a year earlier and the last 12 months. A balance has no 12 months.
 * Once the earlier periods have come, the newest `most` of them stand in the place of the first two. One that VERSUS asks for stays, as the last. */
export function besides(v: PlayerView, report: Report, tab: 'IS' | 'BS' | 'CF', past: Statement[] = [], most = 0, cmp: Statement | null = null): { label: string; st: Statement }[] {
  const { [report]: p, year } = v.me.money.statements, more: { label: string; st: Statement }[] = [];
  const shown = past.slice(0, most), kept = cmp && past.some((st) => st.toTick === cmp.toTick && st.fromTick === cmp.fromTick) && !shown.some((st) => st.toTick === cmp.toTick);
  for (const st of !shown.length ? [p.prior, p.yearAgo] : kept ? [...shown.slice(0, most - 1), cmp] : shown) if (st && !more.some((x) => x.st.toTick === st.toTick)) more.push({ label: periodLabel(st.toTick, report), st });
  if (report !== 'year' && tab !== 'BS' && year.current) more.push({ label: TWELVE, st: year.current });
  return more;
}
const MARGINS: [string, (i: Statement['income']) => number][] = [['Gross margin', (i) => i.grossProfit], ['Operating margin', (i) => i.ebit], ['Net margin', (i) => i.netIncome]];
/** How wide a column of figures must be, in pixels: its longest text, and its heading. */
const need = (texts: string[], head = 0): number => Math.max(head, ...texts.map((t) => Math.ceil(t.length * 7.2) + 11));
const NAMES = 158, VS = 71, TOTAL = 62, PART = 78;
/** How many earlier periods stand beside the current one without cutting a figure, six at the most. `room` is the width of the table. Whole dollars take more room than thousands. */
export function pastFit(tab: 'IS' | 'BS' | 'CF', c: Period, past: Statement[], room: number): number {
  const texts = (st: Statement[]): string[] => st.flatMap((x) => LINES[tab].map(({ get }) => bare(get(x)))), one = need(texts([c.cur, ...past.slice(0, 6)]), 62);
  const others = one + (c.cmp && !c.longer ? VS : 0) + (tab === 'IS' ? PART : 0) + (tab === 'BS' ? 0 : TOTAL + (one > 62 ? 24 : 0));
  return Math.max(2, Math.min(6, Math.floor((room - NAMES - others) / one)));
}
/** The statement over several periods, for a desktop. The change is the one that VERSUS asks for. */
function WideStatement({ tab, c, more, help, setHelp }: { tab: 'IS' | 'BS' | 'CF'; c: Period; more: { label: string; st: Statement }[]; help: string | null; setHelp: (line: string) => void }) {
  const delta = c.cmp !== null && !c.longer, sales = c.cur.income.revenue, part = tab === 'IS' && sales > 0, n = 1 + more.length + (delta ? 1 : 0) + (part ? 1 : 0), tight = n > 5;
  // With many columns each gets the room its heading and figures need, and a part of what is left.
  const one = tight ? need([c.cur, ...more.filter((m) => m.label !== TWELVE).map((m) => m.st)].flatMap((st) => LINES[tab].map(({ get }) => bare(get(st)))), 62) : 1, year = tight ? TOTAL + (one > 62 ? 24 : 0) : 1, vs = tight ? VS : 1, share = tight ? PART : 1, name = tight ? NAMES : n * 28 / 72;
  const all = name + one + (delta ? vs : 0) + more.reduce((a, m) => a + (m.label === TWELVE ? year : one), 0) + (part ? share : 0), w = (x: number): number => (x / all) * 100;
  const cols: [string, number][] = [['Line', w(name)], [c.closed ? 'Current' : 'To date', w(one)], ...(delta ? [[`vs ${c.cmpLabel}`, w(vs)] as [string, number]] : []), ...more.map((m): [string, number] => [m.label, w(m.label === TWELVE ? year : one)])];
  const margin = (i: Statement['income'], of: (i: Statement['income']) => number): number | null => (i.revenue ? of(i) / i.revenue : null);
  return (
    <div className="stmt wide-stmt"><Table cols={part ? [...cols, ['% of sales', w(share)]] : cols}>{LINES[tab].map(({ label, get, bold, sub, costUp, hideZero }) => {
      const a = get(c.cur), b = c.cmp ? get(c.cmp) : 0, d = delta ? change(a, b) : null, rest = more.map((m) => get(m.st));
      if (hideZero && a === 0 && rest.every((x) => x === 0)) return null;
      return <Row key={label} bold={bold} sel={help === label} tap={GLOSSARY[label] ? () => setHelp(label) : undefined} head={sub ? { text: <span className="in">{label}</span> } : label}
        cells={[bare(a), ...(delta ? [{ text: d === null ? '' : pct(d, 1, true), tone: d === null || Math.abs(d) < 0.0005 ? '' : (costUp ? Math.abs(a) > Math.abs(b) : a < b) ? 'bad' : 'good' }] : []), ...rest.map((x) => ({ text: bare(x), tone: 'sub' })), ...(part ? [{ text: pct(a / sales), tone: 'sub' }] : [])]} />;
    })}</Table>
    {part && <><Sec title="Margins" right="share of sales" /><Table cols={[...cols, ['', w(share)]]}>{MARGINS.map(([label, of]) => {
      const a = margin(c.cur.income, of), b = c.cmp && margin(c.cmp.income, of), d = a !== null && b !== null ? a - b : null;
      return <Row key={label} head={label} cells={[pct(a), ...(delta ? [{ text: d === null ? '' : pct(d, 1, true).replace('%', ' pt'), tone: d === null || Math.abs(d) < 0.0005 ? '' : d < 0 ? 'bad' : 'good' }] : []), ...more.map((m) => ({ text: pct(margin(m.st.income, of)), tone: 'sub' })), '']} />;
    })}</Table></>}</div>
  );
}
function cfoRead({ cur, cmp, longer }: Period): string {
  const i = cur.income, p = cmp?.income;
  if (i.revenue === 0) return 'No sales in this period yet, so there is nothing to read.';
  const margin = `Net margin is ${pct(i.netIncome / i.revenue)}.`;
  if (!p || longer || p.revenue === 0) return `${i.netIncome >= 0 ? 'We made' : 'We lost'} $${bare(Math.abs(i.netIncome))} on $${bare(i.revenue)} of sales. ${margin}`;
  const moved = (x: number | null): string => (x === null ? 'changed' : `${x >= 0 ? 'grew' : 'fell'} ${pct(Math.abs(x), 0)}`);
  return `Sales ${moved(change(i.revenue, p.revenue))} and costs ${moved(change(i.revenue - i.netIncome, p.revenue - p.netIncome))}, ${i.netIncome > p.netIncome ? 'so profit rose' : i.netIncome < p.netIncome ? 'so profit slipped' : 'so profit held'}. ${margin}`;
}

// --- what a line is made of -----------------------------------------------------------------
/** Where a part of a line leads: a building of ours, a product under MKTS, a sub-tab of OPS or FIN, or our own money. */
export type Jump = { site: number } | { product: string } | { ops: OpsTab } | { fin: Tab } | { me: true };
interface Driver { name: string; sub: string; amount: number; /** The place that says more. */ go?: Jump }
const FUNDING: Jump = { fin: 'FUNDING' }, TAX: Jump = { fin: 'TAX' }, OWNER: Jump = { me: true };
interface Parts { drivers: Driver[]; basis: string; /** By building or by product. */ switchable?: boolean }
type Site = PlayerView['me']['facilities'][number];
type Result = { [K in keyof Site['results']['month']]: number };
/** The buildings, products or balances that make up most of a statement line, largest first. */
export function partsOf(v: PlayerView, line: string, report: Report, by: 'building' | 'product', c: Period): Parts {
  const { facilities, products, money } = v.me, now = money.statements.toDate.balance, product = (id: string): string => productName(id);
  const most = (rows: Driver[]): Driver[] => rows.filter((d) => Math.abs(d.amount) >= 50).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 3);
  const bySite = (get: (r: Result, f: Site) => number, basis: string): Parts => {
    const sites = facilities.map((f) => ({ f, amount: get(f.results[report] as Result, f) }));
    if (by === 'building') return { basis, switchable: true, drivers: most(sites.map(({ f, amount }) => ({ name: `${buildingName(f.recipe)} L${f.level}`, sub: v.cities.find((x) => x.id === f.city)?.name ?? '', amount, go: { site: f.id } }))) };
    const kinds = [...new Set(facilities.map((f) => f.recipe))].map((id) => { const of = sites.filter((x) => x.f.recipe === id); return { name: userName(id), sub: `${of.length} building${of.length > 1 ? 's' : ''}`, amount: of.reduce((a, x) => a + x.amount, 0), go: isLab(id) ? { site: of[0].f.id } : { product: id } }; });
    return { basis, switchable: true, drivers: most(kinds) };
  };
  const list = (rows: [string, string, number | null, Jump?][], basis: string): Parts => ({ basis, drivers: most(rows.map(([name, sub, amount, go]) => ({ name, sub, amount: amount ?? 0, go }))) });
  const at = c.label;
  switch (line) {
    case 'Revenue': return bySite((r) => r.output, `output at market price, and royalties from licenses · ${at}`);
    case 'Cost of goods sold': return bySite((r) => -r.materials, `inputs used, at market price, and royalties we paid · ${at}`);
    case 'Gross profit': return bySite((r) => r.output - r.materials, `output less inputs · ${at}`);
    case 'Wages': return bySite((r) => -r.wages, at);
    case 'Maintenance': return bySite((r) => -r.maintenance, at);
    case 'Depreciation': return bySite((r) => -r.depreciation, at);
    case 'Land rent': return bySite((r) => -r.rent, at);
    case 'Property tax': return bySite((r) => -r.propertyTax, at);
    case 'Operating profit (EBIT)': case 'Net income': return bySite((r) => r.contribution, `building contribution, before company costs · ${at}`);
    case 'Cash from operations': return bySite((r) => r.output - r.materials - r.wages - r.maintenance - r.propertyTax - r.rent, `output less cash costs, at market price · ${at}`);
    case 'Land': return bySite((_, f) => f.land?.cost ?? 0, 'what the land under each building cost');
    case 'Facilities (net)': case 'Total assets': return bySite((_, f) => f.book - f.accumDep, 'book value now');
    case 'Cash from financing': {
      const before = money.statements[report].prior, a = before?.toTick === c.cur.fromTick ? before.balance : null, b = c.cur.balance;
      if (!a) break;
      const debt = (who: string, d: number, go: Jump): [string, string, number, Jump] => [who, d >= 0 ? 'borrowed from them' : 'repaid to them', d, go];
      return list([debt('The bank · credit line', b.revolver - a.revolver, FUNDING), debt('The bank · overdraft', b.overdraft - a.overdraft, FUNDING), debt('Government · tax loan', b.taxLoan - a.taxLoan, TAX), debt('The bank · takeover loan', b.acquisitionLoan - a.acquisitionLoan, FUNDING), debt('Government · absence loan', b.absenceLoan - a.absenceLoan, FUNDING),
        ['You, the owner · money paid in', 'from your personal cash', b.paidIn - a.paidIn, OWNER], ['The owners · dividends', 'paid out', b.retained - a.retained - c.cur.income.netIncome, OWNER]], at);
    }
    case 'Net change in cash': return list([['Operations', 'selling less running costs', c.cur.cashFlow.operating], ['Investing', 'buildings and machines', c.cur.cashFlow.investing], ['Financing', 'debt and owner money', c.cur.cashFlow.financing]], at);
    case 'Inventory': return list(Object.entries(products).flatMap(([id, p]) => [p!.stock, p!.inWork].flatMap((h): [string, string, number, Jump][] => (h ? [[product(id), `${goods(h.qty)} on hand`, h.cost, { ops: 'STOCK' }]] : []))), 'stock at cost now');
    case 'Research bought': return list(Object.entries(v.me.researchSale.own).map(([id, x]) => [product(id), bookNote(x, usd), x.book, { ops: 'SITES' }]), 'what the books carry now');
    case 'SG&A and admin': return list(Object.entries(products).map(([id, p]): [string, string, number, Jump] => [`${product(id)} marketing`, 'weekly budget', -(p!.settings.adBudget ?? 0) * (c.cur.toTick - c.cur.fromTick), { ops: 'PRICES' }]), `marketing budgets · ${at}`);
    case 'Interest': case 'Credit line': case 'Overdraft': case 'Total liabilities':
      return list([['Credit line', 'drawn', -now.revolver, FUNDING], ['Overdraft', 'penalty rate', -now.overdraft, FUNDING], ['Government tax loan', 'unpaid tax', -now.taxLoan, TAX], ['Takeover loan', 'repaid weekly', -now.acquisitionLoan, FUNDING], ['Government absence loan', 'lent while you were away', -now.absenceLoan, FUNDING],
        ...(line === 'Total liabilities' ? [['Taxes owed', 'accrued and due', -(now.taxesPayable + now.taxesDuePriorYear), TAX] as [string, string, number, Jump]] : [])], 'balances now');
    case 'Income tax': case 'Taxes payable': case 'Taxes due (prior year)': case 'Government tax loan':
      return list([['Tax accrued this year', 'not yet due', -now.taxesPayable, TAX], ['Tax due from last year', 'pay within the grace weeks', -now.taxesDuePriorYear, TAX], ['Government tax loan', 'unpaid tax', -now.taxLoan, TAX]], 'balances now');
  }
  return { drivers: [], basis: '' };
}
/** A line over the periods up to the current one, the oldest first. What is below zero hangs from the base line. */
export function LineBars({ line, periods, report }: { line: string; periods: Statement[]; report: Report }) {
  const get = Object.values(LINES).flat().find((l) => l.label === line)?.get, list = get ? periods.slice(0, 12).reverse().map((st) => ({ name: periodLabel(st.toTick, report), x: get(st) })) : [];
  const up = Math.max(0, ...list.map((b) => b.x)), down = Math.max(0, ...list.map((b) => -b.x)), all = up + down;
  if (list.length < 2 || !all) return null;
  return (
    <div className="line-bars"><div className="lbl">{list.length} {report}s · {list[0].name} to {list.at(-1)!.name}</div>
      <div className="bars" role="img" aria-label={list.map((b) => `${b.name} ${bare(b.x)}`).join(', ')}>{list.map((b, n) => <div key={b.name} className={n === list.length - 1 ? 'now' : ''} title={`${b.name}: ${bare(b.x)}`}>
        <i style={{ top: `${((up - Math.max(0, b.x)) / all) * 100}%`, height: `${(Math.abs(b.x) / all) * 100}%` }} />
      </div>)}<u style={{ top: `${(up / all) * 100}%` }} /></div>
      <div className="names" aria-hidden="true">{list.map((b) => <span key={b.name}>{report === 'month' ? b.name[0] : b.name.split(' ')[0]}</span>)}</div>
    </div>
  );
}
export function LinePanel({ line, parts, by, setBy, go, onClose, bars }: { line: string; /** The line over time, on a wide page. */ bars?: ReactNode; parts: Parts; by: 'building' | 'product'; setBy: (x: 'building' | 'product') => void; go: (to: Jump) => void; onClose: () => void }) {
  const { drivers, basis, switchable } = parts;
  const row = (d: Driver) => <><span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name} <span className="muted">· {d.sub}</span></span><span className={'mono ' + (d.amount < 0 ? 'bad' : '')}>{bare(d.amount)}</span></>;
  return (
    <Panel title={`What makes up ${line}`} onClose={onClose}>
      <div style={{ display: 'flex', gap: 8 }}><Badge role="CFO" /><span className="sub" style={{ fontSize: 12.5 }}>{GLOSSARY[line]}</span></div>
      {bars}
      {(drivers.length > 0 || switchable) && <div style={{ marginTop: 8 }}>
        <div className="lbl" style={{ marginBottom: 4 }}>Largest part{drivers.length > 1 ? 's' : ''} · {basis}</div>
        {switchable && <Choice label="Largest parts by" value={by} set={setBy} options={[['building', 'BUILDING'], ['product', 'PRODUCT']]} />}
        {drivers.map((d, n) => (d.go ? <button key={n} className="drv" style={{ minHeight: 44 }} onClick={() => go(d.go!)}>{row(d)}<span className="amber">›</span></button> : <div key={n} className="drv" style={{ cursor: 'default' }}>{row(d)}</div>))}
        {!drivers.length && <p className="muted" style={{ margin: '8px 0 0', fontSize: 12 }}>Nothing in it for this period.</p>}
      </div>}
    </Panel>
  );
}

// --- the screen -----------------------------------------------------------------------------
/** Land with nothing on it: what it costs to hold and how long it can stay empty. */
function EmptyLand({ v }: { v: PlayerView }) {
  const plots = v.me.land.holdings.filter((h) => h.use.kind === 'empty');
  if (!plots.length) return null;
  return (
    <>
      <Sec title="Empty land" right={`${plots.length} plot${plots.length > 1 ? 's' : ''}`} />
      {plots.map((p, n) => (
        <div className="pad" key={n} style={{ borderBottom: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{p.districtName}, {p.cityName}</b><span className="mono" style={{ fontSize: 12 }}>{one(p.units).replace('.0', '')} units {p.bought > 0 ? 'bought' : 'rented'}</span></div>
          {p.find && <div className="good" style={{ fontSize: 12.5 }}>{p.find.name}, grade {pct(p.find.grade, 0)}</div>}
          <div className="mono muted" style={{ fontSize: 11, marginTop: 3 }}>{p.bought > 0 ? `worth $${bare(p.worth)} · tax $${bare(p.tax)}/wk` : `rent $${bare(p.rent)}/wk`}{typeof p.weeksLeft === 'number' && <> · <span className={p.weeksLeft <= 3 * MONTH ? 'bad' : ''}>back to the city in {p.weeksLeft} wk</span></>}</div>
        </div>
      ))}
      {emptyRule() && <p className="sub pad" style={{ margin: 0 }}>{emptyRule()}</p>}
    </>
  );
}
function Statements({ v, tab, prefs, setPrefs, help, setHelp, c, past }: { v: PlayerView; /** The periods before the current one, newest first, once they have come. */ past: Statement[]; tab: 'IS' | 'BS' | 'CF'; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; help: string | null; setHelp: (line: string) => void; c: Period }) {
  const i = c.cur.income, p = c.cmp?.income, om = i.revenue ? i.ebit / i.revenue : null, before = p?.revenue ? p.ebit / p.revenue : null, names = { IS: 'Income statement', BS: 'Balance sheet', CF: 'Cash flow' };
  const wide = useDesktop(), room = useRoom(), cols: [string, number][] = c.cmp ? [['Line', 35], ['Current', 23], [c.cmpLabel, 23], ['Δ', 19]] : [['Line', 60], [c.closed ? 'Current' : 'To date', 40]];
  return (
    <>
      <div className="fin-pick" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--line)' }}>
        <div><div className="lbl" style={{ marginBottom: 4 }}>Report</div><Choice label="Report" value={prefs.report ?? 'month'} set={(report) => setPrefs({ report })} options={[['month', 'MONTH'], ['quarter', 'QTR'], ['year', 'YEAR']]} /></div>
        <div><div className="lbl" style={{ marginBottom: 4 }}>Versus</div><Choice label="Versus" value={prefs.versus ?? 'prior'} set={(versus) => setPrefs({ versus })} options={[['prior', 'PRIOR'], ['t12m', 'T12M'], ['yoy', 'YR / YR']]} /></div>
      </div>
      <div className="kpis">
        <Kpi label="ROIC" value={pct(v.me.money.returnOnCapital)} sub={`debt ${pct(v.me.funding.rate)}`} tone="good" />
        <Kpi label="Op mgn" value={pct(om)} sub={om !== null && before !== null ? pct(om - before, 1).replace('%', ' pt') : undefined} tone={om !== null && before !== null && om < before ? 'bad' : ''} />
        <Kpi label="Int cover" value={i.interest > 0 ? one(i.ebit / i.interest).replace('-', '−') + 'x' : 'n/a'} sub={i.interest > 0 ? undefined : 'no interest'} />
        <Kpi label="Eff tax" value={i.pretax > 0 ? pct(i.incomeTax / i.pretax) : 'n/a'} sub="accrued" />
      </div>
      <Sec title={`${names[tab]} · ${c.closed ? 'current' : 'to date'}`} right={tab === 'IS' && <button className={'toggle' + (prefs.notes ? ' on' : '')} aria-pressed={prefs.notes} onClick={() => setPrefs({ notes: !prefs.notes })}>EXEC NOTES <u /></button>} />
      {wide ? <WideStatement tab={tab} c={c} more={besides(v, prefs.report ?? 'month', tab, past, pastFit(tab, c, past, room), c.longer ? null : c.cmp)} help={help} setHelp={setHelp} /> : <div className="stmt"><Table cols={cols}>{LINES[tab].map(({ label, get, bold, sub, costUp, hideZero }) => {
        const a = get(c.cur), b = c.cmp ? get(c.cmp) : 0, d = c.cmp && !c.longer ? change(a, b) : null;
        if (hideZero && a === 0 && b === 0) return null;
        const delta: Cell = { text: d === null ? '' : pct(d, 1, true), tone: d === null || Math.abs(d) < 0.0005 ? '' : (costUp ? Math.abs(a) > Math.abs(b) : a < b) ? 'bad' : 'good' };
        return <Row key={label} bold={bold} sel={help === label} tap={GLOSSARY[label] ? () => setHelp(label) : undefined} head={sub ? { text: <span className="in">{label}</span> } : label} cells={c.cmp ? [bare(a), bare(b), delta] : [bare(a)]} />;
      })}</Table></div>}
      {!c.cmp && <div className="pad muted" style={{ fontSize: 11.5 }}>No comparison period yet for this choice.</div>}
      {tab === 'BS' && <EmptyLand v={v} />}
      {tab === 'IS' && prefs.notes && <ExecRead role="CFO" text={cfoRead(c)} />}
    </>
  );
}
function Tax({ v, notes, pay }: { v: PlayerView; notes: boolean; pay: () => void }) {
  const { tax, cash } = v.me.money, due = tax.due ?? 0, R = rules();
  return (
    <>
      <Sec title="Tax float" right={due > 0 ? `${tax.graceWeeksLeft} wk to pay` : 'accruing'} />
      <div className="kpis">
        <Kpi label="This year" value={bare(tax.accrued)} sub="accrued" /><Kpi label="Due" value={bare(tax.due)} tone={due > 0 ? 'bad' : ''} sub={due > 0 ? `in ${tax.graceWeeksLeft}w` : 'none'} />
        <Kpi label="Tax loan" value={bare(tax.loan)} sub={tax.loanWeeksLeft ? `${count(tax.loanWeeksLeft)}w left` : undefined} /><Kpi label="Cash" value={bare(cash)} />
      </div>
      <div className="acts"><button className="btn pri" disabled={due <= 0} onClick={pay}>{due > 0 ? `PAY TAXES · ${usd(due)}` : 'PAY TAXES'}</button></div>
      {notes && <div className="pad sub">Tax builds up each week without leaving cash. It locks at year end. {R ? `You then have ${many(R.tax.graceWeeks, 'week')} to pay before it becomes a loan at ${pct(R.credit.baseRate + R.tax.loanSpread)} with a ${clean(pct(R.tax.loanFee))} fee.` : 'What is not paid within the weeks of grace that follow becomes a loan, with a fee.'}</div>}
    </>
  );
}
/** `first` is the line that is explained from the start. */
export function Fin({ v, prefs, setPrefs, client, first = null, start = null, started, row, jump }: { v: PlayerView; /** Asked for the earlier periods, on a wide page. */ client?: Client; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; first?: string | null; /** A window of FUNDING that another screen asked for, and what to call once it is open. */ start?: FundingWindow | null; started?: () => void; /** The row of FUNDING that is open first. */ row?: string; /** Goes to a place on another tab. */ jump?: (to: Exclude<Jump, { fin: Tab }>) => void }) {
  const tab = prefs.fin === 'BS' || prefs.fin === 'CF' || prefs.fin === 'FUNDING' || prefs.fin === 'TAX' ? prefs.fin : 'IS', report = prefs.report ?? 'month', by = prefs.partsBy ?? 'building';
  const [help, setHelp] = useState(first), [paying, setPaying] = useState(false), c = periodOf(v, report, prefs.versus ?? 'prior');
  const past = usePast(client, v, report, useDesktop() && tab !== 'FUNDING' && tab !== 'TAX');
  const open = (fin: Tab) => { setHelp(null); setPrefs({ fin }); }, go = (to: Jump) => { if ('fin' in to) open(to.fin); else jump?.(to); };
  return (
    <>
      {tab === 'FUNDING' ? <Funding v={v} notes={prefs.notes} start={start} started={started} chosen={row} /> : <Screen key={tab} chosen={help} dock={help && tab !== 'TAX' && <LinePanel line={help} bars={past.length > 0 && <LineBars line={help} periods={[c.cur, ...past]} report={report} />} parts={partsOf(v, help, report, by, c)} by={by} setBy={(partsBy) => setPrefs({ partsBy })} go={go} onClose={() => setHelp(null)} />}>
        {tab === 'TAX' ? <Tax v={v} notes={prefs.notes} pay={() => setPaying(true)} /> : <Statements v={v} past={past} tab={tab} prefs={prefs} setPrefs={setPrefs} help={help} setHelp={setHelp} c={c} />}
      </Screen>}
      <SubNav<Tab> label="Finance" tabs={TABS} value={tab} set={open} />
      {paying && <TaxWindow v={v} onClose={() => setPaying(false)} />}
    </>
  );
}
