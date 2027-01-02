/**
 * Sandbox UI in the approved "Terminal, revised" (B2) design. Screens here cover what the engine
 * supports today. The ME tab, FIN > FUNDING, OPS > LAND and the settings have their own files.
 */
import { useContext, useEffect, useMemo, useRef, useState, Fragment } from 'react';
import type { ReactNode } from 'react';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K, touchTuning } from '../data/constants.ts';
import { FEATURES, FEATURE_IDS, FEATURE_RULES, costShareOf } from '../data/features.ts';
import { HOUSEHOLD_CLASSES, isConsumerProduct } from '../data/households.ts';
import { tunedRecipes } from '../data/balance.ts';
import { isStore, merchOf, priceCurveOf, priceRoom } from '../data/retail.ts';
import * as E from '../engine/index.ts';
import type { Exception, Facility, GameState, Plot, Snapshot, Statements } from '../engine/index.ts';
import { GLOSSARY } from './glossary.ts';
import { SAVE_KEY } from './device.ts';
import { CompanyPage, WhoSold } from './Company.tsx';
import type { CompanyLink, OpenCompany } from './Company.tsx';
import { Funding } from './Funding.tsx';
import { LandOps } from './LandOps.tsx';
import { MeScreens } from './MeScreens.tsx';
import { GearIcon, Settings } from './Settings.tsx';
import { CashShort } from '../stock/CashShort.tsx';
import { AskFirst, Badge, Chev, Choice, ExecRead, Ln, PayWindow, Spending, gradeTone, setExact, usePay, useSpend } from './kit.tsx';
import type { Bill } from './kit.tsx';
import { BoostLines, BuildTimer, SourceBar, SourceWindow, worksOf } from './Quickstart.tsx';
import { Freight } from './Freight.tsx';
import { Rivals } from './Rivals.tsx';
import { StockTargets, toTargets } from './Targets.tsx';
import { Team } from './Team.tsx';
import { CLIMATE_NAME, CityLand, DISTRICT_NAME, EmptyLand, FacilityLand, LandBlock, payNow, salePrice } from './Land.tsx';
import type { SitePick } from './Land.tsx';
import { LAND, homeDistrict } from '../data/land.ts';
import { ChangeProduct } from './ChangeProduct.tsx';
import { bookNote } from '../research/parts.tsx';
import { CompanyResearch, LabPart, LabPicker, MakerLicences, MakerResearch, workOf } from './Research.tsx';
import { ListedMachines, ListedWindow, SellMachines } from './Machines.tsx';
import type { ListedAsk } from './Machines.tsx';
import { ListSearch, NothingFound, RetoolBanner, RetoolOff, SpecializationNote, TypeRow, byType, highest, lowest, retoolText, searched, useTypes } from '../switching/parts.tsx';
import { added, premiumNotes } from '../research/parts.tsx';
import { floorWords } from '../stores/parts.tsx';
import { StorePart, StoresIn, onClearance } from './Stores.tsx';
import { HelpButton, HelpLayer } from '../help/HelpLayer.tsx';

// Keeps the game's working title on purpose, so stored games and settings survive the rename.
const UI_KEY = 'capital-companies-ui-v1';
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const DOMAINS: [string, string][] = [
  ['ENERGY_UTILITIES', 'ENERGY'], ['FOOD_BEV_HOSPITALITY', 'FOOD'], ['MANUFACTURING_LOGISTICS', 'MFG'], ['TECH_SOFTWARE', 'TECH'],
  ['REAL_ESTATE_CONSTRUCTION', 'REAL EST'], ['MEDIA_CREATIVE_RETAIL', 'RETAIL'], ['FINANCIAL_SERVICES', 'FIN'],
];

// --- formatting -------------------------------------------------------------------------
/** Compact money: 396.6k, 1.62M, -940. */
function k(c: number, sign = false): string {
  const d = Math.abs(c) / 100;
  const body = d >= 1e6 ? (d / 1e6).toFixed(2) + 'M' : d >= 1e3 ? (d / 1e3).toFixed(1) + 'k' : d.toFixed(0);
  return (c < 0 ? '−' : sign && c > 0 ? '+' : '') + body;
}
const usd = (c: number) => (c < 0 ? '−$' : '$') + Math.abs(Math.round(c / 100)).toLocaleString();
const px = (c: number) => (c >= 100000 ? Math.round(c / 100).toLocaleString() : (c / 100).toFixed(2));
const pct = (x: number, d = 0) => (Number.isFinite(x) ? (x * 100).toFixed(d).replace('-', '−') + '%' : 'n/a');
const qty = (milli: number) => (milli / 1000).toLocaleString(undefined, { maximumFractionDigits: milli < 100000 ? 1 : 0 });
const delta = (a: number, b: number) => (b === 0 ? NaN : a / b - 1);
function dpct(x: number): string {
  return Number.isFinite(x) ? (x > 0 ? '+' : '') + pct(x, 1) : '';
}

// --- persistence ------------------------------------------------------------------------
interface UiPrefs { notes: boolean; report: number; versus: 'prior' | 't12m' | 'yoy'; fin: string; ops: string; cmpReport: number; cmpSites: (number | null)[]; /** Statement lines break down by building or by product. */ partsBy?: 'building' | 'product'; /** ME sub-tab, exact numbers, and the game date of the last saved copy. */ me?: string; exact?: boolean; copySaved?: string; figures?: 'total' | 'share'; /** Building types open in the build list. */ buildOpen?: string[] }
const DEFAULT_UI: UiPrefs = { notes: true, report: 4, versus: 'prior', fin: 'IS', ops: 'SITES', cmpReport: 4, cmpSites: [] };
function loadJson<T>(key: string): T | null {
  try { const raw = localStorage.getItem(key); return raw ? (JSON.parse(raw) as T) : null; } catch { return null; }
}
function saveJson(key: string, v: unknown): void {
  try { localStorage.setItem(key, JSON.stringify(v)); } catch { /* storage may be unavailable */ }
}
function cityName(s: GameState, id: number | undefined): string {
  return s.cities?.[id ?? 0]?.name ?? '';
}
function fresh(): GameState {
  const s = E.newGame(Math.floor(Math.random() * 1e9) + 1, { autoCredit: K.autoCreditStart });
  E.refreshPrices(s);
  return E.upgradeSave(s);
}

// --- periods ----------------------------------------------------------------------------
function snapAt(s: GameState, tick: number): Snapshot {
  let best = s.history[0];
  for (const h of s.history) if (h.tick <= tick) best = h;
  return best;
}
function periodLabel(endTick: number, n: number): string {
  const d = E.dateOf(Math.max(1, endTick));
  return n === 4 ? `${MONTHS[d.month - 1]} Y${d.year}` : n === 12 ? `Q${d.season + 1} Y${d.year}` : `Y${d.year}`;
}
interface Compared { cur: Statements; cmp: Statements | null; curLabel: string; cmpLabel: string; closed: boolean }
/** The last closed period of `n` weeks and the period it is compared with. */
function compare(s: GameState, n: number, versus: UiPrefs['versus']): Compared {
  const end = Math.floor(s.tick / 4) * 4;
  if (end < n) {
    const live: Snapshot = { tick: s.tick, ledger: s.ledger, cf: s.cf };
    return { cur: E.statementsBetween(s.history[0], live), cmp: null, curLabel: 'to date', cmpLabel: '', closed: false };
  }
  const cur = E.statementsBetween(snapAt(s, end - n), snapAt(s, end));
  let cmp: Statements | null = null;
  let cmpLabel = '';
  if (versus === 'prior' && end - 2 * n >= 0) { cmp = E.statementsBetween(snapAt(s, end - 2 * n), snapAt(s, end - n)); cmpLabel = periodLabel(end - n, n); }
  if (versus === 't12m') { cmp = E.statementsBetween(snapAt(s, Math.max(0, end - 48)), snapAt(s, end)); cmpLabel = 'Last 12M'; }
  if (versus === 'yoy' && end - 48 - n >= 0) { cmp = E.statementsBetween(snapAt(s, end - 48 - n), snapAt(s, end - 48)); cmpLabel = periodLabel(end - 48, n); }
  return { cur, cmp, curLabel: periodLabel(end, n), cmpLabel, closed: true };
}
/** The last closed period of `n` weeks for building results, or everything so far before one has closed. */
function sitePeriod(s: GameState, n: number): { from: number; to: number; label: string } {
  const end = Math.floor(s.tick / 4) * 4;
  return end >= n ? { from: end - n, to: end, label: periodLabel(end, n) } : { from: 0, to: s.tick, label: 'to date' };
}
function investedCapital(s: GameState): number {
  return E.equity(s.ledger) - s.ledger.revolver - s.ledger.overdraft - s.ledger.taxLoan - s.ledger.acquisitionLoan - s.ledger.absenceLoan /* capital-markets: */;
}
function roic(s: GameState): number {
  const st = E.trailing(s, 48);
  const weeks = Math.max(4, st.toTick - st.fromTick);
  const cap = investedCapital(s);
  return cap > 0 ? ((st.income.ebit * (1 - K.corpTaxRate)) * 48) / weeks / cap : NaN;
}

type Tab = 'brief' | 'ops' | 'mkts' | 'fin' | 'me';
type Act = (r: string | null) => void;

/** `opened` is the player's game, already up to date, or null to start a new one. `notice` is shown once. */
export function App({ opened, notice }: { opened: GameState | null; notice?: string }) {
  const game = useRef<GameState>(null as unknown as GameState);
  if (!game.current) game.current = opened ?? fresh();
  const s = game.current;
  const [rev, setV] = useState(0);
  const [ui, setUiState] = useState<UiPrefs>(() => ({ ...DEFAULT_UI, ...(loadJson<UiPrefs>(UI_KEY) ?? {}) }));
  const [tab, setTab] = useState<Tab>('brief');
  const [site, setSite] = useState<number | null>(null);
  const [toast, setToast] = useState(notice ?? '');
  const [auto, setAuto] = useState(0);
  const [tuning, setTuning] = useState(false);
  const [settings, setSettings] = useState(false);
  /** The company looked up. Its page covers the screen the player came from, which stays as it was. */
  const [company, setCompany] = useState<CompanyLink | null>(null);
  /** A purchase that cash does not cover, and a window of FIN, FUNDING to open there. */
  const [bill, setBill] = useState<Bill | null>(null), [fundingAt, setFundingAt] = useState<'bond' | 'auto' | null>(null), [depositing, setDepositing] = useState(false);
  setExact(!!ui.exact);

  const setUi = (patch: Partial<UiPrefs>) => setUiState((u) => { const n = { ...u, ...patch }; saveJson(UI_KEY, n); return n; });
  const commit = () => { saveJson(SAVE_KEY, E.packState(game.current!)); setV((v) => v + 1); };
  const act: Act = (r) => { if (r) setToast(r); commit(); };
  const step = (n: number) => {
    try { E.advance(game.current, n); } catch (e) { setToast('Engine error: ' + (e as Error).message); setAuto(0); }
    commit();
  };
  /** Puts another game in place of this one. */
  const swap = (next: GameState) => { game.current = next; setAuto(0); setSite(null); setSettings(false); setCompany(null); setBill(null); setFundingAt(null); setTab('brief'); setUi({ copySaved: undefined, cmpSites: [] }); commit(); };
  const toFunding = (open: 'bond' | 'auto' | 'deposit') => { setBill(null); setCompany(null); if (open === 'deposit') { setUi({ me: 'WEALTH' }); setDepositing(true); setTab('me'); return; } setUi({ fin: 'FUNDING' }); setFundingAt(open); setTab('fin'); };
  useEffect(() => { window.claude?.hot?.snapshot(() => ({ game: game.current })); }, []);
  useEffect(() => { if (!auto) return; const t = setInterval(() => step(1), auto); return () => clearInterval(t); });
  useEffect(() => { if (!toast) return; const t = setTimeout(() => setToast(''), 3500); return () => clearTimeout(t); }, [toast]);

  const d = E.dateOf(s.tick + 1), rated = E.creditView(s).name;
  const opsCount = s.exceptions.filter((e) => e.role !== 'CFO').length;
  const finCount = s.exceptions.filter((e) => e.role === 'CFO').length;
  const [listed, setListed] = useState<ListedAsk | null>(null);
  const openException = (e: Exception) => {
    if (e.listing !== undefined) setListed({ id: e.listing, take: false });
    else if (e.facilityId !== undefined && s.facilities.some((f) => f.id === e.facilityId)) { setSite(e.facilityId); setTab('ops'); }
    else if (aboutAutoCredit(e)) toFunding('auto');
    else if (aboutStock(e)) { setSite(null); setUi({ ops: 'STOCK' }); setTab('ops'); }
    else if (e.role === 'CFO') { setUi({ fin: e.text.includes('tax') ? 'TAX' : 'FUNDING' }); setTab('fin'); }
    // Surveys, offers and empty land are looked after on the land screen.
    else { setSite(null); setUi({ ops: /^(Survey (found|of|finds)|Idle |The city took back)/.test(e.text) ? 'LAND' : 'PRICES' }); setTab('ops'); }
  };
  const nav: [Tab, string, number][] = [['brief', 'BRIEF', s.exceptions.length], ['ops', 'OPS', opsCount], ['mkts', 'MKTS', 0], ['fin', 'FIN', finCount], ['me', 'ME', 0]];
  return (
    <Spending.Provider value={{ toFunding, ask: setBill }}>
    <div className="app">
      <div className="hdr app-hdr"><span className="co">{E.companyNameOf(s)}</span><span className={'rated ' + (gradeTone(rated) || 'good')} title="Credit rating">{rated}</span><span className="when">{MONTHS[d.month - 1]} Y{d.year}<i>·</i>WK {d.week}<i>·</i>{d.seasonName.toUpperCase()}<i>·</i>{(K.baseRate * 100).toFixed(2)}%<HelpButton /><button className="icon-btn sub" aria-label="Settings" onClick={() => setSettings(true)}><GearIcon /></button></span></div>
      <HelpLayer app="sandbox" />
      <div className="clock">
        <span className="lbl amber" style={{ width: 34 }}>SBX</span>
        {([[1, '+1W'], [4, '+4W'], [12, '+12W'], [48, '+48W']] as [number, string][]).map(([n, l]) => <button key={n} className={'cbtn' + (n === 1 ? ' on' : '')} onClick={() => step(n)}>{l}</button>)}
        <button className={'cbtn' + (auto ? ' on' : '')} onClick={() => setAuto(auto === 0 ? 800 : auto === 800 ? 200 : 0)}>{auto === 0 ? 'AUTO' : auto === 800 ? '1×' : '4×'}</button>
        <button className="cbtn" onClick={() => setTuning(true)}>TUNE</button>
      </div>
      {company && <CompanyPage key={company.key} s={s} link={company} ui={ui} setUi={setUi} act={act} back={() => setCompany(null)} />}
      <div style={{ display: company ? 'none' : 'contents' }}>
      {tab === 'brief' && <Brief s={s} ui={ui} setUi={setUi} open={openException} go={setTab} />}
      {tab === 'ops' && (site !== null && s.facilities.some((f) => f.id === site)
        ? <FacilityScreen s={s} f={s.facilities.find((f) => f.id === site)!} act={act} back={() => setSite(null)} />
        : <Ops s={s} rev={rev} ui={ui} setUi={setUi} act={act} openSite={setSite} />)}
      {tab === 'mkts' && <Markets s={s} act={act} openCompany={setCompany} />}
      {tab === 'fin' && <Finance s={s} ui={ui} setUi={setUi} act={act} openSite={(id) => { setSite(id); setTab('ops'); }} openOps={(sub) => { setSite(null); setUi({ ops: sub }); setTab('ops'); }} openMe={() => setTab('me')} fundingAt={fundingAt} opened={() => setFundingAt(null)} />}
      {tab === 'me' && <MeScreens s={s} ui={ui} setUi={setUi} act={act} openFunding={() => { setUi({ fin: 'FUNDING' }); setTab('fin'); }} openCompany={setCompany} depositing={depositing} opened={() => setDepositing(false)} />}
      </div>
      {toast && <div className="toast">{toast}</div>}
      <nav className="nav" aria-label="Main">
        {nav.map(([key, label, n]) => <button key={key} className={tab === key ? 'on' : ''} onClick={() => { setTab(key); setCompany(null); if (key === 'ops') setSite(null); }}>{label}{n > 0 && <span className="amber" style={{ marginLeft: 4 }}>{n}</span>}</button>)}
      </nav>
      {settings && <Settings s={s} ui={ui} setUi={setUi} act={act} load={swap} newGame={() => swap(fresh())} wiped={() => { swap(s); setToast('You start again as a new founder'); }} onClose={() => setSettings(false)} />}
      {tuning && <Tuning onClose={() => { setTuning(false); commit(); }} />}
      {listed && <ListedWindow s={s} act={act} ask={listed} onClose={() => setListed(null)} />}
      {bill && <PayWindow s={s} act={act} bill={bill} onClose={() => setBill(null)} />}
    </div>
    </Spending.Provider>
  );
}

/** Exceptions whose fix is the limit on what automations may borrow. */
const aboutAutoCredit = (e: Exception): boolean => e.role === 'CFO' && /^(Buying cut|Automations have used)/.test(e.text);

/** Exceptions about the targets that stores and services hold stock to. */
const aboutStock = (e: Exception): boolean => /^(Starting stock targets set|Ran out, and the target|More stock than sells)/.test(e.text);

