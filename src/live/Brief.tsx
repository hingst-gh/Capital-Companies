/** The executive brief, from the player's view alone. Laid out as in the sandbox (`src/app/App.tsx`, Brief). */
import { MONTHS, bare, one, pct, short, usd } from './format.ts';
import { BriefTables } from './BriefTables.tsx';
import { useDesktop } from './desktop.ts';
import { aboutAutoCredit } from './notice.ts';
import type { Notice } from './notice.ts';
import { Badge, Chev, ExecRead, Kpi, Sec, StatementTable, change } from './ui.tsx';
import type { Compared, Line, Prefs } from './ui.tsx';
import type { PlayerView, Statement } from './types.ts';

const LINES: Line[] = [
  { label: 'Revenue', get: (x) => x.income.revenue },
  { label: 'COGS', get: (x) => -x.income.cogs, costUp: true },
  { label: 'Gross profit', get: (x) => x.income.grossProfit, bold: true },
  { label: 'Operating costs', get: ({ income: i }) => -(i.wages + i.maintenance + i.sga + i.freight + i.rent + i.execPay + i.hiring + i.severance + i.depreciation + i.propertyTax), costUp: true },
  { label: 'Operating profit', get: (x) => x.income.ebit, bold: true },
  { label: 'Interest and other', get: (x) => -(x.income.interest + x.income.disposal), costUp: true, hideZero: true },
  { label: 'Income tax', get: (x) => -x.income.incomeTax, costUp: true },
  { label: 'Profit after taxes', get: (x) => x.income.netIncome, bold: true },
];

/** The last closed month and the one before it. The view's date is that of the coming week, so the last month to close is the one before. */
export function lastMonth(v: PlayerView): Compared {
  const { month, toDate } = v.me.money.statements, label = (back: number): string => { const m = v.date.year * 12 + v.date.month - 1 - back; return `${MONTHS[m % 12]} Y${Math.floor(m / 12)}`; };
  if (!month.current) return { cur: toDate, cmp: null, curLabel: 'to date', cmpLabel: '', closed: false };
  return { cur: month.current, cmp: month.prior, curLabel: label(1), cmpLabel: month.prior ? label(2) : '', closed: true };
}
function cfoRead({ cur, cmp }: Compared): string {
  const i = cur.income, p = cmp?.income;
  if (i.revenue === 0) return 'No sales in this period yet, so there is nothing to read.';
  const margin = `Net margin is ${pct(i.netIncome / i.revenue)}.`;
  if (!p || p.revenue === 0) return `${i.netIncome >= 0 ? 'We made' : 'We lost'} $${bare(Math.abs(i.netIncome))} on $${bare(i.revenue)} of sales. ${margin}`;
  const sales = i.revenue / p.revenue - 1, cost = change(i.revenue - i.netIncome, p.revenue - p.netIncome) ?? 0, moved = (x: number): string => `${x >= 0 ? 'grew' : 'fell'} ${pct(Math.abs(x), 0)}`;
  return `Sales ${moved(sales)} and costs ${moved(cost)}, ${i.netIncome > p.netIncome ? 'so profit rose' : i.netIncome < p.netIncome ? 'so profit slipped' : 'so profit held'}. ${margin}`;
}
function focusOf(v: PlayerView, i: Statement['income']): string {
  const { notices, facilities, money: { tax } } = v.me, n = notices.length;
  if (!facilities.length) return 'No operations yet, so there is nothing to sell.';
  const how = i.revenue === 0 ? 'Not selling yet' : i.netIncome >= 0 ? 'Profitable' : 'Losing money', due = tax.due ?? 0;
  return `${how}${n ? `, with ${n} item${n > 1 ? 's' : ''} needing you` : ', and nothing needs you'}.${n ? ` First: ${notices[0].text.toLowerCase()}.` : ''}${due > 0 ? ` Pay $${bare(due)} tax within ${tax.graceWeeksLeft} weeks.` : ''}`;
}