// --- shared pieces ----------------------------------------------------------------------
function Kpi({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: string }) {
  return <div className="kpi"><span className="lbl">{label}</span><b>{value}</b><i className={tone}>{sub ?? '\u00a0'}</i></div>;
}
function Sec({ title, right }: { title: string; right?: ReactNode }) {
  return <div className="sec"><h2>{title}</h2>{typeof right === 'string' ? <span>{right}</span> : right}</div>;
}
function NotesToggle({ ui, setUi }: { ui: UiPrefs; setUi: (p: Partial<UiPrefs>) => void }) {
  return <button className={'toggle' + (ui.notes ? ' on' : '')} aria-pressed={ui.notes} onClick={() => setUi({ notes: !ui.notes })}>EXEC NOTES <u /></button>;
}
function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="sheet" onClick={onClose}><div onClick={(e) => e.stopPropagation()}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 8 }}><span className="lbl amber" style={{ fontWeight: 600 }}>{title}</span><button className="btn sm" onClick={onClose}>CLOSE</button></div>
      {children}
    </div></div>
  );
}
interface Line { label: string; get: (st: Statements) => number; bold?: boolean; sub?: boolean; costUp?: boolean; hideZero?: boolean }
function StatementTable({ lines, c, help, selected }: { lines: Line[]; c: Compared; help: (k: string) => void; selected: string | null }) {
  return (
    <div className="tw"><table className="t">
      <thead><tr><th scope="col" style={{ width: '40%' }}>Line</th><th scope="col">{c.closed ? 'Current' : 'To date'}</th>{c.cmp && <><th scope="col">{c.cmpLabel}</th><th scope="col">Δ</th></>}</tr></thead>
      <tbody>{lines.map((ln) => {
        const a = ln.get(c.cur), b = c.cmp ? ln.get(c.cmp) : 0;
        if (ln.hideZero && a === 0 && b === 0) return null;
        const dx = c.cmp && c.cmpLabel !== 'Last 12M' ? delta(a, b) : NaN;
        const worse = Number.isFinite(dx) && Math.abs(dx) >= 0.0005 && (ln.costUp ? (Math.abs(a) > Math.abs(b)) : a < b);
        const better = Number.isFinite(dx) && Math.abs(dx) >= 0.0005 && !worse;
        return (
          <tr key={ln.label} className={(ln.bold ? 'b ' : '') + (ln.sub ? 's ' : '') + (selected === ln.label ? 'sel ' : '') + (GLOSSARY[ln.label] ? 'tap' : '')} onClick={GLOSSARY[ln.label] ? () => help(ln.label) : undefined}>
            <th scope="row">{ln.label}</th><td>{k(a)}</td>
            {c.cmp && <><td>{k(b)}</td><td className={worse ? 'bad' : better ? 'good' : ''}>{dpct(dx)}</td></>}
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}
const IS_LINES: Line[] = [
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
  { label: 'Income from bonds held', get: (x) => x.income.bondIncome, hideZero: true }, // capital-markets:
  { label: 'Loss on disposals', get: (x) => -x.income.disposal, costUp: true, hideZero: true },
  { label: 'Income tax', get: (x) => -x.income.incomeTax, costUp: true },
  { label: 'Net income', get: (x) => x.income.netIncome, bold: true },
];
const BS_LINES: Line[] = [
  { label: 'Cash', get: (x) => x.balance.cash }, { label: 'Inventory', get: (x) => x.balance.inventory },
  { label: 'Facilities (net)', get: (x) => x.balance.netPpe }, { label: 'Land', get: (x) => x.balance.land, hideZero: true }, { label: 'Surveys and finds', get: (x) => x.balance.surveys, hideZero: true }, { label: 'Research bought', get: (x) => x.balance.research, hideZero: true }, { label: 'Paid above asset value', get: (x) => x.balance.goodwill, hideZero: true } /* capital-markets: */, { label: 'Bonds of other companies', get: (x) => x.balance.bondsHeld, hideZero: true } /* capital-markets: */, { label: 'Total assets', get: (x) => x.balance.totalAssets, bold: true },
  { label: 'Credit line', get: (x) => x.balance.revolver, costUp: true }, { label: 'Overdraft', get: (x) => x.balance.overdraft, costUp: true, hideZero: true },
  { label: 'Government tax loan', get: (x) => x.balance.taxLoan, costUp: true, hideZero: true },
  { label: 'Takeover loan', get: (x) => x.balance.acquisitionLoan, costUp: true, hideZero: true }, // capital-markets:
  { label: 'Government absence loan', get: (x) => x.balance.absenceLoan, costUp: true, hideZero: true },
  { label: 'Bonds and interest owed', get: (x) => x.balance.bonds + x.balance.bondInterest, costUp: true, hideZero: true }, // capital-markets:
  { label: 'Taxes payable', get: (x) => x.balance.taxesPayable, costUp: true }, { label: 'Taxes due (prior year)', get: (x) => x.balance.taxesDuePriorYear, costUp: true },
  { label: 'Total liabilities', get: (x) => x.balance.totalLiabilities, bold: true, costUp: true },
  { label: 'Paid-in capital', get: (x) => x.balance.paidIn }, { label: 'Retained earnings', get: (x) => x.balance.retained },
  { label: 'Total equity', get: (x) => x.balance.equity, bold: true },
];
const CF_LINES: Line[] = [
  { label: 'Cash from operations', get: (x) => x.cash.operating }, { label: 'Cash from investing', get: (x) => x.cash.investing },
  { label: 'Cash from financing', get: (x) => x.cash.financing }, { label: 'Net change in cash', get: (x) => x.cash.net, bold: true },
];
const BRIEF_LINES: Line[] = [
  IS_LINES[0], { ...IS_LINES[1], label: 'COGS' }, IS_LINES[2],
  { label: 'Operating costs', get: (x) => -(x.income.wages + x.income.maintenance + x.income.sga + x.income.freight + x.income.rent + x.income.execPay + x.income.hiring + x.income.severance + x.income.depreciation + x.income.propertyTax), costUp: true },
  { label: 'Operating profit', get: (x) => x.income.ebit, bold: true },
  { label: 'Interest and other', get: (x) => -(x.income.interest + x.income.disposal), costUp: true, hideZero: true },
  { label: 'Income tax', get: (x) => -x.income.incomeTax, costUp: true },
  { label: 'Profit after taxes', get: (x) => x.income.netIncome, bold: true },
];
function cfoRead(c: Compared): string {
  const i = c.cur.income;
  if (i.revenue === 0) return 'No sales in this period yet, so there is nothing to read.';
  const margin = `Net margin is ${pct(i.netIncome / i.revenue, 1)}.`;
  if (!c.cmp || c.cmpLabel === 'Last 12M' || c.cmp.income.revenue === 0) return `${i.netIncome >= 0 ? 'We made' : 'We lost'} $${k(Math.abs(i.netIncome))} on $${k(i.revenue)} of sales. ${margin}`;
  const p = c.cmp.income;
  const rev = delta(i.revenue, p.revenue), cost = delta(i.revenue - i.netIncome, p.revenue - p.netIncome);
  const verdict = i.netIncome > p.netIncome ? 'so profit rose' : i.netIncome < p.netIncome ? 'so profit slipped' : 'so profit held';
  return `Sales ${rev >= 0 ? 'grew' : 'fell'} ${pct(Math.abs(rev))} and costs ${cost >= 0 ? 'grew' : 'fell'} ${pct(Math.abs(cost))}, ${verdict}. ${margin}`;
}

// --- 1. Executive brief ------------------------------------------------------------------
export function Brief({ s, ui, setUi, open, go }: { s: GameState; ui: UiPrefs; setUi: (p: Partial<UiPrefs>) => void; open: (e: Exception) => void; go: (t: Tab) => void }) {
  const c = compare(s, 4, 'prior');
  const i = c.cur.income, p = c.cmp?.income;
  const cu = E.complexity(s);
  const owed = -(s.ledger.taxesPayable + s.ledger.taxesDuePriorYear), due = -s.ledger.taxesDuePriorYear;
  const debt = -(s.ledger.revolver + s.ledger.overdraft + s.ledger.taxLoan + s.ledger.acquisitionLoan + s.ledger.absenceLoan); // capital-markets: the last but one
  const prev = s.history.length ? snapAt(s, s.tick - 1) : null;
  const wk = prev && prev.tick === s.tick - 1 ? s.ledger.cash - prev.ledger.cash : null;
  const gm = i.revenue ? i.grossProfit / i.revenue : NaN, pgm = p && p.revenue ? p.grossProfit / p.revenue : NaN;
  const top = s.exceptions[0];
  const focus = s.facilities.length === 0
    ? 'No operations yet. Build a first facility under OPS, then advance the clock.'
    : `${i.revenue === 0 ? 'Not selling yet' : i.netIncome >= 0 ? 'Profitable' : 'Losing money'}${s.exceptions.length ? `, with ${s.exceptions.length} item${s.exceptions.length > 1 ? 's' : ''} needing you` : ', and nothing needs you'}.${top ? ` First: ${top.text}.` : ''}${due > 0 ? ` Pay $${k(due)} tax within ${s.tax.graceTicksLeft} weeks.` : ''}`;
  const r = roic(s);
  return (
    <div className="body">
      <div className="focus"><span className="lbl amber" style={{ fontWeight: 600 }}>Focus this week</span><h1>{focus}</h1></div>
      <div className="kpis">
        <Kpi label="Cash" value={k(s.ledger.cash)} sub={wk === null ? undefined : `${k(wk, true)} wk`} tone={wk !== null && wk < 0 ? 'bad' : 'good'} />
        <Kpi label={c.closed ? `Rev ${c.curLabel.slice(0, 3)}` : 'Rev'} value={k(i.revenue)} sub={p ? dpct(delta(i.revenue, p.revenue)) : undefined} tone={p && i.revenue < p.revenue ? 'bad' : 'good'} />
        <Kpi label="Net inc" value={k(i.netIncome)} sub={i.revenue ? `${pct(i.netIncome / i.revenue, 1)} margin` : undefined} />
        <Kpi label="Gross mgn" value={pct(gm, 1)} sub={Number.isFinite(pgm) && Number.isFinite(gm) ? `${((gm - pgm) * 100).toFixed(1).replace('-', '−')} pt` : undefined} tone={gm < pgm ? 'bad' : ''} />
        <Kpi label="ROIC" value={pct(r, 1)} sub={`debt ${pct(E.creditView(s).rate, 1)}`} /* capital-markets: */ />
        <Kpi label="Tax owed" value={k(owed)} sub={due > 0 ? `${k(due)} in ${s.tax.graceTicksLeft}w` : 'accruing'} tone={due > 0 ? 'bad' : ''} />
        <Kpi label="Debt" value={k(debt)} sub={`of ${k(E.creditLimit(s))} base`} />
        <Kpi label="CU load" value={`${cu.total.toFixed(0)}/${cu.cap.toFixed(1)}`} sub={`drag ${pct(cu.adminRate, 1)}`} tone={cu.ratio > 1 ? 'amber' : ''} />
      </div>
      <Sec title={`Exceptions · ${s.exceptions.length} · by severity`} right={<NotesToggle ui={ui} setUi={setUi} />} />
      <div className="rows">
        {s.exceptions.length === 0 && <div className="pad sub">{s.facilities.length ? 'Nothing needs you. Operations are inside their tolerances.' : <button className="btn pri" onClick={() => go('ops')}>+ BUILD A FACILITY</button>}</div>}
        {s.exceptions.map((e, n) => (
          <button key={n} className="xrow" onClick={() => open(e)}>
            <Badge role={e.role} />
            <span style={{ minWidth: 0 }}><span className="t">{e.text}</span>{ui.notes && <span className="n">{e.note}</span>}{aboutAutoCredit(e) && <span className="n amber" style={{ textDecoration: 'underline dotted' }}>Set the credit automations may use</span>}{e.listing !== undefined && <span className="n amber" style={{ textDecoration: 'underline dotted' }}>Sell them now for {usd(e.amount ?? 0)}</span>}</span>
            <span className={'mono ' + (e.level === 'bad' ? 'bad' : e.level === 'warn' ? 'amber' : '')} style={{ fontSize: 12, fontWeight: 600, textAlign: 'right' }}>{e.amount !== undefined ? k(e.amount) + (e.perWeek ? '/w' : '') : e.level === 'info' ? 'watch' : ''}</span>
            <span className="muted" style={{ display: 'flex' }}><Chev /></span>
          </button>
        ))}
      </div>
      <Sec title="P&L · current month" right={c.closed ? `${c.curLabel}, closed` : 'first month in progress'} />
      <StatementTable lines={BRIEF_LINES} c={c} help={() => go('fin')} selected={null} />
      <ExecRead role="CFO" text={cfoRead(c)} />
    </div>
  );
}

// --- 2. Operations -----------------------------------------------------------------------
function siteTag(s: GameState, f: Facility): { text: string; tone: string } | null {
  if (f.buildTicksLeft > 0) return { text: `building ${f.buildTicksLeft}w`, tone: 'amber' };
  if (f.retool) return { text: retoolText(RECIPES[f.retool.to].name, f.retool.left), tone: 'amber' };
  if (f.paused) return { text: 'paused', tone: 'muted' };
  if (f.lastNote.startsWith('Short')) return { text: 'input short', tone: 'bad' };
  if (f.lastNote.startsWith('Limited')) return { text: 'weak demand', tone: 'amber' };
  if (isLab(f.recipe) && !f.researching) return { text: 'nothing to research', tone: 'amber' };
  if (f.machines?.some((m) => m.n > 0 && m.q < K.machineWarnQ)) return { text: 'machine failing', tone: 'bad' };
  if (isLab(f.recipe)) return null; // it earns nothing by itself
  const p = sitePeriod(s, 4);
  if (E.siteResult(s, f, p.from, p.to).contribution < 0) return { text: 'losing money', tone: 'bad' };
  return null;
}
function Ops({ s, rev, ui, setUi, act, openSite }: { s: GameState; /** Changes whenever the game does. */ rev: number; ui: UiPrefs; setUi: (p: Partial<UiPrefs>) => void; act: Act; openSite: (id: number) => void }) {
  const tabs = ['SITES', 'COMPARE', 'BUILD', 'LAND', 'PRICES', 'STOCK', 'TEAM'];
  // Empty land the player chose to build on, handed to the build sheet.
  const [onPlot, setOnPlot] = useState<Plot | null>(null);
  const [sourcing, setSourcing] = useState(false), [pricing, setPricing] = useState<ProductId | null>(null);
  // Buildings stand together by city and district.
  const places = new Map<string, Facility[]>();
  for (const f of s.facilities) { const at = `${cityName(s, f.city)} · ${DISTRICT_NAME[f.land?.district ?? homeDistrict(f.recipe)]}`; places.set(at, [...(places.get(at) ?? []), f]); }
  const per = sitePeriod(s, 4);
  const cur = tabs.includes(ui.ops) ? ui.ops : 'SITES';
  const cu = E.complexity(s);
  const live = s.facilities.filter((f) => f.buildTicksLeft === 0 && !f.paused && !f.retool);
  const avgUtil = live.length ? live.reduce((x, f) => x + f.lastUtil, 0) / live.length : NaN;
  const staff = s.facilities.reduce((x, f) => x + E.headcount(f), 0);
  return (
    <>
      {cur === 'LAND' ? <LandOps s={s} act={act} openSite={openSite} build={(p) => { setOnPlot(p); setUi({ ops: 'BUILD' }); }} /> : <div className="body">
        {cur === 'SITES' && (
          <>
            <div className="kpis">
              <Kpi label="Sites" value={String(s.facilities.length)} sub={`${new Set(s.facilities.filter((f) => !isLab(f.recipe)).map((f) => f.recipe)).size} products`} />
              <Kpi label="Avg util" value={pct(avgUtil)} />
              <Kpi label="Employees" value={staff.toFixed(1)} sub={`${(staff * K.hoursPerEmployeeWeek).toFixed(0)} h/wk`} />
              <Kpi label="CU load" value={`${cu.total.toFixed(0)}/${cu.cap.toFixed(1)}`} sub={`drag ${pct(cu.adminRate, 1)}`} tone={cu.ratio > 1 ? 'amber' : ''} />
            </div>
            <SourceBar s={s} act={act} rev={rev} open={() => setSourcing(true)} />
            {s.facilities.length > 0 && <div className="tw" style={{ paddingTop: 4, paddingBottom: 0 }}><table className="t">
              <thead><tr><th scope="col">Facility</th><th scope="col">Util</th><th scope="col">Cond</th><th scope="col">Contrib</th><th scope="col" style={{ width: 14 }} /></tr></thead>
              <tbody>{[...places].map(([at, here]) => <Fragment key={at}>
                <tr className="grp-row"><th scope="rowgroup" colSpan={3}>{at}</th><td colSpan={2}>{here.length} SITE{here.length === 1 ? '' : 'S'}</td></tr>
                {here.map((f) => {
                const building = f.buildTicksLeft > 0, tag = building ? null : siteTag(s, f), r = E.siteResult(s, f, per.from, per.to);
                const run = f.buildTicksLeft === 0 && !f.paused && !f.retool;
                return (
                  <Fragment key={f.id}><tr className={'tap' + (building ? ' open-below' : '')} onClick={() => openSite(f.id)}>
                    <th scope="row"><span style={{ fontSize: 13, fontWeight: 600 }}>{RECIPES[f.recipe].facilityName} L{f.level}{E.countOf(f) > 1 ? ` × ${E.countOf(f).toLocaleString()}` : '' /* capital-markets: */}</span><br /><span className="tag muted">{workOf(f)}</span>{tag && <span className={'tag ' + tag.tone}> {tag.text}</span>}</th>
                    <td className={run && f.lastUtil < 0.85 ? 'bad' : ''}>{building ? '' : run ? pct(f.lastUtil) : '—'}</td>
                    <td className={(f.machineQ ?? K.marketQuality) < K.machineWarnQ ? 'bad' : ''}>{building ? '' : E.usesMachines(f.recipe) ? (E.machineCount(f) > 0 ? `Q${(f.machineQ ?? K.marketQuality).toFixed(0)}` : 'none') : `soil ${pct(E.soilOf(f))}`}</td>
                    <td className={isLab(f.recipe) ? '' : r.contribution < 0 ? 'bad' : 'good'} style={{ fontWeight: 600 }}>{building ? '' : r.ticks ? k(r.contribution) : '—'}</td>
                    <td className="muted"><Chev /></td>
                  </tr>
                  {building && <tr className="under"><td colSpan={5}><BuildTimer s={s} act={act} target={{ kind: 'building', id: f.id }} left={f.buildTicksLeft} {...worksOf(f)} /></td></tr>}</Fragment>
                );
              })}</Fragment>)}</tbody>
            </table></div>}
            <BoostLines s={s} />
            <CompanyResearch s={s} act={act} place={(c) => cityName(s, c)} open={openSite} />
            {s.facilities.length === 0 && <div className="pad sub">No sites yet.</div>}
            <div className="pad muted" style={{ fontSize: 11.5 }}>CONTRIB · {per.label}: output at market price less the building's own costs. Overhead, interest and tax stay with the company.</div>
            <div className="acts"><button className="btn pri" onClick={() => setUi({ ops: 'BUILD' })}>+ BUILD</button><button className="btn" disabled={s.facilities.length < 2} onClick={() => setUi({ ops: 'COMPARE' })}>COMPARE P&L</button></div>
          </>
        )}
        {cur === 'COMPARE' && <Compare s={s} ui={ui} setUi={setUi} openSite={openSite} />}
        {cur === 'BUILD' && <Build key={onPlot?.id ?? 'any'} s={s} act={act} ui={ui} setUi={setUi} start={onPlot} done={() => { setOnPlot(null); setUi({ ops: 'SITES' }); }} />}
        {cur === 'PRICES' && <Prices s={s} act={act} />}
        {cur === 'STOCK' && <Stock s={s} act={act} />}
        {cur === 'TEAM' && <Team s={s} act={act} />}
      </div>}
      {sourcing && cur === 'SITES' && <SourceWindow s={s} act={act} rev={rev} setPrice={setPricing} onClose={() => (pricing ? setPricing(null) : setSourcing(false))} />}
      {pricing && <Sheet title={`${RECIPES[pricing].name} · selling`} onClose={() => setPricing(null)}><div className="rows"><AskStepper s={s} id={pricing} act={act} /></div><div className="lbl" style={{ paddingTop: 8 }}>The price publishes next week.</div></Sheet>}
      <div className="subnav">{tabs.map((t) => <button key={t} className={cur === t ? 'on' : ''} onClick={() => { setOnPlot(null); setUi({ ops: t }); }}>{t}</button>)}</div>
    </>
  );
}
/** Up to four buildings side by side. The chosen buildings and period are remembered. */
function Compare({ s, ui, setUi, openSite }: { s: GameState; ui: UiPrefs; setUi: (p: Partial<UiPrefs>) => void; openSite: (id: number) => void }) {
  const per = sitePeriod(s, ui.cmpReport);
  const res = (f: Facility) => E.siteResult(s, f, per.from, per.to);
  const worst = [...s.facilities].sort((a, b) => Number(isLab(a.recipe)) - Number(isLab(b.recipe)) || res(a).contribution - res(b).contribution).map((f) => f.id);
  const slots = [0, 1, 2, 3].map((i) => {
    const saved = ui.cmpSites[i];
    if (saved === null) return null;
    return saved !== undefined && s.facilities.some((f) => f.id === saved) ? saved : worst[i] ?? null;
  });
  const setSlot = (i: number, v: number | null) => { const next = [...slots]; next[i] = v; setUi({ cmpSites: next }); };
  const name = (f: Facility) => `${RECIPES[f.recipe].facilityName} L${f.level} #${f.id}${E.countOf(f) > 1 ? ` × ${E.countOf(f).toLocaleString()}` : ''}`; // capital-markets: blocks
  const cols = slots.map((id) => s.facilities.find((f) => f.id === id)).filter((f): f is Facility => !!f);
  const rs = cols.map(res);
  const rows: [string, (r: E.SiteResult, f: Facility) => string, ((r: E.SiteResult, f: Facility) => string)?, boolean?][] = [
    ['Output value', (r) => k(r.output)],
    ['Materials', (r) => k(-r.materials)], ['Wages', (r) => k(-r.wages)], ['Upkeep', (r) => k(-r.maintenance)],
    ['Depreciation', (r) => k(-r.depreciation)], ['Property tax', (r) => k(-r.propertyTax)], ['Land rent', (r) => k(-r.rent)],
    ['Contribution', (r) => k(r.contribution), (r, f) => (isLab(f.recipe) ? '' : r.contribution < 0 ? 'bad' : 'good'), true],
    ['Margin', (r, f) => (isLab(f.recipe) ? '–' : pct(r.margin, 1)), (r, f) => (r.margin < 0 && !isLab(f.recipe) ? 'bad' : '')],
    ['Return on book', (r, f) => (isLab(f.recipe) ? '–' : pct(r.returnOnBook, 1)), (r, f) => (r.returnOnBook < 0 && !isLab(f.recipe) ? 'bad' : '')],
    ['Employees', (_r, f) => E.headcount(f).toFixed(1)], ['Hours a week', (_r, f) => E.weeklyHours(f).toFixed(0)],
    ['Machines', (_r, f) => (E.usesMachines(f.recipe) ? String(E.machineCount(f)) : 'none')],
    ['Utilisation', (_r, f) => pct(f.lastUtil)], ['Machines Q', (_r, f) => (E.usesMachines(f.recipe) ? (E.machineCount(f) > 0 ? `Q${(f.machineQ ?? K.marketQuality).toFixed(0)}` : 'none') : `soil ${pct(E.soilOf(f))}`)],
  ];
  return (
    <>
      <Sec title="Compare buildings" right={per.label} />
      <div className="pad" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, paddingTop: 0 }}>
        {slots.map((id, i) => (
          <select key={i} className="inp" aria-label={`Building ${i + 1}`} value={id ?? ''} onChange={(e) => setSlot(i, e.target.value === '' ? null : Number(e.target.value))}>
            <option value="">None</option>
            {s.facilities.map((f) => <option key={f.id} value={f.id} disabled={slots.includes(f.id) && f.id !== id}>{name(f)}</option>)}
          </select>
        ))}
      </div>
      <div className="pad" style={{ paddingTop: 0 }}><div className="seg">{([[4, 'MONTH'], [12, 'QTR'], [48, 'YEAR']] as [number, string][]).map(([n, l]) => <button key={n} className={ui.cmpReport === n ? 'on' : ''} onClick={() => setUi({ cmpReport: n })}>{l}</button>)}</div></div>
      {cols.length === 0 ? <div className="pad sub">Build a facility to compare.</div> : (
        <div className="tw"><table className="t">
          <thead><tr><th scope="col">Line</th>{cols.map((f) => <th scope="col" key={f.id}><button className="amber" style={{ background: 'none', border: 0, font: 'inherit', padding: 0 }} onClick={() => openSite(f.id)}>{userName(f.recipe).split(' ')[0].slice(0, 7)} #{f.id}</button></th>)}</tr></thead>
          <tbody>{rows.map(([label, get, tone, bold]) => (
            <tr key={label} className={bold ? 'b' : ''}><th scope="row">{label}</th>{cols.map((f, i) => <td key={f.id} className={tone ? tone(rs[i], f) : ''}>{get(rs[i], f)}</td>)}</tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="pad muted" style={{ fontSize: 11.5 }}>Output and materials are valued at market price, so a building that supplies your other buildings is judged as if it sold at market. Admin overhead, interest and income tax are not allocated.</div>
    </>
  );
}
export function Build({ s, act, ui, setUi, start, find, done }: { s: GameState; act: Act; ui: Pick<UiPrefs, 'buildOpen'>; setUi: (p: Partial<UiPrefs>) => void; /** Searched for from the start. */ find?: string; start: Plot | null; done: () => void }) {
  const [domain, setDomain] = useState(''), types = useTypes(ui.buildOpen ?? [], (buildOpen) => setUi({ buildOpen }), find);
  const [sel, setSel] = useState<ProductId | null>(start?.find?.recipe ?? null);
  const [cityPick, setCityPick] = useState<number | null>(start?.city ?? null);
  const [site, setSite] = useState<SitePick | null>(start ? { district: start.district, tenure: start.owned > 0 ? 'buy' : 'rent', plot: start } : null);
  // The list ranks every product in its best city, or in one city the player wants to look at.
  const [where, setWhere] = useState<number | null>(null);
  // A new building holds no machines until told to, and makes nothing. Here it is told at once, unless the player says otherwise.
  const [equip, setEquip] = useState<'yes' | 'no'>('yes');
  const [studied, study] = useState<ProductId | null>(null);
  const T = tunedRecipes();
  const funds = s.ledger.cash + E.creditAvailable(s);
  const cities = s.cities ?? [];
  const rows = useMemo(() => ALL_PRODUCT_IDS.map((id) => {
    const b = E.buildBrief(s, id);
    const best = where ?? b.cities.reduce((a, c) => (c.roic > a.roic + 1e-12 ? c : a), b.cities[0]).city;
    return { id, best, e: E.estimate(s, id, 1, 100, true, 0, best), room: b.local ? b.roomByCity[best] : b.room };
  }).sort((a, b) => Number(isLab(a.id)) - Number(isLab(b.id)) || b.e.roic - a.e.roic), [s, s.tick, s.facilities.length, where]);
  const groups = searched(byType(rows.filter((r) => !domain || RECIPES[r.id].domain === domain), (r) => r.id, E.productTree()), types.query, (r) => [RECIPES[r.id].name, RECIPES[r.id].facilityName]);
  // Land surveyed for this product decides the city, unless the player picked one.
  const city = cityPick ?? where ?? (sel ? s.plots?.find((p) => p.find?.recipe === sel)?.city ?? E.bestCityFor(s, sel) : 0);
  const brief = sel ? E.buildBrief(s, sel) : null;
  const roomText = (r: number) => (r > 0.005 ? `${pct(r)} short` : r < -0.005 ? `${pct(-r)} over` : 'in balance');
  // The district and lease chosen carry over from city to city, unless the city has no such district. A plot stands in one city.
  const here = (s.plots ?? []).filter((p) => p.city === city), plot = site?.plot && here.find((p) => p.id === site.plot!.id);
  // Until the player picks land, a plot we hold here comes first, so it is not left idle for the city to take back.
  const held = !site && sel ? here.find((p) => p.find?.recipe === sel) ?? here.find((p) => !p.find && p.district === homeDistrict(sel)) : undefined;
  const spot: SitePick = plot ? { ...site!, plot } : held ? { district: held.district, tenure: held.owned > 0 ? 'buy' : 'rent', plot: held } : { district: sel ? (site && !site.plot && E.districtOf(s, city, site.district) ? site.district : homeDistrict(sel)) : 'industrial', tenure: site?.tenure ?? E.defaultTenure() };
  const roiIn = (c: number) => (sel ? E.estimate(s, sel, 1, 100, true, 0, c, undefined, { district: E.districtOf(s, c, spot.district) ? spot.district : homeDistrict(sel), tenure: spot.tenure }).roic : NaN);
  const lab = sel !== null && isLab(sel), e = sel ? E.estimate(s, sel, 1, 100, true, 0, city, undefined, lab && studied ? { ...spot, researching: studied } : spot) : null;
  const now = sel ? payNow(s, sel, city, spot) : 0;
  const local = sel ? E.sellsLocally(sel) : false, pay = usePay(s, now);
  return (
    <>
      <Sec title="Build a facility" right={`cash ${k(s.ledger.cash)} · credit ${k(E.creditAvailable(s))}`} />
      <div className="pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 0 }}>
        <button className={'btn sm' + (!domain ? ' on' : '')} onClick={() => setDomain('')}>ALL</button>
        {DOMAINS.map(([key, l]) => <button key={key} className={'btn sm' + (domain === key ? ' on' : '')} onClick={() => setDomain(key)}>{l}</button>)}
      </div>
      <div className="lbl pad" style={{ paddingBottom: 0 }}>Where · best return first</div>
      <div className="pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 4 }}>
        <button className={'btn sm' + (where === null ? ' on' : '')} onClick={() => setWhere(null)}>BEST CITY</button>
        {cities.map((c) => <button key={c.id} className={'btn sm' + (where === c.id ? ' on' : '')} onClick={() => setWhere(c.id)}>{c.name.toUpperCase()}</button>)}
      </div>
      {groups.length === 0 && types.seeking ? <NothingFound query={types.query} narrowed={domain !== ''} /> : <div className="tw"><table className="t">
        <thead><tr><th scope="col">Facility</th><th scope="col">Supply</th><th scope="col">Capex</th><th scope="col">Est ROI</th></tr></thead>
        <tbody>{groups.map((g) => { const roi = highest(g.rows.map((r) => (r.e.lab ? null : r.e.roic))), capex = lowest(g.rows.map((r) => r.e.capex)); return <Fragment key={g.type}>
          <TypeRow name={g.name} n={g.rows.length} open={types.isOpen(g.type)} toggle={() => types.toggle(g.type)} capex={capex === null ? '–' : k(capex)} roi={roi === null ? '–' : pct(roi)} tone={roi === null ? '' : roi > 0.15 ? 'good' : roi < 0 ? 'bad' : ''} faded={g.rows.every((r) => r.e.capex > funds)} />
          {types.isOpen(g.type) && g.rows.map(({ id, best, e: x, room }) => (
          <tr key={id} className="tap" style={{ opacity: x.capex > funds ? 0.45 : 1 }} onClick={() => { setSel(id); if (site?.plot) setCityPick(site.plot.city); else { setCityPick(null); setSite(null); } }}>
            <th scope="row"><span style={{ fontWeight: 600 }}>{RECIPES[id].facilityName}</span><br /><span className="tag muted">{isLab(id) ? 'research for our products' : RECIPES[id].name} · {where === null ? 'best in' : 'in'} {cityName(s, best)}</span></th>
            <td className={isLab(id) ? '' : room > 0.05 ? 'good' : room < -0.25 ? 'bad' : ''} style={{ fontSize: 11 }}>{isStore(id) || isLab(id) ? '–' : roomText(room)}</td>
            <td>{k(x.capex)}</td>{x.lab ? <td>{k(x.lab.cost)}<span className="muted" style={{ display: 'block', fontSize: 10 }}>cost/wk</span></td> : <td className={x.roic > 0.15 ? 'good' : x.roic < 0 ? 'bad' : ''}>{pct(x.roic)}</td>}
          </tr>
        ))}</Fragment>; })}</tbody>
      </table></div>}
      <ListSearch query={types.query} ask={types.ask} />
      {sel && e && (
        <Sheet title={RECIPES[sel].facilityName} onClose={() => setSel(null)}>
          <p className="sub" data-help-page="window/build" style={{ margin: '0 0 8px' }}>{lab ? 'Researches one product at a time and makes nothing to sell. Research is one part of the quality of what we make. A normal crew works ' : <>Makes {RECIPES[sel].name}: {qty(T[sel].capacityMilli)} {RECIPES[sel].unitLabel} a week with a normal crew. Each unit takes {E.hoursPerUnit(sel).toFixed(1)} work hours, so that is </>}{(T[sel].fteTenths / 10 * K.hoursPerEmployeeWeek).toFixed(0)} hours a week, or {(T[sel].fteTenths / 10).toFixed(1)} Employees.</p>
          <SpecializationNote product={sel} makes={s.facilities.map((f) => f.recipe)} tree={E.productTree()} />
          {lab && <><div className="lbl">What it researches</div><div style={{ margin: '4px 0' }}><LabPicker s={s} value={studied} pick={study} none="Choose a product, now or later" /></div>
            <p className="sub" style={{ margin: '0 0 8px' }}>{studied ? 'It starts on this as soon as it is open.' : 'Without a product the lab stands idle once it is open.'} The product can be changed for free at any time.</p></>}
          <div className="lbl">Where to build · tap a city</div>
          {brief && <div className="tw" style={{ margin: '4px 0 6px' }}><table className="t">
            <thead><tr><th scope="col">City</th>{!lab && <><th scope="col">Want</th><th scope="col">Made</th></>}<th scope="col">Wage</th><th scope="col">Free</th>{!lab && <th scope="col">ROI</th>}</tr></thead>
            <tbody>{brief.cities.map((c) => (
              <tr key={c.city} className={'tap' + (c.city === city ? ' sel' : '')} onClick={() => setCityPick(c.city)} aria-label={`Build in ${cityName(s, c.city)}`}>
                <th scope="row">{cityName(s, c.city)}{brief.local && <span className="muted" style={{ display: 'block', fontSize: 10, fontWeight: 400 }}>@ {px(c.price)}</span>}</th>
                {!lab && <><td>{isStore(sel) ? '–' : qty(c.demand)}</td><td>{qty(c.capacity)}</td></>}<td>{k(c.wage)}</td><td>{Math.round(c.free).toLocaleString()}</td>
                {!lab && (() => { const roi = roiIn(c.city); return <td className={roi > 0.15 ? 'good' : roi < 0 ? 'bad' : ''}>{pct(roi)}</td>; })()}
              </tr>
            ))}</tbody>
          </table></div>}
          {lab && brief && <p className="sub" style={{ margin: '0 0 8px' }}>Wage and people available to hire are for the {TIER_NAMES[brief.tier].toLowerCase()} labor this building hires. What it learns counts for all our buildings, wherever they stand.</p>}
          {brief && !isStore(sel) && !lab && <p className="sub" style={{ margin: '0 0 8px' }}>{brief.local
            ? `In ${cityName(s, city)} homes want ${qty(brief.cities[city]?.demand ?? 0)} a week and the buildings there can make ${qty(brief.cities[city]?.capacity ?? 0)}: ${roomText(brief.roomByCity[city] ?? 0)}.`
            : `Across the realm homes want ${qty(brief.households)} a week and companies use ${qty(brief.business)} as an input. All makers together can make ${qty(brief.capacity)}: ${roomText(brief.room)}.`} Wage and people available to hire are for the {TIER_NAMES[brief.tier].toLowerCase()} labor this building hires. Quantities are a week, at a normal crew and today's prices.</p>}
          <p className="sub" style={{ margin: '0 0 8px' }}>{lab ? '' : local ? `This cannot be shipped, so it sells only to households in ${cityName(s, city)}.` : `Goods sell to every city, nearest first. Freight is $${px(K.freightFeePerM3KmCents)} per m³ per km, capped at ${pct(K.bulkFreightSharePer100Km)} of value per 100 km for bulky goods, which makes ${px(E.freightRatePerKm(sel) * 100)} per 100 km for a unit of this. Here that is about ${px(E.inboundFreight(s, sel, city))} a unit to bring inputs in${E.distanceDiscount(s, sel, city) > 0 ? ` and ${px(E.distanceDiscount(s, sel, city))} a unit we must take off the price to match makers nearer the buyers` : ''}.`} Pay here is {k(s.econ?.[city]?.wage[T[sel].wageTier - 1] ?? 0)} a week per Employee.{(() => { const kk = T[sel].wageTier - 1, oe = s.econ?.[city], oc = cities.find((c) => c.id === city); if (!oe || !oc) return ''; const free = Math.round(oe.unemployed[kk]); return ` ${free.toLocaleString()} of its ${oc.people[kk].toLocaleString()} ${TIER_NAMES[kk].toLowerCase()} people are available to hire (${pct(free / Math.max(1, oc.people[kk]))}). Pay climbs as a city fills, steeply near the end, and a full city cannot staff new buildings.`; })()}{e.demandLimited ? ` Households in ${cityName(s, city)} would not buy a full building's output at the market price.` : ''}</p>
          {isStore(sel) && <p className="sub" style={{ margin: '0 0 8px' }}>A store sells no product of its own. It resells {merchOf(sel).map((g) => RECIPES[g].name).join(', ')}, bought from any maker. The revenue below is the margin it keeps on about {k(Math.round((T[sel].capacityMilli / 1000) * E.storeThroughput(sel)))} of goods a week. Allow about {k(E.shelfStockCost(sel))} more to fill the shelves.</p>}
          <LandBlock s={s} id={sel} city={city} pick={spot} set={(p) => { setSite(p); setCityPick(city); }} />
          <div className="lbl" style={{ marginTop: 10 }}>{lab ? 'Supplies for a week of full work' : `Inputs per ${RECIPES[sel].unitLabel}`}</div>
          {T[sel].inputs.length === 0 && <div className="kv"><span>None</span><span /></div>}
          {T[sel].inputs.map((i) => <div className="kv" key={i.productId}><span>{RECIPES[i.productId].name}{i.premium !== undefined ? ' (premium, optional)' : i.optional ? ' (optional)' : ''}</span><span>{(lab ? (i.qty * T[sel].capacityMilli) / 1000 : i.qty).toFixed(2)} × {px(E.priceOf(s, i.productId))}</span></div>)}
          <div className="lbl" style={{ marginTop: 10 }}>Weekly estimate · today's prices · normal crew</div>
          {!lab && <div className="kv"><span>Revenue</span><span>{k(e.weeklyRevenue)}</span></div>}
          <div className="kv"><span>{lab ? 'Supplies' : 'Materials'}</span><span>{k(-e.materials)}</span></div>
          <div className="kv"><span>Wages</span><span>{k(-e.wages)}</span></div>
          {e.freight > 0 && <div className="kv"><span>Freight to other cities</span><span>{k(-e.freight)}</span></div>}
          <div className="kv"><span>Upkeep, depreciation, overhead, property tax</span><span>{k(-(e.maintenance + e.depreciation + e.overhead + e.propertyTax))}</span></div>
          {e.rent > 0 && <div className="kv"><span>Land rent</span><span>{k(-e.rent)}</span></div>}
          {e.lab ? <>
          <div className="kv" data-help="build-lab" style={{ fontWeight: 600 }}><span>Cost a week</span><span>{k(e.lab.cost)}</span></div>
          <div className="kv"><span>{studied ? `Research it adds on ${RECIPES[studied].name}, a week, of 100` : 'Research it adds, a week'}</span><span>{studied ? added(e.lab.research) : 'choose a product'}</span></div></> : <>
          <div className="kv" data-help="build-profit" style={{ fontWeight: 600 }}><span>After-tax profit</span><span className={e.afterTax < 0 ? 'bad' : 'good'}>{k(e.afterTax)}</span></div>
          <div className="kv"><span>Return on what it costs, a year</span><span>{pct(e.roic, 1)}</span></div></>}
          {e.early ? <p className="sub" style={{ margin: '6px 0 0' }}>Nobody else in the realm makes this yet. While you are the only maker it returns about {pct(e.early.roic)} a year. The figure above is what to expect once a competitor opens, usually about two years after your first sale.</p> : null}
          {e.opening ? <p className="sub" style={{ margin: '6px 0 0' }}>A new one gains customers over about {e.opening.weeks} weeks. The figure above is once it is full.</p> : null}
          <div className="lbl" style={{ marginTop: 10 }}>What it costs</div>
          <div className="kv" data-help="build-cost"><span>Building, paid now</span><span>{k(E.shellCost(sel, 1, s.facilities.length + 1, spot.district))}</span></div>
          <div className="kv"><span>{spot.plot ? 'More land for the plot' : `Land in ${DISTRICT_NAME[spot.district]}`}{spot.tenure === 'buy' ? ', paid now' : ''}</span><span>{spot.tenure === 'rent' && !(spot.plot && spot.plot.owned + spot.plot.rented >= e.landUnits) ? 'rented' : k(now - E.shellCost(sel, 1, s.facilities.length + 1, spot.district))}</span></div>
          {e.stock ? <div className="kv"><span>Goods on the shelves, bought as it opens</span><span>{k(e.stock)}</span></div> : null}
          {E.usesMachines(sel) ? <>
          <div className="kv"><span>Machines, expected · {E.normalMachines(sel, 1)} × {RECIPES[RECIPES[sel].maintenanceOemId].name} at Q{e.machineQ.toFixed(0)}, the best value on offer</span><span>{k(e.machines)}</span></div>
          <div style={{ margin: '8px 0 6px' }}>Order its normal {E.normalMachines(sel, 1).toLocaleString()} machines when it opens</div>
          <Choice label="Order its normal machines when it opens" value={equip} set={setEquip} options={[['yes', 'ORDER THEM'], ['no', 'NOT YET']]} />
          <p className="sub" style={{ margin: '6px 0 0' }}>{equip === 'yes' ? `About ${k(e.machines)}, on top of the price of the building. They are bought once it is open, or sooner with Source Now. Their number, quality and max price can be set on the building's screen.`
            : "It goes up without machines and makes nothing until you set, on the building's screen, how many it should hold, their target quality and max price. It then buys them next week."}</p>
          </> : <p className="sub" style={{ margin: '6px 0 0' }}>A farm runs on its land and has no machines to buy or repair. Its soil is what wears: chemicals or a winter's rest keep it up.</p>}
          {(() => {
            // The load once it is open with a normal crew, against what the founder can run well.
            const was = E.complexity(s), will = E.complexity(s, { recipe: sel, level: 1, crew: E.normalCrew(sel, 1) });
            return will.ratio > 1 ? <div role="alert" className="note bad" style={{ marginTop: 10 }}><b>{was.ratio > 1 ? 'The company is past its limit, and this takes it further.' : 'This takes the company past its limit.'}</b> Its complexity load would be {will.total.toFixed(1)}, and {will.cap.toFixed(1)} is the most it can run well. Admin drag goes from {pct(was.adminRate, 1)} to {pct(will.adminRate, 1)} of all wages, and work takes longer. You can still go ahead.</div> : null;
          })()}
          <RunningCash s={s} id={sel} city={city} site={{ district: spot.district, tenure: spot.tenure, plotId: spot.plot?.id, credit: pay.need || undefined }} e={e} />
          <div className="kv"><span>Company cash afterwards</span><span>{k(Math.max(0, s.ledger.cash - now))}</span></div>
          {pay.block && <div style={{ marginTop: 12 }}>{pay.block}</div>}
          <div className="acts" style={{ padding: '12px 0 0' }}>
            <button className="btn pri" disabled={!pay.ready} onClick={() => { const r = E.build(s, sel, city, { district: spot.district, tenure: spot.tenure, plotId: spot.plot?.id, credit: pay.credit }), f = s.facilities.at(-1); act(r ?? (equip === 'yes' && f && E.usesMachines(f.recipe) ? E.setMachineWant(s, f.id, E.normalMachines(f.recipe, f.level)) : null) ?? (lab && studied && f ? E.setResearch(s, f.id, studied) : null)); if (!r) { setSel(null); done(); } }}>BUILD IN {cityName(s, city).toUpperCase()} · {k(now)} · {K.buildTicks} WK</button>
          </div>
        </Sheet>
      )}
    </>
  );
}
/** Warns when the cash this build leaves would not keep the building running at first. Nothing while the build itself would be refused. */
export function RunningCash({ s, id, city, site, e }: { s: GameState; id: ProductId; city: number; site: Parameters<typeof E.build>[3]; e: E.Estimate }) {
  const { toFunding } = useContext(Spending), then = E.trialWorld(s);
  return E.build(then, id, city, site) === null ? <CashShort of={E.openingCash(then, e)} usd={usd} store={isStore(id)} toCredit={() => toFunding('auto')} toDeposit={() => toFunding('deposit')} /> : null;
}
/** The quality a product's price is quoted at: what our buildings last made, or `q` for one building. */
function quotedQ(s: GameState, id: ProductId, q?: number): number {
  return q || s.facilities.find((f) => f.recipe === id && f.lastQuality)?.lastQuality || K.marketQuality;
}
function AskStepper({ s, id, act, q }: { s: GameState; id: ProductId; act: Act; q?: number }) {
  const p = E.policyOf(s, id);
  const shown = p.pendingAskOffset ?? p.askOffset;
  const quality = quotedQ(s, id, q);
  const now = E.sellUnitPrice(s, id, quality);
  // A fixed dollar price, when one is set or waiting to publish, overrides the offset on the going price.
  const fixed = p.pendingAskPrice !== undefined ? p.pendingAskPrice : p.askPrice ?? null;
  const next = fixed ?? E.askPriceAt(s, id, quality, shown);
  const waiting = (p.pendingAskOffset !== null || p.pendingAskPrice !== undefined) && next !== now;
  const step = Math.max(1, Math.round(RECIPES[id].referenceUnitPriceCents * 0.01));
  const last = s.salesLog?.[id]?.at(-1);
  // A service sells only where it is made, so it can carry its own price in each city we run it in.
  const cities = !RECIPES[id].storable && E.sellsLocally(id) ? [...new Set(s.facilities.filter((f) => f.recipe === id).map((f) => f.city ?? 0))] : [];
  return (
    <>
      <div className="ctl">
        <span><span className="t1">{RECIPES[id].name}</span><span className="t2">our price {px(now)}{waiting && <span className="amber"> → {px(next)} next week</span>} · mkt {px(E.priceOf(s, id))}</span><span className="t2">Q{quality.toFixed(0)} · sold {qty(s.flows[id]?.sold ?? 0)} of {qty(s.flows[id]?.produced ?? 0)} made{last?.cost ? ` · cost ${px(last.cost)}` : ''}</span></span>
        <button className="step" disabled={fixed !== null} aria-label={`Lower ${RECIPES[id].name} ask`} onClick={() => act(E.setAskOffset(s, id, shown - 0.01))}>−</button>
        <span className="v" style={fixed !== null ? { opacity: 0.4 } : undefined}>{shown > 0 ? '+' : ''}{pct(shown)}</span>
        <button className="step" disabled={fixed !== null} aria-label={`Raise ${RECIPES[id].name} ask`} onClick={() => act(E.setAskOffset(s, id, shown + 0.01))}>+</button>
      </div>
      <div className="ctl">
        <span><span className="t1">Fixed price</span><span className="t2">{fixed === null ? 'off: our price follows the going price by the percent above' : 'holds whatever the market does'}{fixed !== null && <button className="lnk" style={{ marginLeft: 6 }} onClick={() => act(E.setAskPrice(s, id, null))}>follow market</button>}</span></span>
        <button className="step" aria-label={`Lower ${RECIPES[id].name} fixed price`} onClick={() => act(E.setAskPrice(s, id, Math.max(step, (fixed ?? now) - step)))}>−</button>
        <span className="v">{fixed === null ? 'off' : px(fixed)}</span>
        <button className="step" aria-label={`Raise ${RECIPES[id].name} fixed price`} onClick={() => act(E.setAskPrice(s, id, (fixed ?? now) + step))}>+</button>
      </div>
      {fixed === null && cities.map((city) => {
        const pend = p.pendingCityOffset?.[city];
        const own = pend !== undefined ? pend : p.cityOffset?.[city] ?? null;
        const v = own ?? shown;
        return (
          <div className="ctl" key={city}>
            <span><span className="t1">{cityName(s, city)}</span><span className="t2">our price there {px(E.sellUnitPriceIn(s, id, quality, city))} · going {px(E.priceIn(s, id, city))}{own === null ? ' · same as company' : ''}{pend !== undefined && <span className="amber"> · next week</span>}{own !== null && <button className="lnk" style={{ marginLeft: 6 }} onClick={() => act(E.setCityAskOffset(s, id, city, null))}>same as company</button>}</span></span>
            <button className="step" aria-label={`Lower ${RECIPES[id].name} price in ${cityName(s, city)}`} onClick={() => act(E.setCityAskOffset(s, id, city, v - 0.01))}>−</button>
            <span className="v" style={own === null ? { opacity: 0.5 } : undefined}>{v > 0 ? '+' : ''}{pct(v)}</span>
            <button className="step" aria-label={`Raise ${RECIPES[id].name} price in ${cityName(s, city)}`} onClick={() => act(E.setCityAskOffset(s, id, city, v + 0.01))}>+</button>
          </div>
        );
      })}
    </>
  );
}
/** Past weeks grouped by the ask we ran, so the player can see what a price change did to sales. */
function SalesByPrice({ s, id }: { s: GameState; id: ProductId }) {
  const log = s.salesLog?.[id] ?? [];
  const groups = new Map<number, { weeks: number; price: number; market: number; made: number; sold: number; last: number; cp: number; cc: number }>();
  for (const w of log) {
    const key = Math.round(w.offset * 100);
    const g = groups.get(key) ?? { weeks: 0, price: 0, market: 0, made: 0, sold: 0, last: 0, cp: 0, cc: 0 };
    if (w.cost) { g.cp += w.price; g.cc += w.cost; }
    g.weeks++; g.price += w.price; g.market += w.market; g.made += w.made; g.sold += w.sold; g.last = w.tick;
    groups.set(key, g);
  }
  const rows = [...groups.entries()].sort((a, b) => a[0] - b[0]);
  const current = Math.round(E.policyOf(s, id).askOffset * 100);
  return (
    <>
      <Sec title="Past sales by price" right={`last ${log.length} wk`} />
      {rows.length === 0 ? <div className="pad sub">No sales weeks yet. Each week we sell is logged here against the ask we ran.</div> : (
        <div className="tw"><table className="t">
          <thead><tr><th scope="col">Ask</th><th scope="col">Wks</th><th scope="col">Price</th><th scope="col">Sold/w</th><th scope="col">Of made</th><th scope="col">Margin</th></tr></thead>
          <tbody>{rows.map(([key, g]) => (
            <tr key={key} className={key === current ? 'sel' : ''}><th scope="row">{key > 0 ? '+' : ''}{key}%{key === current ? ' · now' : ''}</th><td>{g.weeks}</td><td>{px(Math.round(g.price / g.weeks))}</td><td>{qty(Math.round(g.sold / g.weeks))}</td><td>{g.made > 0 ? pct(Math.min(1, g.sold / g.made)) : 'n/a'}</td><td className={g.cp >= g.cc ? '' : 'bad'}>{g.cp > 0 ? pct((g.cp - g.cc) / g.cp) : 'n/a'}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {rows.length === 1 && <div className="lbl" style={{ padding: '6px 12px' }}>Only one ask tried so far. Run another for a few weeks to compare.</div>}
    </>
  );
}
function StockStepper({ s, id, act, name = RECIPES[id].name }: { s: GameState; id: ProductId; act: Act; name?: string }) {
  const weeks = E.policyOf(s, id).stockWeeks ?? K.finishedStockWeeks;
  const cap = s.facilities.filter((f) => f.recipe === id).reduce((a, f) => a + E.capacityOf(f, s.tick + 1), 0);
  return (
    <div className="ctl">
      <span><span className="t1">{name}</span><span className="t2">in stock {qty(s.inv[id]?.qty ?? 0)} · stops at {qty(weeks * cap)} unsold</span></span>
      <button className="step" aria-label={`Hold less ${RECIPES[id].name} stock`} onClick={() => act(E.setStockWeeks(s, id, weeks - 1))}>−</button>
      <span className="v">{weeks} wk</span>
      <button className="step" aria-label={`Hold more ${RECIPES[id].name} stock`} onClick={() => act(E.setStockWeeks(s, id, weeks + 1))}>+</button>
    </div>
  );
}
/** How far a price sits above the going shelf price for its quality, and what that does to shoppers. */
function PriceRead({ id, unit, going, room = 1 }: { id: ProductId; unit: number; going: number; /** What the prestige of our best known store makes of the limit. */ room?: number }) {
  const over = unit / Math.max(1, going) - 1, hard = priceCurveOf(id).hard * room;
  if (over >= hard) return <span className="bad"> · over the +{pct(hard)} limit, nobody buys</span>;
  if (over > 0.02) return <span className="amber"> · {pct(over)} over going, limit +{pct(hard)}</span>;
  return null;
}
/** One good on our store shelves: the going price, a markup on cost, or a fixed price. Tap the value to move between them. */
function ShelfRow({ s, id, act }: { s: GameState; id: ProductId; act: Act }) {
  const p = E.policyOf(s, id), pend = p.pendingRetail;
  const fixed = pend && pend.shelfPrice !== undefined ? pend.shelfPrice : p.shelfPrice ?? null;
  const set = pend && pend.shelfMarkup !== undefined ? pend.shelfMarkup : p.shelfMarkup ?? null;
  const h = s.inv[id], off = onClearance(s, id), ours = s.facilities.filter((f) => isStore(f.recipe) && merchOf(f.recipe).includes(id)), room = ours.length ? Math.max(...ours.map((f) => priceRoom(E.prestigeOf(f)))) : 1;
  const unit = E.shelfUnitPrice(s, id);
  const cost = h && h.qty > 0 ? (h.cost * 1000) / h.qty : 0;
  const going = E.shelfGoing(s, id) * E.qualityMult(id, h?.quality ?? K.marketQuality);
  // The markup the current price works out to, which is where the steppers start from.
  const name = RECIPES[id].name;
  const waiting = pend && (pend.shelfMarkup !== undefined || pend.shelfPrice !== undefined);
  // A good we make is marked up from our own wholesale price; one we buy in, from what the stock cost us.
  const own = s.facilities.some((f) => f.recipe === id);
  const basis = own ? E.sellUnitPrice(s, id, h?.quality ?? K.marketQuality) : cost > 0 ? cost : E.priceOf(s, id);
  const basisName = own ? 'our wholesale price' : cost > 0 ? 'what the stock cost us' : 'the market price';
  // The markup the current price works out to, which is where the steppers start from.
  const markup = set ?? (basis > 0 && (own || cost > 0) ? Math.round((unit / basis - 1) * 100) / 100 : K.retailMarkupRef);
  // The price the setting on screen leads to, so a change shows its effect before it publishes.
  const target = fixed !== null ? fixed : set !== null ? Math.round(basis * (1 + set)) : Math.round(Math.max(going, cost));
  const rule = fixed !== null ? `Fixed price: stays at ${px(fixed)} whatever our cost or the market does.`
    : set !== null ? `Markup: ${basisName} ${px(basis)} + ${pct(set)} = ${px(target)}. It moves when that cost moves.`
    : `Going: matches other stores for this quality, never below cost${cost > 0 ? `. That is ${unit >= basis ? '+' : ''}${pct(unit / basis - 1)} on ${own ? 'our wholesale price' : 'cost'}` : ''}.`;
  const next = () => act(fixed !== null ? E.setShelf(s, id, { price: null, markup: null }) : set !== null ? E.setShelf(s, id, { price: unit }) : E.setShelf(s, id, { markup }));
  return (
    <div className="ctl">
      <span><span className="t1">{name}</span><span className="t2">shelf {px(unit)}{target !== unit && <span className="amber"> → {px(target)} next week</span>} · going {px(going)}{cost > 0 ? ` · cost ${px(cost)}` : ''} · sold {qty(s.flows[id]?.retail ?? 0)} · stock {qty(h?.qty ?? 0)}<PriceRead id={id} unit={unit} going={going} room={room} />{off && <span className="amber"> · {off}</span>}{waiting && target === unit && <span className="amber"> · publishes next week</span>}<span style={{ display: 'block' }}>{rule}{set !== null && going > 0 && ` That is ${target >= going ? '+' : ''}${pct(target / going - 1)} against the going price.`}</span></span></span>
      <button className="step" aria-label={`Lower ${name} shelf price`} onClick={() => act(fixed !== null ? E.setShelf(s, id, { price: fixed * 0.98 }) : E.setShelf(s, id, { markup: markup - 0.01 }))}>−</button>
      <button className="v lnk" aria-label={`${name}: switch between going price, markup and fixed price`} onClick={next}>{fixed !== null ? <>{px(fixed)}<br /><small>FIXED</small></> : set !== null ? <>{set >= 0 ? '+' : ''}{pct(set)}<br /><small>ON COST</small></> : 'GOING'}</button>
      <button className="step" aria-label={`Raise ${name} shelf price`} onClick={() => act(fixed !== null ? E.setShelf(s, id, { price: fixed * 1.02 }) : E.setShelf(s, id, { markup: markup + 0.01 }))}>+</button>
    </div>
  );
}
/** A building's upgrade slots: what is installed, what is being built or taken out, and what could go in a free slot. */
function Upgrades({ s, f, act }: { s: GameState; f: GameState['facilities'][number]; act: Act }) {
  const spend = useSpend(s, act), [taking, setTaking] = useState<(typeof FEATURE_IDS)[number] | null>(null);
  if (!f.features) return null;
  const slots = E.featureSlots(f.level), held = f.features;
  const can = FEATURE_IDS.filter((id) => E.featureFits(f.recipe, id) && !held.some((x) => x.id === id && !x.leaving));
  if (!held.length && !can.length) return null;
  const free = slots - held.length;
  const nextAt = slots < FEATURE_RULES.slotsMax ? 1 + (slots - FEATURE_RULES.slotsBase + 1) * FEATURE_RULES.levelsPerSlot : null;
  return (
    <>
      <Sec title="Upgrades" right={`${held.length} of ${slots} slot${slots === 1 ? '' : 's'} used`} />
      <div className="rows">
        {held.map((x) => (
          <Fragment key={x.id + (x.leaving ? 'x' : '')}><div className="ctl">
            <span><span className="t1">{FEATURES[x.id].name}</span><span className="t2">{x.leaving ? `Being taken out, slot free in ${x.ticksLeft} wk` : x.ticksLeft > 0 ? `Being built, works in ${x.ticksLeft} wk` : x.id === 'aiIntegration' ? `Software did ${Math.round((f.aiLive ?? 0) * 100)}% of the crew's hours last week. ${(f.aiLive ?? 0) <= 0 ? 'No seats were bought: check the Enterprise SaaS buying limits.' : ''}` : x.id === 'computerization' && (f.compLive ?? 0) <= 0 ? 'No software seats were bought last week, so admin was not reduced.' : FEATURES[x.id].blurb}</span></span>
            {!x.leaving && <button className="lnk" onClick={() => setTaking(x.id)}>remove</button>}
          </div>
          {x.ticksLeft > 0 && !x.leaving && <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--line)' }}><BuildTimer s={s} act={act} target={{ kind: 'feature', id: f.id, feature: x.id }} left={x.ticksLeft} word="Works" total={FEATURE_RULES.buildTicks} /></div>}</Fragment>
        ))}
        {can.map((id) => (
          <div className="ctl" key={id}>
            <span><span className="t1">{FEATURES[id].name} · {k(E.featureCost(s, f, id))}</span><span className="t2">{FEATURES[id].blurb} Takes {FEATURE_RULES.buildTicks} wk and adds {Math.round(costShareOf(id, f.recipe) * 100)}% to each expansion.</span></span>
            <button className="lnk" disabled={free <= 0 || f.buildTicksLeft > 0 || !!f.retool} onClick={() => spend({ title: `Add ${FEATURES[id].name}`, label: 'ADD', cost: () => E.featureCost(s, f, id), run: (credit) => E.addFeature(s, f.id, id, undefined, { credit }) })}>{free > 0 ? 'add' : 'no slot'}</button>
          </div>
        ))}
      </div>
      <div className="lbl pad">{nextAt ? `The next slot comes at level ${nextAt}.` : `A building holds at most ${FEATURE_RULES.slotsMax} upgrades.`} Removing one takes {FEATURE_RULES.buildTicks} wk and what it cost is written off.</div>
      {taking && held.some((x) => x.id === taking && !x.leaving) && (
        <AskFirst s={s} act={act} title={`Take out ${FEATURES[taking].name}`} pays="You get for it" label={() => 'TAKE IT OUT'} order={(x) => E.removeFeature(x, f.id, taking)} onClose={() => setTaking(null)}>
          <Ln label="It stops working">at once</Ln><Ln label="Its slot is free after">{FEATURE_RULES.buildTicks} weeks</Ln>
          <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>What it cost is written off. That is a loss on the books, not cash. It cannot be taken back.</p>
        </AskFirst>
      )}
    </>
  );
}
/** A good we make, sold straight to households at a markup on our wholesale price. Tap the value to turn it on or off. */
function DirectRow({ s, id, act }: { s: GameState; id: ProductId; act: Act }) {
  const p = E.policyOf(s, id), pend = p.pendingRetail;
  const on = (pend?.direct ?? p.direct) !== false && E.shipsHome(s, id);
  const markup = pend?.directMarkup ?? p.directMarkup ?? K.directMarkupDefault;
  const q = s.inv[id]?.quality ?? K.marketQuality;
  const unit = E.directUnitPrice(s, id, q, s.facilities.find((f) => f.recipe === id)?.city ?? 0);
  const going = E.shelfGoing(s, id) * E.qualityMult(id, q);
  const name = RECIPES[id].name;
  return (
    <div className="ctl">
      <span><span className="t1">{name}</span><span className="t2">{on ? <>direct {px(unit)} · wholesale {px(E.sellUnitPrice(s, id, q))} · going shelf {px(going)} · sold direct {qty(s.lastLocal?.[`d:${id}`] ?? 0)}<PriceRead id={id} unit={unit} going={going} /></> : 'sold to companies only'}{pend && <span className="amber"> · publishes next week</span>}</span></span>
      <button className="step" disabled={!on} aria-label={`Lower ${name} direct markup`} onClick={() => act(E.setDirect(s, id, { markup: markup - 0.01 }))}>−</button>
      <button className="v lnk" aria-label={`${name}: turn direct sales ${on ? 'off' : 'on'}`} onClick={() => act(E.setDirect(s, id, { on: !on }))}>{on ? `+${pct(markup)}` : 'OFF'}</button>
      <button className="step" disabled={!on} aria-label={`Raise ${name} direct markup`} onClick={() => act(E.setDirect(s, id, { markup: markup + 0.01 }))}>+</button>
    </div>
  );
}
/** Ad campaigns bought for one good each week. */
function AdRow({ s, id, act }: { s: GameState; id: ProductId; act: Act }) {
  const budget = E.policyOf(s, id).adBudget ?? 0;
  const name = RECIPES[id].name;
  return (
    <div className="ctl">
      <span><span className="t1">{name}</span><span className="t2">remembered {k(s.brand?.[id] ?? 0)} · our foot traffic +{pct(E.brandLiftOf(s, id))} · share of the need +{pct(s.adLift?.[id] ?? 0, 1)}</span></span>
      <button className="step" disabled={budget <= 0} aria-label={`Less marketing for ${name}`} onClick={() => act(E.setMarketing(s, id, budget - 250_00))}>−</button>
      <span className="v">{usd(budget)}/wk</span>
      <button className="step" aria-label={`More marketing for ${name}`} onClick={() => act(E.setMarketing(s, id, budget + 250_00))}>+</button>
    </div>
  );
}
function Prices({ s, act }: { s: GameState; act: Act }) {
  const built = [...new Set(s.facilities.map((f) => f.recipe))];
  const outputs = built.filter((id) => !isStore(id) && !isLab(id));
  const stores = built.filter((id) => isStore(id));
  const shelf = [...new Set(stores.flatMap((id) => merchOf(id)))];
  const direct = outputs.filter((id) => isConsumerProduct(id) && RECIPES[id].storable);
  const ads = [...new Set([...shelf, ...direct])];
  return (
    <>
      <Sec title="Ask vs market" right="prices publish next week" />
      <div className="rows">{outputs.length === 0 && <div className="pad sub">Nothing made for sale yet.</div>}{outputs.map((id) => <Fragment key={id}><AskStepper s={s} id={id} act={act} /><details className="lim"><summary>Past sales by price · {RECIPES[id].name}</summary><SalesByPrice s={s} id={id} /></details></Fragment>)}</div>
      {outputs.length > 0 && <div className="lbl" style={{ padding: '6px 12px' }}>Unit cost is last week's direct cost per unit made: inputs at market price, wages, upkeep, depreciation and property tax. Admin overhead, interest and income tax are not in it.</div>}
      {stores.length > 0 && <>
        <Sec title="Store shelves" right="going price, markup or fixed price" />
        <div className="rows">
          {stores.map((id) => { const cap = s.facilities.filter((f) => f.recipe === id).reduce((a, f) => a + E.capacityOf(f, s.tick + 1), 0); const fl = s.flows[id]; return <div className="kv" style={{ padding: '7px 12px' }} key={id}><span>{RECIPES[id].name}<br /><span className="tag muted">{pct(cap > 0 ? (fl?.sold ?? 0) / cap : 0)} of shelf space used</span></span><span style={{ textAlign: 'right' }}>sales {k(fl?.revenue ?? 0)}<br /><span className="tag muted">margin {k(fl?.norm ?? 0)}</span></span></div>; })}
          {shelf.map((id) => <ShelfRow key={id} s={s} id={id} act={act} />)}
        </div>
        <p className="sub pad" style={{ paddingBottom: 0 }}>Three ways to price a shelf. GOING follows other stores. Press − or + to switch to a markup on what the goods cost us: the percentage shown is always price over cost, and it starts at whatever the going price works out to, so the price does not jump. Tap the value to cycle to a fixed price and back to GOING. Changes publish next week; the amber arrow shows where the price is heading.</p>
        <p className="sub pad">A store buys these goods from any maker (set the most you will pay and the lowest Q under STOCK) and resells them. Shoppers compare the price with the going price for that quality, and the better off they are, the more the quality counts. Foot traffic comes from shelf space, store quality and marketing. Above each product's limit nothing sells. A store follows the going price until you set a markup on cost or a fixed price: tap a value to move between the three.</p>
      </>}
      {direct.length > 0 && <>
        <Sec title="Direct to households" right="markup on our wholesale price" />
        <div className="rows">{direct.map((id) => <DirectRow key={id} s={s} id={id} act={act} />)}</div>
        <p className="sub pad">Selling direct costs {pct(K.directHandlingShare)} of the sale in order handling, returns and service, plus parcels at {k(K.parcelFeePerM3Cents)} a m³ and {K.parcelHoursPerM3} work hours a m³, plus freight. A store reaches the same shopper for less, so price direct well above wholesale or leave it to the stores. Tap a value to turn direct sales on or off.</p>
      </>}
      {ads.length > 0 && <>
        <Sec title="Marketing" right="spend a week on ad campaigns" />
        <div className="rows">{ads.map((id) => <AdRow key={id} s={s} id={id} act={act} />)}</div>
        <p className="sub pad">Campaigns are bought each week and remembered for a while, fading {pct(K.brandDecay)} a week. They pull shoppers to us for that good, and every seller's campaigns together raise how much of the household need the good fills.</p>
      </>}
      {outputs.some((id) => RECIPES[id].storable) && <>
        <Sec title="Unsold stock to hold" right="production stops at the limit" />
        <div className="rows">{outputs.filter((id) => RECIPES[id].storable).map((id) => <StockStepper key={id} s={s} id={id} act={act} />)}</div>
      </>}
    </>
  );
}
const price2 = (c: number) => '$' + (c / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** The name of what buys an input: a product, or for a lab the building, as its research is no good. */
const userName = (id: ProductId): string => (isLab(id) ? RECIPES[id].facilityName : RECIPES[id].name);
/** One building type's buying rules: how many weeks of inputs to hold, and each input's max price and min Q. */
function BuyRules({ s, id, act }: { s: GameState; id: ProductId; act: Act }) {
  const [open, setOpen] = useState<ProductId | null>(null);
  // A store also buys the goods it resells; they take the same price and Q limits as any input.
  const inputs = [...tunedRecipes()[id].inputs.filter((x) => !x.optional || s.facilities.some((f) => f.recipe === id && E.usesInput(f, x))), ...(isStore(id) ? merchOf(id).map((g) => ({ productId: g })) : [])];
  const weeks = E.parWeeksOf(s, id), byTarget = E.holdsByTarget(id);
  const stored = inputs.some((x) => RECIPES[x.productId].storable);
  return (
    <div className="rows">
      <div className="ctl">
        <span><span className="t1">{userName(id)}</span><span className="t2">{stored && byTarget ? 'supplies are held to stock targets' : stored ? 'input par · weeks of supply kept on hand' : 'inputs are bought as they are used'}</span></span>
        {stored && byTarget ? <button className="btn sm" style={{ gridColumn: '2 / -1', justifySelf: 'end' }} aria-label={`Stock targets for ${userName(id)}`} onClick={toTargets}>TARGETS</button> : stored ? <>
          <button className="step" aria-label={`Lower input par for ${userName(id)}`} onClick={() => act(E.setParWeeks(s, id, weeks - 1))}>−</button>
          <span className="v">{weeks} wk</span>
          <button className="step" aria-label={`Raise input par for ${userName(id)}`} onClick={() => act(E.setParWeeks(s, id, weeks + 1))}>+</button>
        </> : <><span /><span /><span /></>}
      </div>
      {inputs.map((x) => {
        const inp = x.productId, lim = E.buyLimitOf(s, id, inp), floor = E.isShelfGood(id, inp) ? E.clearanceLine(s, id) : undefined, own = s.buyLimits?.[`${id}:${inp}`] ?? {};
        const offers = E.inputOffers(s, inp, E.mainCity(s, id)), ok = offers.filter((o) => E.offerPasses(inp, o, lim));
        return (
          <button key={inp} className="xrow" onClick={() => setOpen(inp)} aria-label={`Price and quality limits for ${RECIPES[inp].name}`}>
            <Badge role="CPO" />
            <span style={{ minWidth: 0 }}><span className="t">{RECIPES[inp].name}</span><span className="n">max {own.maxPrice === undefined ? 'any price' : price2(own.maxPrice)} · min {own.minQ === undefined ? 'any Q' : `Q${own.minQ}`}{floor !== undefined && floor > (own.minQ ?? 0) && <span className="amber"> · {floorWords(floor, own.minQ)}</span>}</span></span>
            <span className={'mono ' + (ok.length ? '' : 'bad')} style={{ fontSize: 12, fontWeight: 600, textAlign: 'right' }}>{ok.length}/{offers.length}<span className="muted" style={{ display: 'block', fontSize: 10, fontWeight: 400 }}>in reach</span></span>
            <Chev />
          </button>
        );
      })}
      {open && <BuyCard s={s} id={id} inp={open} act={act} onClose={() => setOpen(null)} />}
    </div>
  );
}
/** The buying card for one input of one building type: the CPO's read, the offers, and the limits set against them. */
function BuyCard({ s, id, inp, act, onClose }: { s: GameState; id: ProductId; inp: ProductId; act: Act; onClose: () => void }) {
  // Our own limits are what is set here; a store's clearance line can stand over the lowest quality.
  const lim = s.buyLimits?.[`${id}:${inp}`] ?? {}, both = E.buyLimitOf(s, id, inp), floor = E.isShelfGood(id, inp) ? E.clearanceLine(s, id) : undefined;
  // Goods are delivered to the city where we run most of this building type; the buyer pays the freight.
  const dest = E.mainCity(s, id);
  const offers = E.inputOffers(s, inp, dest);
  const landed = (o: E.InputOffer) => o.unit + o.freight;
  const pass = (o: E.InputOffer) => E.offerPasses(inp, o, both);
  const ok = offers.filter(pass);
  const graded = RECIPES[inp].qualityModel !== 'QUALITYLESS_CAPACITY';
  const step = Math.max(1, Math.round(RECIPES[inp].referenceUnitPriceCents * 0.02));
  const weeks = E.parWeeksOf(s, id);
  const need = E.holdsByTarget(id) ? E.weeklyRoom(s, id, inp) : Math.round((E.parParts(s, s.tick + 1).get(inp)?.get(id) ?? 0) / Math.max(1, weeks));
  const open = (o: E.InputOffer) => o.kind === 'import';
  // What the order would take, best value first, and the dearest price among those offers.
  const fill = (list: E.InputOffer[]) => { let left = need, top = 0, cost = 0, n = 0; for (const o of list) { if (left <= 0) break; const q = Math.min(left, o.left); left -= q; cost += (q / 1000) * landed(o); top = Math.max(top, landed(o)); n++; } return { short: left, top, cost, n }; };
  const now = fill(ok), all = fill(offers);
  const vol = ok.filter((o) => !open(o)).reduce((a, o) => a + o.left, 0);
  const avg = vol > 0 ? ok.filter((o) => !open(o)).reduce((a, o) => a + o.left * landed(o), 0) / vol : ok[0] ? landed(ok[0]) : 0;
  const minQ = ok.length ? Math.min(...ok.map((o) => o.quality)) : 0;
  const suggested = Math.ceil((all.top * 1.02) / step) * step;
  const read = need === 0 ? 'This building is not running yet, so nothing is being bought.'
    : ok.length === 0 ? `Nothing on offer passes these limits. ${userName(id)} will run short of ${RECIPES[inp].name}.`
    : now.short > 0 ? `The offers in reach cover only ${pct(1 - now.short / need)} of the ${qty(need)} we need each week. ${userName(id)} will run short.`
    : `The ${now.n} best offer${now.n === 1 ? '' : 's'} in reach cover${now.n === 1 ? 's' : ''} the ${qty(need)} we need each week, for about ${usd(now.cost)}.`;
  const why = lim.maxPrice === undefined && lim.minQ === undefined && floor === undefined
    ? `No limits are set, so we take the best value for the quality. A max price of ${price2(suggested)} would still cover a normal week and stop us paying more if prices jump.`
    : now.short > 0 || ok.length === 0 ? `Raise the max price to ${price2(suggested)}${lim.minQ !== undefined ? ' or lower the min Q' : ''} to cover a normal week.`
    : 'These limits leave enough in reach. We buy the best value for the quality first.';
  return (
    <Sheet title={`Buying · ${RECIPES[inp].name}`} onClose={onClose}>
      <div className="sub" style={{ fontSize: 12, marginBottom: 8 }}>for {userName(id)} · need {qty(need)} a week</div>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 6 }}><Badge role="CPO" /><span style={{ fontSize: 13, fontWeight: 600 }} className={now.short > 0 && need > 0 ? 'amber' : ''}>{read}</span></div>
      <p className="sub" style={{ fontSize: 12.5, margin: '0 0 10px' }}>{why}</p>
      <p className="sub" style={{ fontSize: 12, margin: '0 0 6px' }}>Delivered to {cityName(s, dest)}. We pay the freight from where each seller makes it, so a nearer seller can beat a cheaper one. Limits apply to the delivered price.</p>
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">Offer</th><th scope="col">Qty</th>{graded && <th scope="col">Q</th>}<th scope="col">Delivered</th></tr></thead>
        <tbody>
          {offers.map((o, n) => {
            const out = lim.maxPrice !== undefined && landed(o) > lim.maxPrice ? 'over max' : !pass(o) ? 'under min Q' : '';
            return <tr key={n} className={out ? '' : 'sel'} style={out ? { opacity: 0.5 } : undefined}><th scope="row">{o.from}{o.city !== undefined && <span className="muted" style={{ fontWeight: 400 }}> · {cityName(s, o.city)}</span>}{out && <span className="bad" style={{ fontWeight: 400 }}> · {out}</span>}</th><td>{open(o) ? 'open' : qty(o.left)}</td>{graded && <td>{o.quality.toFixed(0)}</td>}<td>{price2(landed(o))}{o.freight > 0 && <span className="muted" style={{ display: 'block', fontSize: 10 }}>{price2(o.unit)} + {price2(o.freight)} frt</span>}</td></tr>;
          })}
          <tr><th scope="row" style={{ fontWeight: 600 }}>Offers avl at {lim.maxPrice === undefined ? 'any price' : price2(lim.maxPrice)}</th><td style={{ fontWeight: 600 }}>{ok.some(open) ? 'open' : qty(vol)}</td>{graded && <td style={{ fontWeight: 600 }}>{ok.length ? `≥${minQ.toFixed(0)}` : '–'}</td>}<td style={{ fontWeight: 600 }}>{ok.length ? price2(avg) : '–'}</td></tr>
        </tbody>
      </table></div>
      <div className="rows" style={{ marginTop: 8 }}>
        <div className="ctl">
          <span><span className="t1">Max price</span><span className="t2">skip any offer above this</span></span>
          <button className="step" aria-label="Lower max price" onClick={() => act(E.setBuyLimit(s, id, inp, { maxPrice: (lim.maxPrice ?? suggested + step) - step }))}>−</button>
          <span className="v">{lim.maxPrice === undefined ? 'any' : price2(lim.maxPrice)}</span>
          <button className="step" aria-label="Raise max price" onClick={() => act(E.setBuyLimit(s, id, inp, { maxPrice: (lim.maxPrice ?? suggested - step) + step }))}>+</button>
        </div>
        {graded && <div className="ctl">
          <span><span className="t1">Min Q</span><span className="t2">skip any offer below this{floor !== undefined && floor > (lim.minQ ?? 0) && <span className="amber" data-help="clearance-floor"> · {floorWords(floor, lim.minQ)}</span>}</span></span>
          <button className="step" aria-label="Lower min Q" onClick={() => act(E.setBuyLimit(s, id, inp, { minQ: (lim.minQ ?? 0) - 5 }))}>−</button>
          <span className="v">{lim.minQ === undefined ? 'any' : `Q${lim.minQ}`}</span>
          <button className="step" aria-label="Raise min Q" onClick={() => act(E.setBuyLimit(s, id, inp, { minQ: (lim.minQ ?? 0) + 5 }))}>+</button>
        </div>}
      </div>
      {lim.maxPrice !== undefined && need > 0 && <p className="sub" style={{ fontSize: 12.5, margin: '8px 0 0' }}>Maximum cost for {qty(need)} at {price2(lim.maxPrice)}: <b>{usd((need / 1000) * lim.maxPrice)}</b> a week</p>}
      <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
        <button className="btn pri" style={{ flex: 1 }} onClick={() => act(E.setBuyLimit(s, id, inp, { maxPrice: suggested }))}>USE {price2(suggested)}</button>
        <button className="btn" style={{ flex: 1 }} onClick={() => act(E.setBuyLimit(s, id, inp, { maxPrice: null, minQ: null }))}>CLEAR LIMITS</button>
      </div>
    </Sheet>
  );
}
function Stock({ s, act }: { s: GameState; act: Act }) {
  const ids = (Object.keys(s.inv) as ProductId[]).filter((id) => s.inv[id]!.qty > 0), buyers = [...new Set(s.facilities.map((f) => f.recipe))].filter((id) => tunedRecipes()[id].inputs.some((x) => !x.optional)), [listed, setListed] = useState<ListedAsk | null>(null);
  return (
    <>
      <StockTargets s={s} act={act} />
      <Sec title="Warehouse" right={`value ${k(s.ledger.inventory - (s.usedMachines ?? []).reduce((a, x) => a + x.cost, 0))}`} />
      {ids.length > 0 && <div className="tw"><table className="t">
        <thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Q</th><th scope="col">Cost</th></tr></thead>
        <tbody>{ids.map((id) => <tr key={id}><th scope="row">{RECIPES[id].name}<span className="muted" style={{ display: 'block', fontSize: 10, fontWeight: 400 }}>{(s.invAt?.[id] ?? []).map((n, city) => (n > 0 ? `${cityName(s, city)} ${qty(n)}` : '')).filter(Boolean).join(' · ')}</span></th><td>{qty(s.inv[id]!.qty)}</td><td>{s.inv[id]!.quality.toFixed(0)}</td><td>{k(s.inv[id]!.cost)}</td></tr>)}</tbody>
      </table></div>}
      {ids.length === 0 && <div className="pad sub">{s.facilities.length ? 'Empty.' : 'Stock appears here once a building is open.'}</div>}
      <ListedMachines s={s} ask={setListed} />
      {listed && <ListedWindow s={s} act={act} ask={listed} onClose={() => setListed(null)} />}
      <Sec title="Buying" right="CPO · how much, at what price and Q" />
      {buyers.map((id) => <BuyRules key={id} s={s} id={id} act={act} />)}
      {buyers.length > 0 ? <p className="sub pad">Tap an input to see who is offering it and set the most you will pay and the lowest Q you will take.</p> : <div className="pad sub">Nothing is bought until there is a building that needs it.</div>}
    </>
  );
}

/** The building's output curve against Employees, with today's staffing marked. */
function StaffCurve({ recipe, staff }: { recipe: ProductId; staff: number }) {
  const W = 366, H = 64, max = K.staffMaxPct;
  let top = 0;
  for (let x = 0; x <= max; x += 5) top = Math.max(top, E.staffOutputFactor(recipe, x));
  const X = (pc: number) => (pc / max) * W, Y = (o: number) => H - 6 - (o / top) * (H - 14);
  let d = '';
  for (let x = 0; x <= max; x += 5) d += `${x ? 'L' : 'M'}${X(x).toFixed(1)},${Y(E.staffOutputFactor(recipe, x)).toFixed(1)}`;
  return (
    <div style={{ padding: '4px 12px 8px', borderBottom: '1px solid var(--line)' }}>
      <svg viewBox={`0 0 ${W} ${H}`} width="100%" role="img" aria-label={`Output against Employees. Now at ${staff}% of the normal crew, giving ${pct(E.staffOutputFactor(recipe, staff))} of normal output.`}>
        <line x1={X(100)} x2={X(100)} y1="4" y2={H - 6} stroke="var(--line)" strokeDasharray="3 3" />
        <line x1="0" x2={W} y1={H - 6} y2={H - 6} stroke="var(--line)" />
        <path d={d} fill="none" stroke="var(--muted)" strokeWidth="1.5" />
        <circle cx={X(staff)} cy={Y(E.staffOutputFactor(recipe, staff))} r="4" fill="var(--amber)" />
        <text x={X(100) + 4} y="12" fill="var(--muted)" fontSize="9" fontFamily="var(--mono)">NORMAL</text>
      </svg>
      <div className="lbl" style={{ display: 'flex', justifyContent: 'space-between' }}><span>0</span><span>Output vs Employees</span><span>{(max / 100).toFixed(1)}× normal</span></div>
    </div>
  );
}
/** What one unit costs to make at today's bids and this building's crew, before overhead and capital costs. */
function UnitCost({ s, f }: { s: GameState; f: Facility }) {
  const t = tunedRecipes()[f.recipe], def = RECIPES[f.recipe];
  const units = E.capacityOf(f, s.tick + 1) / 1000;
  const rows = t.inputs.filter((i) => E.usesInput(f, i)).map((i) => ({ id: i.productId, per: i.qty, bid: E.buyUnitPrice(s, i.productId), cost: i.qty * E.buyUnitPrice(s, i.productId) }));
  const materials = rows.reduce((a, r) => a + r.cost, 0);
  const wages = E.weeklyWages(f), hours = E.weeklyHours(f);
  const labor = units > 0 ? wages / units : 0;
  const royalty = E.researchLately(s, f.recipe).royalty;
  const total = materials + royalty + labor;
  const price = E.sellUnitPrice(s, f.recipe, f.lastQuality || K.marketQuality);
  const num = (x: number) => (x >= 100 ? x.toFixed(1) : x >= 1 ? x.toFixed(2) : x.toFixed(3));
  return (
    <>
      <Sec title="Variable cost per unit" right="at today's bids and crew" />
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">Item</th><th scope="col">Per unit</th><th scope="col">Bid</th><th scope="col">Cost</th></tr></thead>
        <tbody>
          {rows.map((r) => <tr key={r.id}><th scope="row">{RECIPES[r.id].name}</th><td>{num(r.per)}</td><td>{px(r.bid)}</td><td>{px(Math.round(r.cost))}</td></tr>)}
          <tr className="b"><th scope="row">Inputs</th><td /><td /><td>{px(Math.round(materials))}</td></tr>
          {royalty > 0 && <tr><th scope="row">Royalties</th><td /><td /><td>{px(Math.round(royalty))}</td></tr>}
          <tr><th scope="row">Labor</th><td>{units > 0 ? `${num(hours / units)} h` : 'n/a'}</td><td>{hours > 0 ? `${px(Math.round(wages / hours))}/h` : 'n/a'}</td><td>{units > 0 ? px(Math.round(labor)) : 'n/a'}</td></tr>
          <tr className="b"><th scope="row">Variable cost</th><td /><td /><td>{units > 0 ? px(Math.round(total)) : 'n/a'}</td></tr>
          <tr><th scope="row" className="good">{def.name} · our price</th><td /><td /><td>{px(price)}</td></tr>
          <tr className="b"><th scope="row">Left per unit</th><td /><td className={price >= total ? 'good' : 'bad'}>{units > 0 ? pct((price - total) / price) : ''}</td><td className={price >= total ? 'good' : 'bad'}>{units > 0 ? px(Math.round(price - total)) : 'n/a'}</td></tr>
        </tbody>
      </table></div>
      <div className="lbl" style={{ padding: '6px 12px' }}>Labor is this crew's weekly pay spread over the {num(units)} units it can make a week, so it rises per unit when the building runs below full. Upkeep, depreciation, property tax, admin and SG&A are not included.</div>
    </>
  );
}
function FacilityScreen({ s, f, act, back }: { s: GameState; f: Facility; act: Act; back: () => void }) {
  const def = RECIPES[f.recipe], t = tunedRecipes()[f.recipe], spend = useSpend(s, act);
  const staff = E.staffPctOf(f), normal = E.crewOf(f), auto = E.automationOf(f);
  const emp = (normal * staff) / 100, hrs = emp * K.hoursPerEmployeeWeek;
  // A building that holds no machine yet hires nobody, whatever its crew is set to. It says so rather than showing 0 Employees.
  const waits = !f.retool && !!f.machines && !f.machines.some((m) => m.n > 0), WAITS = 'Nobody is hired until it holds machines. Set how many under Machines; its crew setting counts from then.';
  const waiting = <div className="ctl"><span><span className="t1">Employees</span><span className="t2">{WAITS}</span></span><span className="v amber" style={{ gridColumn: '2 / -1', fontSize: 12, textAlign: 'right' }}>waiting for machines</span></div>;
  const life = E.machineLifeHours(f.recipe, f.level);
  const outNow = E.staffOutputFactor(f.recipe, staff);
  const pay = (pc: number) => E.estimate(s, f.recipe, f.level, pc, false, auto, f.city ?? 0, undefined, { dedicated: E.featureLive(f, 'dedicatedLine'), premium: f.useOptional }).pretax;
  const lab = isLab(f.recipe), studied = f.researching ?? null;
  const hint = lab ? 'a larger crew adds more research and costs more' : pay(staff + 10) > pay(staff) ? 'more would pay at full sales' : pay(staff - 10) > pay(staff) ? 'fewer would pay better' : 'about right at full sales';
  const ex = s.exceptions.find((x) => x.facilityId === f.id);
  const [edit, setEdit] = useState<ProductId | 'out' | null>(null);
  const [mach, setMach] = useState(false), [listed, setListed] = useState<ListedAsk | null>(null);
  /** What is asked about before it is sold: a machine, or the building. `part`: that many of a block. */
  const [selling, setSelling] = useState<'machine' | { part?: number } | null>(null);
  const pendingAsk = E.policyOf(s, f.recipe).pendingAskOffset;
  const tap = (v: ProductId | 'out') => ({ role: 'button', tabIndex: 0, style: { cursor: 'pointer' }, onClick: () => setEdit(v), onKeyDown: (e: { key: string }) => { if (e.key === 'Enter') setEdit(v); } });
  const per = sitePeriod(s, 4);
  const r = E.siteResult(s, f, per.from, per.to);
  const stances = ['budget', 'standard', 'elite'] as const;
  const si = stances.indexOf(f.stance);
  const needs = E.weeklyNeeds(s, s.tick + 1);
  // Closed while it changes over: what the closure holds still is off, and the page says why.
  const shut = !!f.retool, off = f.retool ? { to: RECIPES[f.retool.to].name, left: f.retool.left, level: f.retool.level === f.level ? undefined : f.retool.level } : null;
  const [changing, setChanging] = useState(false);
  return (
    <div className={'body' + (lab ? ' lab' : '')}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderBottom: '1px solid var(--line)' }}>
        <button className="step" style={{ border: 0, background: 'transparent' }} aria-label="Back to sites" onClick={back}><Chev dir="l" /></button>
        <span style={{ minWidth: 0 }}><span className="lbl" style={{ display: 'block' }}>OPS › SITES › {lab ? def.facilityName : def.name} · {cityName(s, f.city)}</span><span style={{ fontSize: 15, fontWeight: 600 }}>{def.facilityName} L{f.level}{E.countOf(f) > 1 ? ` × ${E.countOf(f).toLocaleString()}` : '' /* capital-markets: */}</span></span>
      </div>
      {f.buildTicksLeft > 0 && <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)' }}><BuildTimer s={s} act={act} target={{ kind: 'building', id: f.id }} left={f.buildTicksLeft} {...worksOf(f)} /></div>}
      {off && <RetoolBanner {...off} />}
      {ex && <div className="banner"><span><span className="lbl bad" style={{ fontWeight: 600 }}>Exception </span>{ex.note}</span></div>}
      {ex && /machines$/.test(ex.text) && f.machines && (() => {
        const norm = E.normalMachines(f.recipe, f.level) * E.countOf(f), want = f.machineWant ?? 0, quote = E.machineQuote(s, f);
        return (
          <>
            <Sec title="Fix it here" right="buys next week" />
            <div className="rows">
              <div className="ctl"><span><span className="t1">Machines to hold</span><span className="t2">holds {Math.round(E.machineCount(f) * 10) / 10} · {norm} carry a normal crew</span>{quote ? <span className="cost">each costs ${k(quote.cost)} · Q{quote.quality.toFixed(0)}</span> : <span className="cost">no machine on offer within this building's target quality and max price, set below</span>}</span>
                <button className="step" aria-label="Hold fewer machines" disabled={want <= 0} onClick={() => act(E.setMachineWant(s, f.id, want - 1))}>−</button><span className="v">{want}</span>
                <button className="step" aria-label="Hold more machines" disabled={want >= E.machineRoom(f)} onClick={() => act(E.setMachineWant(s, f.id, want + 1))}>+</button></div>
              {want < norm && <div className="pad" style={{ paddingTop: 0 }}><button className="lnk" onClick={() => act(E.setMachineWant(s, f.id, norm))}>set to the normal {norm}</button></div>}
            </div>
          </>
        );
      })()}
      {ex && ex.role === 'CMO' && ex.text.includes('weak demand') && (
        <>
          <Sec title="Fix it here" right="applies next week" />
          <div className="rows">
            <AskStepper s={s} id={f.recipe} act={act} q={f.lastQuality} />
            {waits ? waiting : <div className="ctl"><span><span className="t1">Employees</span><span className="t2">running at {pct(f.lastUtil)} · a smaller crew costs less while sales are short</span></span>
              <button className="step" aria-label="Fewer Employees" disabled={shut} onClick={() => act(E.configure(s, f.id, { staffPct: staff - 10 }))}>−</button><span className="v">{emp.toFixed(1)}</span>
              <button className="step" aria-label="More Employees" disabled={shut} onClick={() => act(E.configure(s, f.id, { staffPct: staff + 10 }))}>+</button></div>}
          </div>
        </>
      )}
      <div className="kpis">
        <Kpi label="Util" value={f.buildTicksLeft || shut ? '—' : pct(f.lastUtil)} sub={f.buildTicksLeft ? `building ${f.buildTicksLeft}w` : off ? 'retooling' : f.paused ? 'paused' : undefined} tone="amber" />
        {E.usesMachines(f.recipe) ? <Kpi label="Machines" value={E.machineCount(f) > 0 ? `Q${(f.machineQ ?? K.marketQuality).toFixed(0)}` : 'none'} sub={`upkeep ${pct(f.maintFloor)}`} /> : <Kpi label="Soil" value={pct(E.soilOf(f))} sub={`found at ${pct(f.site)}`} />}
        {lab ? <Kpi label="Research" value={studied ? String(E.researchQuality(s, studied)) : '—'} sub={studied ? 'of 100' : 'no product'} tone={studied ? undefined : 'amber'} /> : <Kpi label="Q out" value={f.lastQuality ? f.lastQuality.toFixed(0) : '—'} sub={`${E.isCrop(f.recipe) ? 'soil' : E.isExtraction(f.recipe) ? 'grade' : 'site'} ${pct(E.siteGrade(f))}`} />}
        <Kpi label="Employees" value={E.headcount(f).toFixed(1)} sub={`${E.weeklyHours(f).toFixed(0)} h/wk`} />
      </div>
      {lab ? <><Sec title={per.label === 'to date' ? 'Cost to date' : 'Cost last month'} right={per.label} />
      <div className="kpis">
        <Kpi label="Wages" value={k(r.wages)} /><Kpi label="Supplies" value={k(r.materials)} />
        <Kpi label="Other" value={k(r.directCost - r.wages - r.materials)} sub="upkeep etc." /><Kpi label="In all" value={k(r.directCost)} />
      </div></> : <><Sec title={per.label === 'to date' ? 'Results to date' : 'Last month'} right={`${per.label} · output at market price`} />
      <div className="kpis">
        <Kpi label="Output val" value={k(r.output)} />
        <Kpi label="Direct cost" value={k(-r.directCost)} />
        <Kpi label="Contrib" value={k(r.contribution)} tone={r.contribution < 0 ? 'bad' : 'good'} />
        <Kpi label="Margin" value={pct(r.margin, 1)} />
      </div></>}
      {lab && <LabPart s={s} f={f} act={act} off={shut} />}
      <StorePart s={s} f={f} act={act} off={shut} />
      <Sec title="Controls" right="apply next week" />
      {off && <RetoolOff {...off} />}
      <div className="rows">
        {waits ? waiting : <div className="ctl"><span><span className="t1">Employees</span><span className="t2">{!lab && <>{(E.siteHoursPerUnit(f) / (f.laborValue ?? 1)).toFixed(1)} h per unit{(f.laborValue ?? 1) < 0.995 ? ` (over cap, normally ${E.siteHoursPerUnit(f).toFixed(1)})` : ""} · </>}normal {normal.toFixed(1)} ({(normal * K.hoursPerEmployeeWeek).toFixed(0)} h) · {(E.floorAreaM2(f.recipe, f.level) * E.countOf(f)).toFixed(1)} m² floor has room for {E.maxEmployees(f).toFixed(1)} ({E.maxWeeklyHours(f).toFixed(0)} h) · {hint}</span></span>
          <button className="step" aria-label="Fewer Employees" disabled={shut} onClick={() => act(E.configure(s, f.id, { staffPct: staff - 10 }))}>−</button><span className="v" style={{ lineHeight: 1.25 }}>{emp.toFixed(1)}<br /><span className="muted" style={{ fontSize: 10.5, fontWeight: 400 }}>{hrs.toFixed(0)} h/wk</span></span>
          <button className="step" aria-label="More Employees" disabled={shut} onClick={() => act(E.configure(s, f.id, { staffPct: staff + 10 }))}>+</button></div>}
        <StaffCurve recipe={f.recipe} staff={staff} />
        <div className="ctl"><span><span className="t1">Automation</span><span className="t2">each level cuts {lab ? 'the hours its work takes' : 'hours per unit'} {pct(K.automationHoursCut)}{auto >= K.automationMaxLevel && ' · maxed'}</span>{auto < K.automationMaxLevel && <span className="cost">+ costs ${k(E.automationCost(f.recipe, f.level))}</span>}</span>
          <span /><span className="v">{auto} of {K.automationMaxLevel}</span>
          <button className="step" aria-label="Add automation" disabled={auto >= K.automationMaxLevel || f.buildTicksLeft > 0 || shut} onClick={() => spend({ title: `Automate the ${def.facilityName}`, label: 'AUTOMATE', cost: () => E.automationCost(f.recipe, f.level), run: (credit) => E.automate(s, f.id, { credit }) })}>+</button></div>
        {E.usesMachines(f.recipe) && (() => {
          const oem = RECIPES[f.recipe].maintenanceOemId, quote = E.machineQuote(s, f);
          const working = E.workingMachines(f), all = E.machineCount(f), carry = E.machineHoursCap(f);
          const norm = E.normalMachines(f.recipe, f.level) * E.countOf(f), want = f.machineWant ?? Math.round(all), groups = f.machines ?? [];
          const fmtN = (n: number) => (Math.abs(n - Math.round(n)) < 0.05 ? String(Math.round(n)) : n.toFixed(1));
          const below = E.replaceBelowOf(f), weakest = groups.filter((m) => m.n > 0).sort((a, b) => a.q - b.q)[0];
          const mq = f.machineQ ?? K.marketQuality, pstep = Math.max(1, Math.round(RECIPES[oem].referenceUnitPriceCents * 0.02));
          const fresh = E.machineQuote(s, f, false), offers = E.inputOffers(s, oem, f.city ?? 0, f), ok = offers.filter((o) => E.offerPasses(oem, o, E.machineLimits(f)));
          const cheapest = offers.length ? Math.min(...offers.map((o) => o.unit + o.freight)) : RECIPES[oem].referenceUnitPriceCents;
          return (
            <>
              <div className="ctl" role="button" tabIndex={0} style={{ cursor: 'pointer' }} aria-label="Manage machines" onClick={() => setMach(true)} onKeyDown={(e) => { if (e.key === 'Enter') setMach(true); }}>
                <span><span className="t1">Machines · {RECIPES[oem].name} <span className="amber">›</span></span><span className="t2">{all < 0.01 ? <span className="bad">none yet: this building makes nothing until it holds machines · </span> : working < all - 0.05 ? <span className="bad">{(all - working).toFixed(1)} broken · </span> : ''}holds {fmtN(all)} of {want}{all >= 0.01 ? ` · Q${mq.toFixed(0)} on average` : ''} · carry {carry.toFixed(0)} h a week{hrs > carry + 0.5 ? <span className="amber"> · {(hrs - carry).toFixed(0)} h of our crew have no machine</span> : ''}{weakest && weakest.q < below ? <span className="amber"> · {fmtN(groups.filter((m) => m.q < below).reduce((a, m) => a + m.n, 0))} due for replacement</span> : ''}</span>{want > all + 0.01 ? (quote ? <span className="cost">buys {fmtN(want - all)} next week · about ${k(quote.cost * (want - all))} · Q{quote.quality.toFixed(0)}</span> : <span className="cost">no machine on offer within the buying limits</span>) : null}</span>
                <span /><span className="v">{fmtN(all)} of {want}</span><span /></div>
              {mach && selling !== 'machine' && !listed && (
                <Sheet title={`Machines · ${RECIPES[oem].name}`} onClose={() => setMach(false)}>
                  <div className="lbl" style={{ padding: '10px 0 4px' }}>Holding</div>
                  <div className="rows">
              <div className="ctl"><span><span className="t1">Machines to hold</span><span className="t2">{norm} carry a normal crew · room for {E.machineRoom(f)} · working machines carry {carry.toFixed(0)} h a week{hrs > carry + 0.5 ? <span className="amber"> · {(hrs - carry).toFixed(0)} h of our crew have no machine</span> : ''}</span>{want > all + 0.01 ? (quote ? <span className="cost">buys {fmtN(want - all)} next week · about ${k(quote.cost * (want - all))} · Q{quote.quality.toFixed(0)}</span> : <span className="cost">no machine on offer within the limits below</span>) : quote ? <span className="cost">+ costs ${k(quote.cost)} · Q{quote.quality.toFixed(0)}</span> : null}</span>
                <button className="step" aria-label="Hold fewer machines" disabled={want <= Math.ceil(all - 0.01)} onClick={() => act(E.setMachineWant(s, f.id, want - 1))}>−</button><span className="v">{want}</span>
                <button className="step" aria-label="Hold more machines" disabled={want >= E.machineRoom(f)} onClick={() => act(E.setMachineWant(s, f.id, want + 1))}>+</button></div>
              {want < norm && <div className="pad" style={{ paddingTop: 0 }}><button className="lnk" onClick={() => act(E.setMachineWant(s, f.id, norm))}>set to the normal {norm}</button></div>}
              {(() => {
                // Basic or worn machines carry fewer hours each, so a full crew can need more of them than the normal count.
                const each = all >= 0.01 ? working / all : quote ? E.machineHours(quote.quality) : 1;
                const full = Math.min(E.machineRoom(f), Math.ceil((norm * Math.max(1, staff / 100)) / Math.max(0.2, each) - 0.01));
                return want >= norm && full > want ? <div className="pad" style={{ paddingTop: 0 }}><button className="lnk" onClick={() => act(E.setMachineWant(s, f.id, full))}>hold {full} so the whole crew has a machine</button></div> : null;
              })()}
              {all >= 0.01 && <div className="kv pad" style={{ fontSize: 11.5 }}><span>All machines together</span><span>Q{mq.toFixed(0)} on average · carry {pct(E.machineHoursFactor(f))} of rated hours</span></div>}
              {groups.length > 1 && groups.map((m, gi) => <div className="kv pad muted" key={gi} style={{ fontSize: 11 }}><span>{fmtN(m.n)} at Q{m.q.toFixed(0)}{m.q < below ? <span className="amber"> · due for replacement</span> : ''}</span><span>{pct(E.machineHours(m.q))} of rated hours · trade-in ${k(E.tradeInValue(s, f, m.q))} each</span></div>)}
                  </div>
                  {all >= 0.01 && <>
                  <div className="lbl" style={{ padding: '10px 0 4px' }}>Replacing</div>
                  <div className="rows">
              {all >= 0.01 && weakest && <div className="pad" style={{ paddingTop: 0 }}>
                {f.replaceNow ? <span className="amber" style={{ fontSize: 11.5 }}>trading in {f.replaceNow} next week · <button className="lnk" onClick={() => act(E.replaceMachines(s, f.id, 0))}>cancel</button></span>
                  : fresh && fresh.quality > weakest.q + 1 ? <button className="lnk" onClick={() => act(E.replaceMachines(s, f.id, 1))}>replace the weakest (Q{weakest.q.toFixed(0)}) with a Q{fresh.quality.toFixed(0)} for about ${k(fresh.cost - E.tradeInValue(s, f, weakest.q))} after ${k(E.tradeInValue(s, f, weakest.q))} trade-in</button>
                  : <span className="muted" style={{ fontSize: 11.5 }}>no machine more than a point better than the weakest is on offer within the buying limits</span>}</div>}
              {all >= 0.01 && <div className="ctl"><span><span className="t1">Replace below</span><span className="t2">your COO trades in any machine under this quality when a better one is in reach · a machine breaks for good at nothing</span></span>
                <button className="step" aria-label="Replace machines later" disabled={below <= 0} onClick={() => act(E.setReplaceBelow(s, f.id, below - 5))}>−</button><span className="v">{below > 0 ? `Q${below}` : 'never'}</span>
                <button className="step" aria-label="Replace machines sooner" disabled={below >= 95} onClick={() => act(E.setReplaceBelow(s, f.id, below + 5))}>+</button></div>}
              {all >= 0.01 && <div className="kv pad muted" style={{ fontSize: 11 }}><span>Wear at full use</span><span>{(E.weeklyWear(f, 1) * E.machineWearOf(s) * K.marketQuality).toFixed(2)} quality points a week before upkeep, faster as they run down</span></div>}
                  </div>
                  <button className="btn" style={{ width: '100%', margin: '10px 0' }} disabled={shut} onClick={() => setSelling('machine')}>SELL MACHINES</button>
                  </>}
                  <ListedMachines s={s} product={oem} ask={setListed} />
                  <div className="lbl" style={{ padding: '10px 0 4px' }}>Buying</div>
              {(() => {
                // What is on offer today, best value first, so the limits below can be set against real machines.
                const per = E.unitsPerMachine(f.recipe, f.level), lim = E.machineLimits(f);
                const first = offers.find((o) => E.offerPasses(oem, o, lim));
                return (
                  <div className="pad" style={{ paddingTop: 2 }}>
                    <div className="t2" style={{ fontSize: 11.5, marginBottom: 3 }}>Machines on offer, delivered to {cityName(s, f.city ?? 0)} · best value first · a better machine carries more hours and lasts longer</div>
                    <div className="tw"><table className="t">
                      <thead><tr><th scope="col">Offer</th><th scope="col">Avail</th><th scope="col">Q</th><th scope="col">Hours</th><th scope="col">Each</th></tr></thead>
                      <tbody>
                        {offers.length === 0 && <tr><th scope="row" className="muted" style={{ fontWeight: 400 }}>nothing on offer this week</th><td /><td /><td /><td /></tr>}
                        {offers.map((o, n) => {
                          const each = Math.round((o.unit + o.freight) * per), avail = o.left / 1000 / Math.max(1e-9, per);
                          const out = lim.maxPrice !== undefined && o.unit + o.freight > lim.maxPrice ? 'over max price' : !E.offerPasses(oem, o, lim) ? 'under target Q' : '';
                          return <tr key={n} className={o === first ? 'sel' : ''} style={out ? { opacity: 0.5 } : undefined}>
                            <th scope="row">{o.from}{o.city !== undefined && <span className="muted" style={{ fontWeight: 400 }}> · {cityName(s, o.city)}</span>}{o === first && <span className="good" style={{ fontWeight: 400 }}> · buys this first</span>}{out && <span className="bad" style={{ fontWeight: 400 }}> · {out}</span>}</th>
                            <td>{o.kind === 'import' || avail > 999 ? 'open' : avail < 1 ? avail.toFixed(1) : Math.floor(avail)}</td><td>{o.quality.toFixed(0)}</td><td>{pct(E.machineHours(o.quality))}</td>
                            <td>${k(each)}<span className="muted" style={{ display: 'block', fontSize: 10 }}>{price2(o.unit + o.freight)} a unit</span></td></tr>;
                        })}
                      </tbody>
                    </table></div>
                  </div>
                );
              })()}
                  <div className="rows" style={{ marginTop: 8 }}>
              <div className="ctl"><span><span className="t1">Machine target Q</span><span className="t2">lowest quality of machine or part this building buys · {ok.length} of {offers.length} offers in reach · installed Q{mq.toFixed(0)}, standard is Q{K.marketQuality}</span></span>
                <button className="step" aria-label="Lower machine target quality" onClick={() => act(E.setMachineLimits(s, f.id, { minQ: (f.machineMinQ ?? 0) - 5 }))}>−</button><span className="v">{f.machineMinQ ? `Q${f.machineMinQ}` : 'any'}</span>
                <button className="step" aria-label="Raise machine target quality" onClick={() => act(E.setMachineLimits(s, f.id, { minQ: (f.machineMinQ ?? 0) + 5 }))}>+</button></div>
              <div className="ctl"><span><span className="t1">Machine max price</span><span className="t2">most this building pays per unit of {RECIPES[oem].name}, delivered · cheapest offer now {price2(cheapest)}</span></span>
                <button className="step" aria-label="Lower machine max price" onClick={() => act(E.setMachineLimits(s, f.id, { maxPrice: f.machineMaxPrice === undefined ? Math.ceil((cheapest * 1.02) / pstep) * pstep : f.machineMaxPrice - pstep }))}>−</button><span className="v">{f.machineMaxPrice === undefined ? 'any' : price2(f.machineMaxPrice)}</span>
                <button className="step" aria-label="Raise machine max price" onClick={() => act(f.machineMaxPrice === undefined ? null : E.setMachineLimits(s, f.id, { maxPrice: f.machineMaxPrice + pstep }))}>+</button></div>
              {f.machineMaxPrice !== undefined && <div className="pad" style={{ paddingTop: 0 }}><button className="lnk" onClick={() => act(E.setMachineLimits(s, f.id, { maxPrice: null }))}>clear the max price</button></div>}
                  </div>
                </Sheet>
              )}
            </>
          );
        })()}
        {E.usesComputers(f.recipe) && (
          <div className="ctl"><span><span className="t1">Enterprise SaaS seats</span><span className="t2">a top-up, not a stand-in: lets the crew work up to {f.saasPct ?? 0}% more hours than our working computers carry · rented each week only for hours the computers cannot carry · {f.saasLive ? `${f.saasLive.toFixed(1)} seats live` : 'none live'}</span><span className="cost">a seat costs about ${k(Math.round(E.buyUnitPrice(s, 'T13') / 100))} a week</span></span>
            <button className="step" aria-label="Less SaaS" disabled={(f.saasPct ?? 0) <= 0} onClick={() => act(E.setSaas(s, f.id, (f.saasPct ?? 0) - 10))}>−</button><span className="v">{f.saasPct ?? 0}%</span>
            <button className="step" aria-label="More SaaS" disabled={(f.saasPct ?? 0) >= K.saasMaxTopUp * 100} onClick={() => act(E.setSaas(s, f.id, (f.saasPct ?? 0) + 10))}>+</button></div>
        )}
        <div className="ctl"><span><span className="t1">Pay stance</span><span className="t2">CHRO · wage {pct(K.stanceWage[f.stance])} · {lab ? 'higher pay adds no research' : 'lifts quality'}</span></span>
          <button className="step" aria-label="Lower pay" disabled={shut} onClick={() => act(E.configure(s, f.id, { stance: stances[Math.max(0, si - 1)] }))}>−</button><span className="v">{f.stance}</span>
          <button className="step" aria-label="Higher pay" disabled={shut} onClick={() => act(E.configure(s, f.id, { stance: stances[Math.min(2, si + 1)] }))}>+</button></div>
        <MakerResearch s={s} id={f.recipe} pct={pct} />
        {E.usesMachines(f.recipe) && <>
        <div className="ctl"><span><span className="t1">Upkeep</span><span className="t2">COO · parts undo up to {pct(f.maintFloor * K.machineUpkeepMaxUndo)} of each week's wear · it slows wear and never stops it</span></span>
          <button className="step" aria-label="Lower upkeep" disabled={f.maintFloor <= 0} onClick={() => act(E.configure(s, f.id, { maintFloor: Math.round(f.maintFloor * 20 - 1) / 20 }))}>−</button><span className="v">{pct(f.maintFloor)}</span>
          <button className="step" aria-label="Raise upkeep" disabled={f.maintFloor >= 1} onClick={() => act(E.configure(s, f.id, { maintFloor: Math.round(f.maintFloor * 20 + 1) / 20 }))}>+</button></div>
        </>}
        {def.qualityWeights.agChem !== undefined && (
          <div className="ctl"><span><span className="t1">Farm chemicals</span><span className="t2">optional input, lifts crop quality</span></span><span /><span className="v">{f.useOptional ? 'on' : 'off'}</span>
            <button className="step" aria-label="Toggle farm chemicals" onClick={() => act(E.configure(s, f.id, { useOptional: !f.useOptional }))}>{f.useOptional ? '−' : '+'}</button></div>
        )}
        {E.takesPremium(f.recipe) && (() => { const ins = t.inputs.filter((i) => i.premium !== undefined); return (
          <div data-help="premium"><div className="ctl"><span><span className="t1">Premium inputs</span>{premiumNotes(ins.map((i) => RECIPES[i.productId].name), px(Math.round(ins.reduce((a, i) => a + i.qty * E.buyUnitPrice(s, i.productId), 0))), f.premium ? { points: f.premium.lift, cost: k(f.premium.cost), covered: f.premium.cover } : null).map((n) => <span className="t2" key={n}>{n}</span>)}</span><span /><span className="v">{f.useOptional ? 'on' : 'off'}</span>
            <button className="step" aria-label="Toggle premium inputs" onClick={() => act(E.configure(s, f.id, { useOptional: !f.useOptional }))}>{f.useOptional ? '−' : '+'}</button></div></div>
        ); })()}
        <LandControls s={s} f={f} act={act} />
      </div>
      {!lab && <MakerLicences s={s} id={f.recipe} act={act} off={shut} />}
      <Sec title={lab ? 'Supplies' : 'Inputs and output'} right={lab ? 'bought each week' : 'prices publish next week'} />
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">Item</th><th scope="col">Stock</th><th scope="col">Need/w</th><th scope="col">Bid</th><th scope="col">Mkt</th></tr></thead>
        <tbody>
          {t.inputs.filter((i) => E.usesInput(f, i)).map((i) => {
            const have = s.inv[i.productId]?.qty ?? 0, need = needs.get(i.productId) ?? 0, st = RECIPES[i.productId].storable;
            return <tr key={i.productId} className={st && need > 0 && have < need ? 'sel' : ''} {...tap(i.productId)} aria-label={`Buying limits for ${RECIPES[i.productId].name}`}><th scope="row">{RECIPES[i.productId].name} · in <span className="amber">›</span></th><td>{st ? qty(have) : 'n/a'}</td><td>{qty(need)}</td><td>{px(E.buyUnitPrice(s, i.productId))}</td><td>{px(E.priceOf(s, i.productId))}</td></tr>;
          })}
          {!lab && <tr {...tap('out')} aria-label={`Selling price for ${def.name}`}><th scope="row" className="good">{def.name} · out <span className="amber">›</span></th><td>{def.storable ? qty(s.inv[f.recipe]?.qty ?? 0) : 'n/a'}</td><td>sold {qty(s.flows[f.recipe]?.sold ?? 0)}</td><td className={pendingAsk !== null ? 'amber' : ''}>{px(pendingAsk !== null ? E.askPriceAt(s, f.recipe, f.lastQuality || K.marketQuality, pendingAsk) : E.sellUnitPrice(s, f.recipe, f.lastQuality || K.marketQuality))}</td><td>{px(E.priceOf(s, f.recipe))}</td></tr>}
        </tbody>
      </table></div>
      <div className="lbl" style={{ padding: '6px 12px' }}>{lab ? 'Tap a row to change what we pay. It is set' : 'Tap a row to change what we pay or charge. Both are set'} for the whole company, so every {def.facilityName} follows {lab ? 'it' : 'them'}.</div>
      {!lab && <StockTargets s={s} act={act} only={f.recipe} />}
      {!isStore(f.recipe) && !lab && <UnitCost s={s} f={f} />}
      {edit && edit !== 'out' && <BuyCard s={s} id={f.recipe} inp={edit} act={act} onClose={() => setEdit(null)} />}
      {edit === 'out' && (
        <Sheet title={`${def.name} · selling`} onClose={() => setEdit(null)}>
          <div className="rows"><AskStepper s={s} id={f.recipe} act={act} q={f.lastQuality} />{def.storable && <StockStepper s={s} id={f.recipe} act={act} name="Unsold stock to hold" />}</div>
          <SalesByPrice s={s} id={f.recipe} />
          <div className="lbl" style={{ paddingTop: 8 }}>The price publishes next week and applies to every {def.facilityName}. This building made Q{(f.lastQuality || K.marketQuality).toFixed(0)}, which sells at {px(E.sellUnitPrice(s, f.recipe, f.lastQuality || K.marketQuality))}.</div>
        </Sheet>
      )}
      {!lab && <SalesByPrice s={s} id={f.recipe} />}
      <FacilityLand s={s} f={f} />
      <Upgrades s={s} f={f} act={act} />
      {off && <RetoolOff {...off} />}
      <div className="acts">
        {E.countOf(f) > 1 ? [0.1, 0.5].map((x) => { const n = Math.max(1, Math.round(E.countOf(f) * x)); return <button key={x} className="btn" onClick={() => setSelling({ part: n })}>SELL {n.toLocaleString()} OF {E.countOf(f).toLocaleString()}</button>; }) /* capital-markets: a block from a takeover */ : <button className="btn pri" disabled={f.buildTicksLeft > 0 || shut} onClick={() => spend({ title: `Expand the ${def.facilityName}`, label: `EXPAND TO L${f.level + 1}`, cost: () => E.upgradeCost(s, f) + E.upgradeLandCost(s, f), run: (credit) => E.upgrade(s, f.id, { credit }) })}>EXPAND TO L{f.level + 1} · {k(E.upgradeCost(s, f) + E.upgradeLandCost(s, f))}</button>}
        {E.countOf(f) === 1 && <button className="btn" disabled={f.buildTicksLeft > 0 || shut} onClick={() => setChanging(true)}>CHANGE PRODUCT</button>}
        <button className="btn" disabled={shut} onClick={() => act(E.configure(s, f.id, { paused: !f.paused }))}>{f.paused ? 'RESUME' : 'PAUSE'}</button>
        <button className="btn" onClick={() => setSelling({})}>DIVEST{f.land?.owned ? ' WITH LAND' : ''} · {k(salePrice(s, f))}</button>
      </div>
      {changing && <ChangeProduct s={s} f={f} act={act} onClose={() => setChanging(false)} />}
      {selling === 'machine' && <SellMachines s={s} f={f} act={act} onClose={() => setSelling(null)} />}
      {listed && <ListedWindow s={s} act={act} ask={listed} onClose={() => setListed(null)} />}
      {selling && selling !== 'machine' && <Divest s={s} f={f} part={selling.part} act={act} onClose={() => setSelling(null)} done={selling.part === undefined ? back : undefined} />}
    </div>
  );
}

/** Asks before a building is sold, or `part` of a block. */
function Divest({ s, f, part, act, onClose, done }: { s: GameState; f: Facility; part?: number; act: Act; onClose: () => void; done?: () => void }) {
  const all = E.countOf(f), name = RECIPES[f.recipe].facilityName;
  return (
    <AskFirst s={s} act={act} title={`Sell the ${name}`} cue="for good" label={(pays) => `SELL${part !== undefined ? ` ${part.toLocaleString()} OF ${all.toLocaleString()}` : f.land?.owned ? ' WITH LAND' : ''} · ${usd(pays)}`} order={(x) => E.divest(x, f.id, part)} onClose={onClose} done={done}>
      <Ln label="Sold">{part !== undefined ? `${part.toLocaleString()} of ${all.toLocaleString()} buildings` : all > 1 ? `all ${all.toLocaleString()} buildings` : 'the whole building'}</Ln>
      {E.machineCount(f) > 0 && <Ln label="Machines">go with it, at their resale value</Ln>}
      {!!f.land?.owned && <Ln label="Land">goes back to the city, less {pct(LAND.sellFee)}</Ln>}{!!f.land?.rented && <Ln label="Lease">ends</Ln>}
      {f.reserve !== undefined && <Ln label={E.isRenewable(f.recipe) ? 'Living stock' : 'Deposit'} tone="amber">goes with it</Ln>}
      {E.isCrop(f.recipe) && E.cropInGround(f).qty > 0 && <Ln label="Crop in the ground" tone="amber">goes with it</Ln>}
      <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>A sale pays {pct(K.divestRecovery)} of what the building itself is worth. It happens at once and cannot be taken back.</p>
    </AskFirst>
  );
}

// --- 3. Markets --------------------------------------------------------------------------
function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return <svg width="48" height="16" aria-hidden="true" />;
  const lo = Math.min(...data), span = Math.max(...data) - lo || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 48},${15 - ((v - lo) / span) * 14}`).join(' ');
  return <svg width="48" height="16" aria-hidden="true"><polyline points={pts} fill="none" stroke={data[data.length - 1] >= data[0] ? 'var(--good)' : 'var(--bad)'} strokeWidth="1.5" /></svg>;
}
function Markets({ s, act, openCompany }: { s: GameState; act: Act; openCompany: OpenCompany }) {
  const [domain, setDomain] = useState('');
  const [sel, setSel] = useState<ProductId | null>(null);
  const [view, setView] = useState<'PRICES' | 'CITIES' | 'RIVALS' | 'FREIGHT'>('PRICES');
  const rivals = E.computersOf(s);
  const staff = (c: GameState, city?: number) => c.facilities.reduce((a, f) => a + (city === undefined || (f.city ?? 0) === city ? E.headcount(f) : 0), 0);
  const [cityOpen, setCityOpen] = useState<number | null>(null);
  const T = tunedRecipes();
  const econ = E.economyOf(s);
  const people = (c: { people: number[] }) => c.people[0] + c.people[1] + c.people[2];
  const oc = cityOpen !== null ? s.cities?.[cityOpen] : undefined, oe = cityOpen !== null ? econ[cityOpen] : undefined;
  const spent = oe ? oe.income - oe.spending.saved : 0;
  const TIERS = TIER_NAMES;
  return (
    <div className="body">
      <div className="pad" data-help-nav style={{ display: 'flex', gap: 4, paddingBottom: 0 }}>
        {(['PRICES', 'CITIES', 'RIVALS', 'FREIGHT'] as const).map((v) => <button key={v} className={'btn sm' + (view === v ? ' on' : '')} onClick={() => setView(v)}>{v}</button>)}
      </div>
      {view === 'FREIGHT' && <Freight s={s} act={act} />}
      {view === 'CITIES' && (
        <>
          <Sec title="Cities" right="people · jobs · pay" />
          <div className="tw"><table className="t">
            <thead><tr><th scope="col">City</th><th scope="col">People</th><th scope="col">To hire</th><th scope="col">Income/wk</th></tr></thead>
            <tbody>{(s.cities ?? []).map((c, i) => (
              <tr key={c.id} className="tap" onClick={() => setCityOpen(c.id)}>
                <th scope="row"><span style={{ fontWeight: 600 }}>{c.name}</span><br /><span className="tag muted">{c.kind}{c.climate ? ` · ${CLIMATE_NAME[c.climate]}` : ''} · our sites {s.facilities.filter((f) => (f.city ?? 0) === c.id).length}</span></th>
                <td>{people(c).toLocaleString()}</td><td>{pct(E.unemploymentRate(econ[i], c))}</td><td>{k(econ[i].income)}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <p className="sub pad">Every person works for us, for other employers, for the government, or is available to hire and draws a benefit. Company owners come on top: they take no job and live off what investors are paid. Wages, benefits and that income are what households have to spend.</p>
          <Sec title="Realm population" right={`${(s.cities ?? []).reduce((n, c) => n + people(c), 0).toLocaleString()} people`} />
          <p className="sub pad" style={{ paddingBottom: 4 }}>People arrive as companies grow toward their Complexity cap and leave when they shrink or freeze, at most {pct(K.popMaxWeeklyChange)} a week. Our company holds {Math.round(E.populationTarget({ ...s, standIns: 0 } as GameState)).toLocaleString()} people here at today's load. Newcomers spread over every city and are households too, so they bring demand with them.</p>
          <div className="ctl">
            <span><span className="t1">Other player companies (sandbox test)</span><span className="t2">each counted at a full cap: {(K.popPerCu * K.cuCap).toLocaleString()} people · {Math.round(s.popExtra ?? 0).toLocaleString()} of {Math.round(E.populationTarget(s)).toLocaleString()} arrived</span></span>
            <button className="step" aria-label="Fewer other companies" onClick={() => { s.standIns = Math.max(0, (s.standIns ?? 0) - 100); act(null); }}>−</button>
            <span className="v">{s.standIns ?? 0}</span>
            <button className="step" aria-label="More other companies" onClick={() => { s.standIns = (s.standIns ?? 0) + 100; act(null); }}>+</button>
          </div>
        </>
      )}
      {view === 'RIVALS' && <Rivals s={s} openCompany={openCompany} />}
      {oc && oe && (
        <Sheet title={oc.name} onClose={() => setCityOpen(null)}>
          <div className="lbl" data-help-page="window/city">Jobs · weekly pay</div>
          {TIERS.map((t, i) => <div className="kv" key={t}><span>{t}: {oc.people[i].toLocaleString()} people, {Math.round(oe.unemployed[i]).toLocaleString()} available to hire{oe.basketGap ? ` · ${pct(oe.basketGap[i])} of their shopping unmet` : ''}</span><span>{k(oe.wage[i])}</span></div>)}
          <div className="kv"><span>Working for us</span><span>{(oe.playerJobs[0] + oe.playerJobs[1] + oe.playerJobs[2]).toFixed(1)}</span></div>
          <div className="kv"><span>Working for computer-run companies</span><span>{Math.round(rivals.reduce((a, c) => a + staff(c, oc.id), 0)).toLocaleString()}</span></div>
          <div className="kv"><span>Other employers · government</span><span>{Math.round(oe.otherJobs[0] + oe.otherJobs[1] + oe.otherJobs[2]).toLocaleString()} · {Math.round(oe.governmentJobs[0] + oe.governmentJobs[1] + oe.governmentJobs[2]).toLocaleString()}</span></div>
          <div className="kv"><span>Benefit while available to hire, a week</span><span>{k(oe.benefit)}</span></div>
          <div className="kv"><span>Government bought here this week{Object.keys(oe.govBought ?? {}).length ? `: ${(Object.entries(oe.govBought!) as [ProductId, number][]).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([id]) => RECIPES[id].name).join(', ')}` : ''}</span><span>{k(Object.values(oe.govBought ?? {}).reduce((a, b) => a + b, 0))}</span></div>
          <div className="kv"><span>Company owners · their income a week</span><span>{Math.round((oe.groups ?? []).reduce((a, g) => a + (OWNER_CLASSES.has(g.cls ?? '') ? g.people : 0), 0)).toLocaleString()} · {k(oe.ownerIncome ?? 0)}</span></div>
          <CityLand s={s} city={oc.id} />
          <StoresIn s={s} city={oc.id} />
          <div className="lbl" style={{ marginTop: 10 }}>Where households spend · share of spending</div>
          {([['Groceries', oe.spending.groceries], ['Eating out', oe.spending.eatingOut], ['Rent', oe.spending.rent], ['Utilities', oe.spending.utilities], ['Transport', oe.spending.transport], ['Goods', oe.spending.goods], ['Services', oe.spending.services]] as [string, number][]).map(([l, v]) => <div className="kv" key={l}><span>{l}</span><span>{k(v)} · {pct(v / spent)}</span></div>)}
          <div className="kv"><span>Saved</span><span>{k(oe.spending.saved)} · {pct(oe.spending.saved / oe.income)} of income</span></div>
          <div className="lbl" style={{ marginTop: 10 }}>Biggest household markets · a week</div>
          {(Object.keys(oe.demand) as ProductId[]).sort((a, b) => oe.demand[b]! * E.priceOf(s, b) - oe.demand[a]! * E.priceOf(s, a)).slice(0, 8).map((id) => <div className="kv" key={id}><span>{RECIPES[id].name}</span><span>{k((oe.demand[id]! * E.priceOf(s, id)) / 1000)}</span></div>)}
        </Sheet>
      )}
      {view === 'PRICES' && <>
      <Sec title="The OpsX · commodities" right={`${E.macroPhase(s.tick + 1).toLowerCase()} · price vs reference`} />
      <div className="pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 0 }}>
        <button className={'btn sm' + (!domain ? ' on' : '')} onClick={() => setDomain('')}>ALL</button>
        {DOMAINS.map(([key, l]) => <button key={key} className={'btn sm' + (domain === key ? ' on' : '')} onClick={() => setDomain(key)}>{l}</button>)}
      </div>
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">Item</th><th scope="col">48w</th><th scope="col">Price</th><th scope="col">vs ref</th></tr></thead>
        <tbody>{ALL_PRODUCT_IDS.filter((id) => !isLab(id)).filter((id) => !domain || RECIPES[id].domain === domain).map((id) => {
          const p = E.priceOf(s, id), ch = p / RECIPES[id].referenceUnitPriceCents - 1;
          return <tr key={id} className="tap" onClick={() => setSel(id)}><th scope="row">{RECIPES[id].name} <span className="tag muted">{id}</span></th><td><Spark data={s.market.history[id] ?? []} /></td><td>{px(p)}</td><td className={ch >= 0 ? 'good' : 'bad'}>{dpct(ch)}</td></tr>;
        })}</tbody>
      </table></div>
      </>}
      {sel && (
        <Sheet title={RECIPES[sel].name} onClose={() => setSel(null)}>
          <div className="kv" data-help-page="window/product"><span>Market price per {RECIPES[sel].unitLabel}</span><span>{px(E.priceOf(s, sel))}</span></div>
          <div className="kv"><span>Reference price</span><span>{px(RECIPES[sel].referenceUnitPriceCents)}</span></div>
          <div className="kv"><span>{isConsumerProduct(sel) ? 'Households buy, a week' : 'Weekly market volume'}</span><span>{qty(E.sellDepth(s, sel))}</span></div>
          {E.sellsLocally(sel) && <div className="kv"><span>Sold only in the city it is made in</span><span>{(s.cities ?? []).map((c, i) => `${c.name} ${qty(econ[i].demand[sel] ?? 0)}`).join(' · ')}</span></div>}
          {isConsumerProduct(sel) && <WhoSold s={s} product={sel} openCompany={openCompany} />}
          {rivals.length > 0 && !rivals.some((c) => c.facilities.some((f) => f.recipe === sel)) && (() => {
            const first = s.firstSale?.[sel];
            const left = first === undefined ? K.aiEntryDelayTicks : Math.max(0, K.aiEntryDelayTicks - (s.tick - first));
            return <div className="kv"><span>Rivals</span><span>{first === undefined ? `None · one enters about ${Math.round(left / K.ticksPerYear)} yr after your first sale` : `None yet · one enters in about ${left} wk`}</span></div>;
          })()}
          <div className="kv"><span>Made in</span><span>{RECIPES[sel].facilityName}</span></div>
          <div className="kv"><span>Made from</span><span>{T[sel].inputs.map((i) => RECIPES[i.productId].name).join(', ') || 'no inputs'}</span></div>
          <div className="kv"><span>Used in</span><span>{ALL_PRODUCT_IDS.filter((id) => T[id].inputs.some((i) => i.productId === sel)).map(userName).join(', ') || 'end customers'}</span></div>
        </Sheet>
      )}
    </div>
  );
}

// --- 4. Corporate finance ----------------------------------------------------------------
const OWNER_CLASSES = new Set(HOUSEHOLD_CLASSES.filter((c) => c.source === 'profits').map((c) => c.id));
const TIER_NAMES = ['General', 'Skilled', 'Degreed'];
type Jump = { site: number } | { ops: string } | { fin: string } | { me: true };
interface Driver { name: string; sub: string; amount: number; jump: Jump }
/** The buildings, products or balances that make up most of a statement line, largest first, each with where to act on it. */
function driversOf(s: GameState, line: string, n: number, by: 'building' | 'product'): { drivers: Driver[]; basis: string; switchable?: boolean } {
  const per = sitePeriod(s, n);
  const sites = s.facilities.map((f) => ({ f, r: E.siteResult(s, f, per.from, per.to) }));
  const bySite = (get: (x: (typeof sites)[number]) => number, basis: string) => {
    let rows: Driver[];
    if (by === 'product') {
      // Every building that makes a product counts toward it; the link opens its prices.
      const sum = new Map<ProductId, { amount: number; count: number }>();
      for (const x of sites) { const g = sum.get(x.f.recipe) ?? { amount: 0, count: 0 }; g.amount += get(x); g.count++; sum.set(x.f.recipe, g); }
      rows = [...sum.entries()].map(([id, g]) => ({ name: userName(id), sub: `${g.count} building${g.count > 1 ? 's' : ''}`, amount: g.amount, jump: (isLab(id) ? { site: s.facilities.find((f) => f.recipe === id)!.id } : { ops: 'PRICES' }) as Jump }));
    } else rows = sites.map((x) => ({ name: `${RECIPES[x.f.recipe].facilityName} L${x.f.level}`, sub: cityName(s, x.f.city), amount: get(x), jump: { site: x.f.id } as Jump }));
    return { basis, switchable: true, drivers: rows.filter((d) => Math.abs(d.amount) >= 50).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 3) };
  };
  const bal = (rows: [string, string, number, Jump][], basis: string) => ({ basis, drivers: rows.filter((r) => Math.abs(r[2]) >= 50).map(([name, sub, amount, jump]) => ({ name, sub, amount, jump })).sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount)).slice(0, 3) });
  const l = s.ledger;
  switch (line) {
    case 'Revenue': return bySite((x) => x.r.output, `output at market price, and royalties from licenses · ${per.label}`);
    case 'Cost of goods sold': return bySite((x) => -x.r.materials, `inputs used, at market price, and royalties we paid · ${per.label}`);
    case 'Gross profit': return bySite((x) => x.r.output - x.r.materials, `output less inputs · ${per.label}`);
    case 'Wages': return bySite((x) => -x.r.wages, per.label);
    case 'Maintenance': return bySite((x) => -x.r.maintenance, per.label);
    case 'Depreciation': return bySite((x) => -x.r.depreciation, per.label);
    case 'Land rent': return bySite((x) => -x.r.rent, per.label);
    case 'Land': return bySite((x) => x.f.land?.cost ?? 0, 'what the land under each building cost');
    case 'Property tax': return bySite((x) => -x.r.propertyTax, per.label);
    case 'Operating profit (EBIT)': case 'Net income': return bySite((x) => x.r.contribution, `building contribution, before company costs · ${per.label}`);
    case 'Cash from operations': return bySite((x) => x.r.output - x.r.materials - x.r.wages - x.r.maintenance - x.r.propertyTax - x.r.rent, `output less cash costs, at market price · ${per.label}`);
    case 'Cash from investing': {
      const a = snapAt(s, per.from), b = snapAt(s, per.to);
      // The opening snapshot has no buildings; older saves lack this record and show nothing.
      const start = a.books ?? (a.tick === 0 ? {} : undefined);
      if (!start || (per.to !== s.tick && !b.books)) return { drivers: [], basis: '' };
      const end = (f: Facility) => (per.to === s.tick ? f.book : b.books![f.id] ?? 0);
      return bySite((x) => -(end(x.f) - (start[x.f.id] ?? 0)), `spent on building, upgrades and machines · ${per.label}`);
    }
    case 'Cash from financing': {
      const a = snapAt(s, per.from).ledger, b = per.to === s.tick ? l : snapAt(s, per.to).ledger;
      // Each row names who the cash came from or went to.
      const debt = (who: string, what: string, d: number, j: Jump): [string, string, number, Jump] => [`${who} · ${what}`, d >= 0 ? 'borrowed from them' : 'repaid to them', d, j];
      return bal([debt('The bank', 'credit line', -(b.revolver - a.revolver), { fin: 'FUNDING' }), debt('The bank', 'overdraft', -(b.overdraft - a.overdraft), { fin: 'FUNDING' }),
        debt('Government', 'tax loan', -(b.taxLoan - a.taxLoan), { fin: 'TAX' }), debt('The bank', 'takeover loan', -((b.acquisitionLoan ?? 0) - (a.acquisitionLoan ?? 0)), { fin: 'FUNDING' }), // capital-markets: the last one
        debt('Government', 'absence loan', -((b.absenceLoan ?? 0) - (a.absenceLoan ?? 0)), { fin: 'FUNDING' }),
        ['You, the owner · money paid in', 'from your personal cash', -(b.paidIn - a.paidIn), { me: true }], ['You, the owner · dividends', 'paid out to you', -(b.dividends - a.dividends), { me: true }]], per.label);
    }
    case 'Net change in cash': {
      const a = snapAt(s, per.from).cf, b = per.to === s.tick ? s.cf : snapAt(s, per.to).cf;
      return bal([['Operations', 'selling less running costs', b.operating - a.operating, { fin: 'CF' }], ['Investing', 'buildings and machines', b.investing - a.investing, { fin: 'CF' }], ['Financing', 'debt and owner money', b.financing - a.financing, { fin: 'CF' }]], per.label);
    }
    case 'Facilities (net)': case 'Total assets': return bySite((x) => x.f.book - x.f.accumDep, 'book value now');
    case 'Inventory': return bal([...Object.entries(s.inv), ...Object.entries(s.wip ?? {})].map(([id, h]) => [RECIPES[id as ProductId].name, `${qty(h!.qty)} on hand`, h!.cost, { ops: 'STOCK' }]), 'stock at cost now');
    case 'Research bought': return bal(Object.entries(E.ownResearch(s)).map(([id, x]) => [RECIPES[id as ProductId].name, bookNote(x, usd), x.book, { ops: 'SITES' }]), 'what the books carry now');
    case 'SG&A and admin': return bal(Object.entries(s.policy).filter(([, pol]) => pol?.adBudget).map(([id, pol]) => [`${RECIPES[id as ProductId].name} marketing`, 'weekly budget', -(pol?.adBudget ?? 0) * (per.to - per.from), { ops: 'PRICES' }]), `marketing budgets · ${per.label}`);
    case 'Interest': case 'Credit line': case 'Overdraft': case 'Total liabilities':
      return bal([['Credit line', 'drawn', l.revolver, { fin: 'FUNDING' }], ['Overdraft', 'penalty rate', l.overdraft, { fin: 'FUNDING' }], ['Government tax loan', 'unpaid tax', l.taxLoan, { fin: 'TAX' }], ['Takeover loan', 'repaid weekly', l.acquisitionLoan, { fin: 'FUNDING' }] /* capital-markets: */, ['Government absence loan', 'lent while you were away', l.absenceLoan, { fin: 'FUNDING' }], ...(line === 'Total liabilities' ? [['Taxes owed', 'accrued and due', l.taxesPayable + l.taxesDuePriorYear, { fin: 'TAX' }] as [string, string, number, Jump]] : [])], 'balances now');
    case 'Income tax': case 'Taxes payable': case 'Taxes due (prior year)': case 'Government tax loan':
      return bal([['Tax accrued this year', 'not yet due', l.taxesPayable, { fin: 'TAX' }], ['Tax due from last year', 'pay within the grace weeks', l.taxesDuePriorYear, { fin: 'TAX' }], ['Government tax loan', 'unpaid tax', l.taxLoan, { fin: 'TAX' }]], 'balances now');
    default: return { drivers: [], basis: '' };
  }
}
function Finance({ s, ui, setUi, act, openSite, openOps, openMe, fundingAt, opened }: { s: GameState; ui: UiPrefs; setUi: (p: Partial<UiPrefs>) => void; act: Act; openSite: (id: number) => void; openOps: (sub: string) => void; openMe: () => void; /** A window to open on FUNDING, and what to call once it is. */ fundingAt: 'bond' | 'auto' | null; opened: () => void }) {
  const tabs = ['IS', 'BS', 'CF', 'FUNDING', 'TAX'];
  const cur = ui.fin === 'CREDIT' ? 'FUNDING' : tabs.includes(ui.fin) ? ui.fin : 'IS'; // an older version called it CREDIT
  const [help, setHelp] = useState<string | null>(null);
  const c = compare(s, ui.report, ui.versus);
  const i = c.cur.income, p = c.cmp?.income;
  const om = i.revenue ? i.ebit / i.revenue : NaN, pom = p && p.revenue ? p.ebit / p.revenue : NaN;
  const due = -s.ledger.taxesDuePriorYear, spend = useSpend(s, act);
  const statement = cur === 'IS' || cur === 'BS' || cur === 'CF';
  const names: Record<string, string> = { IS: 'Income statement', BS: 'Balance sheet', CF: 'Cash flow' };
  const partsBy = ui.partsBy ?? 'building';
  const top = help ? driversOf(s, help, ui.report, partsBy) : { drivers: [], basis: '', switchable: false };
  const jump = (j: Jump) => { setHelp(null); if ('site' in j) openSite(j.site); else if ('ops' in j) openOps(j.ops); else if ('me' in j) openMe(); else setUi({ fin: j.fin }); };
  const bodyRef = useRef<HTMLDivElement>(null);
  // Keep the tapped line in view above the panel.
  useEffect(() => { if (help) bodyRef.current?.querySelector('tr.sel')?.scrollIntoView({ block: 'nearest' }); }, [help]);
  return (
    <>
      {cur === 'FUNDING' && <Funding s={s} ui={ui} act={act} openTax={() => setUi({ fin: 'TAX' })} start={fundingAt} started={opened} />}
      {cur !== 'FUNDING' && <div className="body" ref={bodyRef}>
        {statement && (
          <>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, padding: '8px 12px', borderBottom: '1px solid var(--line)' }}>
              <div><div className="lbl" style={{ marginBottom: 4 }}>Report</div><div className="seg">{([[4, 'MONTH'], [12, 'QTR'], [48, 'YEAR']] as [number, string][]).map(([n, l]) => <button key={n} className={ui.report === n ? 'on' : ''} onClick={() => setUi({ report: n })}>{l}</button>)}</div></div>
              <div><div className="lbl" style={{ marginBottom: 4 }}>Versus</div><div className="seg">{([['prior', 'PRIOR'], ['t12m', 'T12M'], ['yoy', 'YR / YR']] as [UiPrefs['versus'], string][]).map(([v, l]) => <button key={v} className={ui.versus === v ? 'on' : ''} onClick={() => setUi({ versus: v })}>{l}</button>)}</div></div>
            </div>
            <div className="kpis">
              <Kpi label="ROIC" value={pct(roic(s), 1)} sub={`debt ${pct(E.creditView(s).rate, 1)}`} /* capital-markets: */ tone="good" />
              <Kpi label="Op mgn" value={pct(om, 1)} sub={Number.isFinite(pom) && Number.isFinite(om) ? `${((om - pom) * 100).toFixed(1).replace('-', '−')} pt` : undefined} tone={om < pom ? 'bad' : ''} />
              <Kpi label="Int cover" value={i.interest > 0 ? (i.ebit / i.interest).toFixed(1) + 'x' : 'n/a'} sub={i.interest > 0 ? undefined : 'no interest'} />
              <Kpi label="Eff tax" value={i.pretax > 0 ? pct(i.incomeTax / i.pretax, 1) : 'n/a'} sub="accrued" />
            </div>
            <Sec title={`${names[cur]} · ${c.closed ? 'current' : 'to date'}`} right={<NotesToggle ui={ui} setUi={setUi} />} />
            <StatementTable lines={cur === 'IS' ? IS_LINES : cur === 'BS' ? BS_LINES : CF_LINES} c={c} help={setHelp} selected={help} />
            {!c.cmp && <div className="pad muted" style={{ fontSize: 11.5 }}>No comparison period yet for this choice.</div>}
            {cur === 'BS' && <EmptyLand s={s} act={act} />}
            {cur === 'IS' && ui.notes && <ExecRead role="CFO" text={cfoRead(c)} />}
          </>
        )}
        {cur === 'TAX' && (
          <>
            <Sec title="Tax float" right={due > 0 ? `${s.tax.graceTicksLeft} wk to pay` : 'accruing'} />
            <div className="kpis">
              <Kpi label="This year" value={k(-s.ledger.taxesPayable)} sub="accrued" /><Kpi label="Due" value={k(due)} tone={due > 0 ? 'bad' : ''} sub={due > 0 ? `in ${s.tax.graceTicksLeft}w` : 'none'} />
              <Kpi label="Tax loan" value={k(-s.ledger.taxLoan)} sub={s.taxLoan.ticksLeft ? `${s.taxLoan.ticksLeft}w left` : undefined} /><Kpi label="Cash" value={k(s.ledger.cash)} />
            </div>
            <div className="acts"><button className="btn pri" disabled={due <= 0} onClick={() => spend({ title: 'Pay the taxes due', label: 'PAY', cost: () => -s.ledger.taxesDuePriorYear, run: (credit) => E.payTaxes(s, { credit }) })}>{due > 0 ? `PAY ${k(due)} NOW` : 'NOTHING DUE'}</button></div>
            {ui.notes && <div className="pad sub">Tax builds up each week without leaving cash. It locks at year end, then you have {K.taxGraceTicks} weeks to pay before it becomes a loan at {pct(K.baseRate + K.taxLoanSpread, 1)} with a {pct(K.taxLoanFee)} fee.</div>}
          </>
        )}
      </div>}
      {help && statement && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}><span className="lbl amber" style={{ fontWeight: 600 }}>What makes up {help}</span><button className="btn sm" aria-label="Close" onClick={() => setHelp(null)}>✕</button></div>
          <div style={{ display: 'flex', gap: 8 }}><Badge role="CFO" /><span className="sub" style={{ fontSize: 12.5 }}>{GLOSSARY[help]}</span></div>
          {(top.drivers.length > 0 || top.switchable) && (
            <div style={{ marginTop: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginBottom: 2 }}>
                <span className="lbl">Largest part{top.drivers.length > 1 ? 's' : ''} · {top.basis}</span>
                {top.switchable && <div className="seg" style={{ flex: 'none' }}>{(['building', 'product'] as const).map((v) => <button key={v} className={partsBy === v ? 'on' : ''} style={{ minHeight: 30, padding: '0 8px' }} onClick={() => setUi({ partsBy: v })}>{v.toUpperCase()}</button>)}</div>}
              </div>
              {top.drivers.map((d, n) => (
                <button key={n} className="drv" onClick={() => jump(d.jump)} aria-label={`Open ${d.name}`}>
                  <span style={{ minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name} <span className="muted">· {d.sub}</span></span>
                  <span className={'mono ' + (d.amount < 0 ? 'bad' : '')}>{k(d.amount)}</span><Chev />
                </button>
              ))}
            </div>
          )}
        </div>
      )}
      <div className="subnav">{tabs.map((t) => <button key={t} className={cur === t ? 'on' : ''} onClick={() => { setUi({ fin: t }); setHelp(null); }}>{t}</button>)}</div>
    </>
  );
}

// --- Dev tuning drawer -------------------------------------------------------------------
function Tuning({ onClose }: { onClose: () => void }) {
  const [, bump] = useState(0);
  const keys = (Object.keys(K) as (keyof typeof K)[]).filter((key) => typeof K[key] === 'number');
  return (
    <Sheet title="Dev tuning · constants.ts" onClose={onClose}>
      <p className="sub" style={{ margin: '0 0 8px' }}>Changes apply from next week and are not saved with the game.</p>
      {keys.map((key) => (
        <label key={key} className="kv" style={{ alignItems: 'center' }}><span>{key}</span>
          <input defaultValue={String(K[key])} inputMode="decimal" className="inp" style={{ height: 36, textAlign: 'right' }}
            onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) { (K as unknown as Record<string, number>)[key] = v; touchTuning(); bump((x) => x + 1); } }} /></label>
      ))}
    </Sheet>
  );
}

/** Physical rules on the building screen: a farm's crop and soil, a mine's deposit, a power plant's peaker reserve. */
function LandControls({ s, f, act }: { s: GameState; f: Facility; act: (r: string | null) => void }) {
  const def = RECIPES[f.recipe], spend = useSpend(s, act);
  if (E.isCrop(f.recipe)) {
    const ag = def.agriculture!, crop = E.cropInGround(f), soil = E.soilOf(f), floor = f.soilFloor ?? 0;
    const hold = E.soilUpkeepShare(f.recipe) * (f.site / K.typicalSoil) * (E.capacityOf({ ...f, resting: false, paused: false }, s.tick + 1) / 1000) * E.priceOf(s, f.recipe);
    const step = Math.max(100_00, Math.round(hold / 100_00) * 100_00);
    return (
      <>
        <div className="kv pad" style={{ fontSize: 11.5 }}><span>Crop in the ground</span><span>{crop.qty > 0 ? `${Math.round(crop.qty / 1000).toLocaleString()} ${def.unitLabel} · harvest in ${E.weeksToHarvest(f)} wk` : f.resting ? 'fields resting for the winter' : 'nothing sown yet'}</span></div>
        <div className="kv pad muted" style={{ fontSize: 11 }}><span>Grows {ag.growthCycleTicks} weeks, then the whole harvest comes in at once</span><span>cost so far {usd(crop.cost)}</span></div>
        <div className="ctl"><span><span className="t1">Hold soil at</span><span className="t2">soil now {pct(soil)}, found at {pct(f.site)} · a year of full work wears it {pct(E.soilWearPerWeek(f.recipe, f.site) * E.soilWearOf(s) * K.ticksPerYear, 1)}, so neglected land is worn out in about {K.soilLifeYears} years · it is {pct((E.qualityWeightsOf(f.recipe).fertility ?? 0) * (1 - E.researchShare(s, f.recipe)))} of crop quality{E.soilYield(f) < 0.999 ? <span className="bad"> · the soil is worn out and grows {pct(1 - E.soilYield(f))} less crop</span> : ''} · holding it steady takes about {usd(hold)} a week of {RECIPES[E.CHEMICALS].name}</span></span>
          <button className="step" aria-label="Hold soil lower" onClick={() => act(E.setSoilCare(s, f.id, { floor: Math.round(floor * 20 - 1) / 20 }))}>−</button><span className="v">{floor > 0 ? pct(floor) : 'off'}</span>
          <button className="step" aria-label="Hold soil higher" onClick={() => act(E.setSoilCare(s, f.id, { floor: floor > 0 ? Math.round(floor * 20 + 1) / 20 : Math.round(soil * 20) / 20 }))}>+</button></div>
        {floor > 0 && (
          <div className="ctl"><span><span className="t1">Soil spend cap</span><span className="t2">most to spend on soil chemicals in a week · winning soil back costs far more than holding it</span></span>
            <button className="step" aria-label="Lower soil spend cap" onClick={() => act(E.setSoilCare(s, f.id, { cap: f.chemCap === undefined ? step * 2 : Math.max(0, f.chemCap - step) }))}>−</button><span className="v">{f.chemCap === undefined ? 'none' : usd(f.chemCap)}</span>
            <button className="step" aria-label="Raise soil spend cap" onClick={() => act(f.chemCap === undefined ? null : E.setSoilCare(s, f.id, { cap: f.chemCap + step }))}>+</button></div>
        )}
        {floor > 0 && f.chemCap !== undefined && <div className="pad" style={{ paddingTop: 0 }}><button className="lnk" onClick={() => act(E.setSoilCare(s, f.id, { cap: null }))}>clear the spend cap</button></div>}
        <div className="ctl"><span><span className="t1">Rest fields in winter</span><span className="t2">winter yield is {pct(ag.seasonalYieldMultiplier[3])} of normal · resting pays the crew {pct(0.3)} and wins back {pct(K.fallowRecoveryPerWeek * K.ticksPerQuarter, 1)} of soil, up to the {pct(f.site)} it was found at</span></span><span /><span className="v">{f.winterFallow ? 'on' : 'off'}</span>
          <button className="step" aria-label="Toggle winter rest" onClick={() => act(E.setSoilCare(s, f.id, { winterFallow: !f.winterFallow }))}>{f.winterFallow ? '−' : '+'}</button></div>
      </>
    );
  }
  if (E.isExtraction(f.recipe) && f.reserve !== undefined) {
    const left = E.reserveLeft(f), weeks = E.reserveWeeks(f), cost = E.prospectCost(f, s);
    const life = Number.isFinite(weeks) ? (weeks >= K.ticksPerYear ? `about ${(weeks / K.ticksPerYear).toFixed(1)} years at the normal take` : `about ${Math.round(weeks)} weeks at the normal take`) : 'holds at the normal take';
    if (E.isRenewable(f.recipe))
      return <div className="kv pad" style={{ fontSize: 11.5 }}><span>Living stock</span><span className={left < 0.5 ? 'bad' : ''}>{pct(left)} of full · grows back a normal week's take each week · a bigger crew runs it down</span></div>;
    return (
      <>
        <div className="kv pad" style={{ fontSize: 11.5 }}><span>Deposit</span><span className={left <= K.autoProspectAt ? 'bad' : ''}>{pct(left)} left · {life}</span></div>
        <div className="kv pad muted" style={{ fontSize: 11 }}><span>Grade now {pct(E.depositGrade(f))}, found at {pct(f.site)}</span><span>output slows below {pct(K.reserveTailShare)} left</span></div>
        <div className="ctl"><span><span className="t1">New deposit</span><span className="t2">{f.prospect ? `search under way · ${f.prospect.ticksLeft} wk left · the mine works the old deposit meanwhile` : `a search takes ${K.prospectTicks} weeks and replaces this deposit with what it finds: grade and size are a roll`}</span>{!f.prospect && <span className="cost">+ costs ${k(cost)}</span>}</span>
          <span /><span className="v">{f.prospect ? `${f.prospect.ticksLeft} wk` : 'search'}</span>
          <button className="step" aria-label="Prospect a new deposit" disabled={!!f.prospect || f.buildTicksLeft > 0 || !!f.retool} onClick={() => spend({ title: 'Search for a new deposit', label: 'SEARCH', cost: () => E.prospectCost(f, s), run: (credit) => E.prospect(s, f.id, undefined, { credit }) })}>+</button></div>
        <div className="ctl"><span><span className="t1">Search by itself</span><span className="t2">your COO orders the search when {pct(K.autoProspectAt)} of the deposit is left, if the cash is there</span></span><span /><span className="v">{f.autoProspect ? 'on' : 'off'}</span>
          <button className="step" aria-label="Toggle automatic prospecting" onClick={() => act(E.prospect(s, f.id, !f.autoProspect))}>{f.autoProspect ? '−' : '+'}</button></div>
      </>
    );
  }
  if (f.recipe === E.POWER) {
    const going = E.priceIn(s, E.POWER, f.city ?? 0), at = f.peaker?.minPrice ?? Math.round(going * 1.05), on = !!f.peaker?.on, step = Math.max(1, Math.round(def.referenceUnitPriceCents * 0.02));
    return (
      <>
        <div className="kv pad muted" style={{ fontSize: 11 }}><span>Power cannot be stored: what is not sold this week is gone</span><span>households want {pct(E.seasonalDemand(E.POWER, s.tick + 1))} of their yearly average this season</span></div>
        <div className="ctl"><span><span className="t1">Peaker reserve</span><span className="t2">{on && f.peaking ? <span className="good">switched in this week · </span> : ''}adds {pct(K.peakerExtra)} output while the city's going price is at or above the price below · the extra burns {K.peakerFuelMult}x the fuel</span></span><span /><span className="v">{on ? 'on' : 'off'}</span>
          <button className="step" aria-label="Toggle peaker reserve" onClick={() => act(E.setPeaker(s, f.id, !on, at))}>{on ? '−' : '+'}</button></div>
        {on && (
          <div className="ctl"><span><span className="t1">Switch in at</span><span className="t2">going price here is {price2(going)} per {def.unitLabel}</span></span>
            <button className="step" aria-label="Lower peaker price" onClick={() => act(E.setPeaker(s, f.id, true, at - step))}>−</button><span className="v">{price2(at)}</span>
            <button className="step" aria-label="Raise peaker price" onClick={() => act(E.setPeaker(s, f.id, true, at + step))}>+</button></div>
        )}
      </>
    );
  }
  return null;
}