/** `open` goes to the place a line is about. `openSite` opens the page of a building. It is used on a desktop, where the Brief lists them. */
export function Brief({ v, prefs, setPrefs, open, openSite }: { v: PlayerView; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; open?: (e: Notice) => void; openSite?: (id: number) => void }) {
  const wide = useDesktop();
  const { company: { load }, notices, facilities, money: { cash, cashLastWeek: wk, returnOnCapital, tax, creditLimit, statements }, funding } = v.me;
  const c = lastMonth(v), i = c.cur.income, p = c.cmp?.income, b = statements.toDate.balance, due = tax.due ?? 0;
  const margin = (x: Statement['income'] | undefined): number | null => (x?.revenue ? x.grossProfit / x.revenue : null), gm = margin(i), before = margin(p);
  return (
    <div className="body brief">
      <div className="focus"><span className="lbl amber" style={{ fontWeight: 600 }}>Focus this week</span><h1>{focusOf(v, i)}</h1></div>
      <div className="kpis">
        <Kpi label="Cash" value={bare(cash)} sub={wk === null ? undefined : `${bare(wk, true)} wk`} tone={wk !== null && wk < 0 ? 'bad' : 'good'} />
        <Kpi label={c.closed ? `Rev ${c.curLabel.slice(0, 3)}` : 'Rev'} value={bare(i.revenue)} sub={p?.revenue ? pct(i.revenue / p.revenue - 1, 1, true) : undefined} tone={p && i.revenue < p.revenue ? 'bad' : 'good'} />
        <Kpi label="Net inc" value={bare(i.netIncome)} sub={i.revenue ? `${pct(i.netIncome / i.revenue)} mgn` : undefined} />
        <Kpi label="Gross mgn" value={pct(gm)} sub={gm !== null && before !== null ? pct(gm - before, 1, true).replace('%', ' pt') : undefined} tone={gm !== null && before !== null && gm < before ? 'bad' : ''} />
        <Kpi label="ROIC" value={pct(returnOnCapital)} sub={`debt ${pct(funding.rate)}`} />
        <Kpi label="Tax owed" value={bare((tax.accrued ?? 0) + due)} sub={due > 0 ? `${short(due)} in ${tax.graceWeeksLeft}w` : 'accruing'} tone={due > 0 ? 'bad' : ''} />
        <Kpi label="Debt" value={bare(b.revolver + b.overdraft + b.taxLoan + b.acquisitionLoan + b.absenceLoan)} sub={`of ${short(creditLimit)} base`} />
        <Kpi label="CU load" value={`${load.total.toFixed(0)}/${one(load.cap)}`} sub={`drag ${pct(load.adminRate)}`} tone={load.ratio > 1 ? 'amber' : ''} />
      </div>
      <Sec title={`Exceptions · ${notices.length} · by severity`} right={<button className={'toggle' + (prefs.notes ? ' on' : '')} aria-pressed={prefs.notes} onClick={() => setPrefs({ notes: !prefs.notes })}>EXEC NOTES <u /></button>} />
      <div className="rows">
        {notices.length === 0 && <div className="pad sub">{facilities.length ? 'Nothing needs you. Operations are inside their tolerances.' : 'Nothing needs you yet.'}</div>}
        {notices.map((e, n) => (
          <button key={n} className="xrow whole" onClick={() => open?.(e)}>
            <Badge role={e.role} />
            <span style={{ minWidth: 0 }}><span className="t">{e.text}</span>{prefs.notes && <span className="n">{e.note}</span>}{aboutAutoCredit(e) && <span className="n amber" style={{ textDecoration: 'underline dotted' }}>Set the credit automations may use</span>}{e.listing !== undefined && <span className="n amber" style={{ textDecoration: 'underline dotted' }}>Sell them now for {usd(e.amount ?? null)}</span>}</span>
            <span className={'mono ' + (e.level === 'bad' ? 'bad' : e.level === 'warn' ? 'amber' : '')} style={{ fontSize: 12, fontWeight: 600, textAlign: 'right' }}>{e.amount !== undefined ? bare(e.amount) + (e.perWeek ? '/w' : '') : e.level === 'info' ? 'watch' : ''}</span>
            <Chev />
          </button>
        ))}
      </div>
      {/* The wrappers are for the desktop layout (`desktop.css`). On a phone they have no box. */}
      <div className="contents brief-two"><div className="contents">
      <Sec title="P&L · current month" right={c.closed ? `${c.curLabel}, closed` : 'first month in progress'} />
      <StatementTable lines={LINES} c={c} />
      {prefs.notes && <ExecRead role="CFO" text={cfoRead(c)} />}</div>
      {wide && openSite && facilities.length > 0 && <BriefTables v={v} openSite={openSite} />}</div>
    </div>
  );
}
