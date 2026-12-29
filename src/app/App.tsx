import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K, touchTuning } from '../data/constants.ts';
import { tunedRecipes } from '../data/balance.ts';
import * as E from '../engine/index.ts';
import type { GameState, Facility, Statements } from '../engine/index.ts';
import { GLOSSARY } from './glossary.ts';

const SAVE_KEY = 'capital-companies-sandbox-v1';
const usd = (c: number) => (c < 0 ? '-$' : '$') + Math.abs(Math.round(c / 100)).toLocaleString();
const usdK = (c: number) => {
  const d = Math.abs(c) / 100;
  const s = d >= 1e6 ? (d / 1e6).toFixed(2) + 'M' : d >= 1e4 ? (d / 1e3).toFixed(0) + 'k' : Math.round(d).toLocaleString();
  return (c < 0 ? '-$' : '$') + s;
};
const price = (c: number) => '$' + (c / 100).toLocaleString(undefined, { minimumFractionDigits: c < 100000 ? 2 : 0, maximumFractionDigits: c < 100000 ? 2 : 0 });
const pct = (x: number, d = 0) => (x * 100).toFixed(d) + '%';
const units = (milli: number) => (milli / 1000).toLocaleString(undefined, { maximumFractionDigits: milli < 100000 ? 1 : 0 });
const DOMAIN_LABEL: Record<string, string> = {
  ENERGY_UTILITIES: 'Energy', FOOD_BEV_HOSPITALITY: 'Food', MANUFACTURING_LOGISTICS: 'Manufacturing', TECH_SOFTWARE: 'Tech',
  REAL_ESTATE_CONSTRUCTION: 'Real estate', MEDIA_CREATIVE_RETAIL: 'Media & retail', FINANCIAL_SERVICES: 'Finance',
};

function load(): GameState | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    return raw ? (JSON.parse(raw) as GameState) : null;
  } catch {
    return null;
  }
}
function fresh(): GameState {
  const s = E.newGame(Math.floor(Math.random() * 1e9) + 1);
  E.refreshPrices(s);
  return s;
}

type Tab = 'brief' | 'ops' | 'markets' | 'finance' | 'personal';

export function App({ restored }: { restored: GameState | null }) {
  const game = useRef<GameState>(null as unknown as GameState);
  if (!game.current) game.current = restored ?? load() ?? fresh();
  const s = game.current;
  const [, setV] = useState(0);
  const [tab, setTab] = useState<Tab>('brief');
  const [toast, setToast] = useState('');
  const [auto, setAuto] = useState(0);
  const [tuning, setTuning] = useState(false);
  const [confirmNew, setConfirmNew] = useState(false);
  const [help, setHelp] = useState<string | null>(null);

  const commit = () => {
    try { localStorage.setItem(SAVE_KEY, JSON.stringify(game.current)); } catch { /* storage may be unavailable */ }
    setV((v) => v + 1);
  };
  const act = (r: string | null) => { if (r) setToast(r); commit(); };
  const step = (n: number) => {
    try { E.advance(game.current, n); } catch (e) { setToast('Engine error: ' + (e as Error).message); setAuto(0); }
    commit();
  };
  useEffect(() => { window.claude?.hot?.snapshot(() => ({ game: game.current })); }, []);
  useEffect(() => {
    if (!auto) return;
    const t = setInterval(() => step(1), auto);
    return () => clearInterval(t);
  });
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(''), 3500);
    return () => clearTimeout(t);
  }, [toast]);

  const d = E.dateOf(s.tick + 1);
  return (
    <div className="mx-auto flex h-full max-w-xl flex-col">
      <header className="border-b border-slate-700 bg-slate-900 px-3 pb-2 pt-2 text-xs">
        <div className="num flex flex-wrap items-center gap-x-2 text-slate-300">
          <span className="font-semibold text-sky-300">Y{d.year} M{d.month} W{d.week}</span>
          <span>{d.seasonName}</span><span>{E.macroPhase(s.tick + 1)}</span><span>Base {pct(K.baseRate, 1)}</span>
          <span className="ml-auto text-slate-500">Sandbox</span>
        </div>
        <div className="mt-1.5 flex gap-1 overflow-x-auto">
          {[[1, '+1 Wk'], [4, '+1 Mo'], [12, '+1 Qtr'], [48, '+1 Yr']].map(([n, label]) => (
            <Btn key={n} onClick={() => step(n as number)}>{label}</Btn>
          ))}
          <Btn active={auto > 0} onClick={() => setAuto(auto === 0 ? 800 : auto === 800 ? 200 : 0)}>
            {auto === 0 ? 'Auto' : auto === 800 ? 'Auto 1x' : 'Auto 4x'}
          </Btn>
          <Btn onClick={() => setTuning(true)}>Tune</Btn>
          <Btn onClick={() => setConfirmNew(true)}>New</Btn>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto px-3 py-3">
        {tab === 'brief' && <Brief s={s} go={setTab} />}
        {tab === 'ops' && <Ops s={s} act={act} />}
        {tab === 'markets' && <Markets s={s} />}
        {tab === 'finance' && <Finance s={s} act={act} help={setHelp} />}
        {tab === 'personal' && <Personal s={s} act={act} />}
      </main>

      {toast && <div className="absolute inset-x-0 bottom-16 mx-auto w-fit max-w-[90%] rounded bg-amber-500 px-3 py-2 text-sm font-medium text-slate-900 shadow-lg">{toast}</div>}
      <nav className="grid grid-cols-5 border-t border-slate-700 bg-slate-900 text-xs">
        {([['brief', 'Brief'], ['ops', 'Operations'], ['markets', 'Markets'], ['finance', 'Finance'], ['personal', 'Personal']] as [Tab, string][]).map(([k, label]) => (
          <button key={k} onClick={() => setTab(k)} className={'py-3 ' + (tab === k ? 'bg-slate-800 font-semibold text-sky-300' : 'text-slate-400')}>
            {label}{k === 'brief' && s.exceptions.length > 0 && <span className="ml-1 rounded-full bg-amber-500 px-1.5 text-[10px] text-slate-900">{s.exceptions.length}</span>}
          </button>
        ))}
      </nav>

      {help && <Sheet title={help} onClose={() => setHelp(null)}><p className="text-sm leading-relaxed text-slate-300">{GLOSSARY[help]}</p></Sheet>}
      {tuning && <Tuning onClose={() => { setTuning(false); commit(); }} />}
      {confirmNew && (
        <Sheet title="Start a new game?" onClose={() => setConfirmNew(false)}>
          <p className="mb-3 text-sm text-slate-300">This replaces the current company with a fresh one.</p>
          <Btn onClick={() => { game.current = fresh(); setConfirmNew(false); setAuto(0); setTab('brief'); commit(); }}>Start over</Btn>
        </Sheet>
      )}
    </div>
  );
}

// --- shared bits ------------------------------------------------------------------------
function Btn({ children, onClick, active, disabled }: { children: ReactNode; onClick: () => void; active?: boolean; disabled?: boolean }) {
  return (
    <button disabled={disabled} onClick={onClick}
      className={'whitespace-nowrap rounded border px-1.5 py-1.5 text-xs font-medium ' + (active ? 'border-sky-400 bg-sky-500/20 text-sky-200' : 'border-slate-600 bg-slate-800 text-slate-200 active:bg-slate-700')}>
      {children}
    </button>
  );
}
function Card({ title, children, right }: { title?: string; children: ReactNode; right?: ReactNode }) {
  return (
    <section className="mb-3 rounded-lg border border-slate-700 bg-slate-900/70 p-3">
      {(title || right) && <div className="mb-2 flex items-center justify-between"><h2 className="text-sm font-semibold text-slate-100">{title}</h2>{right}</div>}
      {children}
    </section>
  );
}
function Sheet({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-20 flex items-end justify-center bg-black/60" onClick={onClose}>
      <div className="max-h-[85%] w-full max-w-xl overflow-y-auto rounded-t-xl border border-slate-600 bg-slate-900 p-4" onClick={(e) => e.stopPropagation()}>
        <div className="mb-3 flex items-center justify-between"><h2 className="text-base font-semibold">{title}</h2><Btn onClick={onClose}>Close</Btn></div>
        {children}
      </div>
    </div>
  );
}
function Row({ label, value, bold, tone, onClick }: { label: string; value: string; bold?: boolean; tone?: 'good' | 'bad'; onClick?: () => void }) {
  return (
    <div onClick={onClick} className={'flex justify-between py-1 text-sm ' + (bold ? 'border-t border-slate-700 font-semibold ' : '') + (onClick ? 'cursor-pointer active:bg-slate-800' : '')}>
      <span className={onClick ? 'underline decoration-slate-600 decoration-dotted underline-offset-4' : ''}>{label}</span>
      <span className={'num ' + (tone === 'bad' ? 'text-rose-400' : tone === 'good' ? 'text-emerald-400' : '')}>{value}</span>
    </div>
  );
}
function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return <div className="rounded border border-slate-700 bg-slate-800/60 p-2"><div className="text-[11px] text-slate-400">{label}</div><div className="num text-base font-semibold">{value}</div>{sub && <div className="num text-[11px] text-slate-400">{sub}</div>}</div>;
}
function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return <svg width="56" height="18" />;
  const lo = Math.min(...data), hi = Math.max(...data), span = hi - lo || 1;
  const pts = data.map((v, i) => `${(i / (data.length - 1)) * 56},${17 - ((v - lo) / span) * 16}`).join(' ');
  return <svg width="56" height="18"><polyline points={pts} fill="none" stroke={data[data.length - 1] >= data[0] ? '#34d399' : '#fb7185'} strokeWidth="1.5" /></svg>;
}

// --- 1. Executive brief ----------------------------------------------------------------
function Brief({ s, go }: { s: GameState; go: (t: Tab) => void }) {
  const m = E.trailing(s, 4).income;
  const cu = E.complexity(s);
  const owed = -(s.ledger.taxesPayable + s.ledger.taxesDuePriorYear);
  return (
    <>
      <div className="mb-3 grid grid-cols-2 gap-2">
        <Stat label="Corporate cash" value={usd(s.ledger.cash)} sub={`Taxes owed ${usdK(owed)}`} />
        <Stat label="Founder net worth" value={usd(E.founderNetWorth(s))} />
        <Stat label="Revenue, last month" value={usdK(m.revenue)} />
        <Stat label="Net income, last month" value={usdK(m.netIncome)} sub={m.revenue ? `Margin ${pct(m.netIncome / m.revenue, 1)}` : undefined} />
      </div>
      <Card title="Organisation load" right={<span className="num text-xs text-slate-400">{cu.total.toFixed(0)} / {cu.cap} CU</span>}>
        <div className="h-2 overflow-hidden rounded bg-slate-700"><div className={'h-full ' + (cu.ratio > 1.5 ? 'bg-rose-500' : cu.ratio > 1 ? 'bg-amber-400' : 'bg-emerald-400')} style={{ width: Math.min(100, cu.ratio * 50) + '%' }} /></div>
        <p className="mt-2 text-xs text-slate-400">Admin overhead adds {pct(cu.adminRate, 1)} on top of wages and SG&A. It climbs steeply past 100% load.</p>
      </Card>
      <Card title="Exception inbox">
        {s.facilities.length === 0 && <p className="text-sm text-slate-300">You have {usd(s.ledger.cash)} of seed capital and no operations yet. <button className="text-sky-300 underline" onClick={() => go('ops')}>Build your first facility</button>, then advance the clock.</p>}
        {s.facilities.length > 0 && s.exceptions.length === 0 && <p className="text-sm text-slate-400">Nothing needs you. Operations are running inside their tolerances.</p>}
        {s.exceptions.map((e, i) => (
          <div key={i} className={'mb-1.5 rounded border-l-4 bg-slate-800/70 px-2 py-1.5 text-sm ' + (e.level === 'bad' ? 'border-rose-500' : e.level === 'warn' ? 'border-amber-400' : 'border-sky-400')}>{e.text}</div>
        ))}
      </Card>
    </>
  );
}

// --- 2. Operations ---------------------------------------------------------------------
function Ops({ s, act }: { s: GameState; act: (r: string | null) => void }) {
  const [picking, setPicking] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const stock = (Object.keys(s.inv) as ProductId[]).filter((id) => s.inv[id]!.qty > 0);
  const outputs = [...new Set(s.facilities.map((f) => f.recipe))];
  return (
    <>
      <Card title={`Facilities (${s.facilities.length})`} right={<Btn onClick={() => setPicking(true)}>Build new</Btn>}>
        {s.facilities.length === 0 && <p className="text-sm text-slate-400">No facilities yet.</p>}
        {s.facilities.map((f) => <FacilityCard key={f.id} s={s} f={f} open={open === f.id} toggle={() => setOpen(open === f.id ? null : f.id)} act={act} />)}
      </Card>
      {outputs.length > 0 && (
        <Card title="Selling prices">
          <p className="mb-2 text-xs text-slate-400">Your ask against the market price for your quality. Changes are published for the next cycle.</p>
          {outputs.map((id) => {
            const p = E.policyOf(s, id);
            const shown = p.pendingAskOffset ?? p.askOffset;
            const fl = s.flows[id];
            return (
              <div key={id} className="mb-2 border-b border-slate-800 pb-2 text-sm last:border-0">
                <div className="flex items-center justify-between">
                  <span>{RECIPES[id].name}</span>
                  <span className="flex items-center gap-1">
                    <Btn onClick={() => act(E.setAskOffset(s, id, shown - 0.01))}>-1%</Btn>
                    <span className="num w-14 text-center">{shown > 0 ? '+' : ''}{pct(shown)}</span>
                    <Btn onClick={() => act(E.setAskOffset(s, id, shown + 0.01))}>+1%</Btn>
                  </span>
                </div>
                <div className="num text-xs text-slate-400">
                  Market {price(E.priceOf(s, id))} · sold {units(fl?.sold ?? 0)} of {units(fl?.produced ?? 0)} made last week
                  {p.pendingAskOffset !== null && <span className="text-amber-300"> · published for next cycle</span>}
                </div>
              </div>
            );
          })}
        </Card>
      )}
      <Card title="Warehouse">
        {stock.length === 0 && <p className="text-sm text-slate-400">Empty.</p>}
        {stock.map((id) => {
          const h = s.inv[id]!;
          return <div key={id} className="flex justify-between py-0.5 text-sm"><span>{RECIPES[id].name}</span><span className="num text-slate-300">{units(h.qty)} {RECIPES[id].unitLabel} · Q{h.quality.toFixed(0)} · {usdK(h.cost)}</span></div>;
        })}
        <div className="mt-2 flex items-center justify-between text-xs text-slate-400">
          <span>Input stock target: {s.parTicks} weeks</span>
          <span className="flex gap-1"><Btn onClick={() => { s.parTicks = Math.max(1, s.parTicks - 1); act(null); }}>-</Btn><Btn onClick={() => { s.parTicks = Math.min(8, s.parTicks + 1); act(null); }}>+</Btn></span>
        </div>
      </Card>
      {picking && <BuildPicker s={s} onClose={() => setPicking(false)} act={act} />}
    </>
  );
}

function FacilityCard({ s, f, open, toggle, act }: { s: GameState; f: Facility; open: boolean; toggle: () => void; act: (r: string | null) => void }) {
  const def = RECIPES[f.recipe];
  const e = E.estimate(s, f.recipe, f.level, f.shifts, false);
  const building = f.buildTicksLeft > 0;
  return (
    <div className="mb-2 rounded border border-slate-700 bg-slate-800/50">
      <button onClick={toggle} className="flex w-full items-center justify-between px-2 py-2 text-left">
        <span><span className="text-sm font-medium">{def.facilityName}</span><span className="block text-xs text-slate-400">{def.name} · L{f.level} · {f.shifts} shift{f.shifts > 1 ? 's' : ''}</span></span>
        <span className="num text-right text-xs">
          {building ? <span className="text-amber-300">Building, {f.buildTicksLeft} wk</span> : f.paused ? <span className="text-slate-400">Paused</span> : (
            <><span className={f.lastUtil < 0.85 ? 'text-amber-300' : 'text-emerald-400'}>{pct(f.lastUtil)} used</span><span className="block text-slate-400">Q{f.lastQuality.toFixed(0)} · cond {pct(f.condition)}</span></>
          )}
        </span>
      </button>
      {open && (
        <div className="border-t border-slate-700 px-2 py-2 text-sm">
          {f.lastNote && <p className="mb-2 text-xs text-amber-300">{f.lastNote}</p>}
          <div className="num mb-2 grid grid-cols-2 gap-x-3 text-xs text-slate-300">
            <span>Weekly revenue {usdK(e.weeklyRevenue)}</span><span>Materials {usdK(e.materials)}</span>
            <span>Wages {usdK(e.wages)}</span><span>Est. after-tax {usdK(e.afterTax)}/wk</span>
            <span>Site grade {pct(f.site)}</span><span>Book value {usdK(f.book - f.accumDep)}</span>
          </div>
          <div className="mb-2 flex items-center justify-between"><span>Shifts</span><span className="flex gap-1">{[1, 2, 3].map((n) => <Btn key={n} active={f.shifts === n} onClick={() => act(E.configure(s, f.id, { shifts: n as 1 | 2 | 3 }))}>{n}</Btn>)}</span></div>
          <div className="mb-2 flex items-center justify-between"><span>Pay stance</span><span className="flex gap-1">{(['budget', 'standard', 'elite'] as const).map((st) => <Btn key={st} active={f.stance === st} onClick={() => act(E.configure(s, f.id, { stance: st }))}>{st}</Btn>)}</span></div>
          <label className="mb-2 block"><span className="flex justify-between"><span>Condition floor</span><span className="num">{pct(f.maintFloor)}</span></span>
            <input type="range" min={0} max={100} step={5} value={Math.round(f.maintFloor * 100)} className="w-full" onChange={(ev) => act(E.configure(s, f.id, { maintFloor: Number(ev.target.value) / 100 }))} /></label>
          {def.qualityWeights.agChem !== undefined && (
            <div className="mb-2 flex items-center justify-between"><span>Use farm chemicals</span><Btn active={f.useOptional} onClick={() => act(E.configure(s, f.id, { useOptional: !f.useOptional }))}>{f.useOptional ? 'On' : 'Off'}</Btn></div>
          )}
          <div className="flex flex-wrap gap-1.5">
            <Btn disabled={building} onClick={() => act(E.upgrade(s, f.id))}>Upgrade to L{f.level + 1} · {usdK(E.upgradeCost(s, f))}</Btn>
            <Btn onClick={() => act(E.configure(s, f.id, { paused: !f.paused }))}>{f.paused ? 'Resume' : 'Pause'}</Btn>
            <Btn onClick={() => act(E.divest(s, f.id))}>Divest · {usdK(Math.round((f.book - f.accumDep) * K.divestRecovery))}</Btn>
          </div>
        </div>
      )}
    </div>
  );
}

function BuildPicker({ s, onClose, act }: { s: GameState; onClose: () => void; act: (r: string | null) => void }) {
  const [q, setQ] = useState('');
  const [domain, setDomain] = useState('');
  const [sel, setSel] = useState<ProductId | null>(null);
  const T = tunedRecipes();
  const funds = s.ledger.cash + E.creditAvailable(s);
  const rows = useMemo(() => ALL_PRODUCT_IDS.map((id) => ({ id, e: E.estimate(s, id) })).sort((a, b) => a.e.capex - b.e.capex), [s, s.tick, s.facilities.length]);
  const shown = rows.filter((r) => (!domain || RECIPES[r.id].domain === domain) && (RECIPES[r.id].name + RECIPES[r.id].facilityName).toLowerCase().includes(q.toLowerCase()));
  if (sel) {
    const def = RECIPES[sel], t = T[sel], e = E.estimate(s, sel);
    return (
      <Sheet title={def.facilityName} onClose={onClose}>
        <p className="mb-2 text-sm text-slate-300">Makes {def.name}: {units(t.capacityMilli)} {def.unitLabel} a week per shift, with a crew of {(t.fteTenths / 10).toFixed(1)}.</p>
        <div className="mb-2 text-xs text-slate-400">Inputs per {def.unitLabel}</div>
        {t.inputs.length === 0 && <p className="text-sm text-slate-400">None.</p>}
        {t.inputs.map((i) => <Row key={i.productId} label={RECIPES[i.productId].name + (i.optional ? ' (optional)' : '')} value={`${i.qty.toFixed(2)} × ${price(E.priceOf(s, i.productId))}`} />)}
        <div className="mt-3 text-xs text-slate-400">Weekly estimate at today's prices, one shift</div>
        <Row label="Revenue" value={usd(e.weeklyRevenue)} /><Row label="Materials" value={usd(-e.materials)} /><Row label="Wages" value={usd(-e.wages)} />
        <Row label="Maintenance, depreciation, overhead, property tax" value={usd(-(e.maintenance + e.depreciation + e.overhead + e.propertyTax))} />
        <Row label="Estimated after-tax profit" value={usd(e.afterTax)} bold tone={e.afterTax > 0 ? 'good' : 'bad'} />
        <Row label="Return on build cost, per year" value={pct(e.roic, 1)} />
        <div className="mt-3 flex gap-2"><Btn onClick={() => setSel(null)}>Back</Btn>
          <Btn disabled={e.capex > funds} onClick={() => { const r = E.build(s, sel); act(r); if (!r) onClose(); }}>Build for {usd(e.capex)} · {K.buildTicks} weeks</Btn></div>
      </Sheet>
    );
  }
  return (
    <Sheet title="Build a facility" onClose={onClose}>
      <p className="mb-2 text-xs text-slate-400">Cash and unused credit: {usd(funds)}. Each extra site costs {pct(K.capexBeta)} more than the last.</p>
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search" className="mb-2 w-full rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm" />
      <div className="mb-2 flex flex-wrap gap-1"><Btn active={!domain} onClick={() => setDomain('')}>All</Btn>{Object.entries(DOMAIN_LABEL).map(([k, v]) => <Btn key={k} active={domain === k} onClick={() => setDomain(k)}>{v}</Btn>)}</div>
      {shown.map(({ id, e }) => (
        <button key={id} onClick={() => setSel(id)} className={'mb-1 flex w-full items-center justify-between rounded border border-slate-700 px-2 py-1.5 text-left ' + (e.capex > funds ? 'opacity-50' : 'bg-slate-800/60')}>
          <span><span className="text-sm">{RECIPES[id].facilityName}</span><span className="block text-xs text-slate-400">{RECIPES[id].name}</span></span>
          <span className="num text-right text-xs"><span className="block">{usdK(e.capex)}</span><span className={e.roic > 0.15 ? 'text-emerald-400' : e.roic > 0 ? 'text-slate-300' : 'text-rose-400'}>{pct(e.roic)} / yr</span></span>
        </button>
      ))}
    </Sheet>
  );
}

// --- 3. Markets ------------------------------------------------------------------------
function Markets({ s }: { s: GameState }) {
  const [domain, setDomain] = useState('');
  const [sel, setSel] = useState<ProductId | null>(null);
  const T = tunedRecipes();
  const ids = ALL_PRODUCT_IDS.filter((id) => !domain || RECIPES[id].domain === domain);
  return (
    <>
      <div className="mb-2 flex flex-wrap gap-1"><Btn active={!domain} onClick={() => setDomain('')}>All</Btn>{Object.entries(DOMAIN_LABEL).map(([k, v]) => <Btn key={k} active={domain === k} onClick={() => setDomain(k)}>{v}</Btn>)}</div>
      <Card>
        {ids.map((id) => {
          const p = E.priceOf(s, id), ref = RECIPES[id].referenceUnitPriceCents, ch = p / ref - 1;
          return (
            <button key={id} onClick={() => setSel(id)} className="flex w-full items-center justify-between border-b border-slate-800 py-1.5 text-left text-sm last:border-0">
              <span className="min-w-0 flex-1 truncate">{RECIPES[id].name}<span className="ml-1 text-xs text-slate-500">{id}</span></span>
              <Spark data={s.market.history[id] ?? []} />
              <span className="num w-24 text-right">{price(p)}</span>
              <span className={'num w-12 text-right text-xs ' + (ch >= 0 ? 'text-emerald-400' : 'text-rose-400')}>{ch >= 0 ? '+' : ''}{pct(ch)}</span>
            </button>
          );
        })}
      </Card>
      {sel && (
        <Sheet title={RECIPES[sel].name} onClose={() => setSel(null)}>
          <Row label="Market price" value={`${price(E.priceOf(s, sel))} per ${RECIPES[sel].unitLabel}`} />
          <Row label="Reference price" value={price(RECIPES[sel].referenceUnitPriceCents)} />
          <Row label="Weekly market volume" value={units(T[sel].depthMilli)} />
          <Row label="Made in" value={RECIPES[sel].facilityName} />
          <div className="mt-2 text-xs text-slate-400">Made from</div>
          <p className="text-sm">{T[sel].inputs.map((i) => RECIPES[i.productId].name).join(', ') || 'No inputs'}</p>
          <div className="mt-2 text-xs text-slate-400">Used in</div>
          <p className="text-sm">{ALL_PRODUCT_IDS.filter((id) => T[id].inputs.some((i) => i.productId === sel)).map((id) => RECIPES[id].name).join(', ') || 'Sold to end customers'}</p>
        </Sheet>
      )}
    </>
  );
}

// --- 4. Corporate finance --------------------------------------------------------------
function Finance({ s, act, help }: { s: GameState; act: (r: string | null) => void; help: (k: string) => void }) {
  const [period, setPeriod] = useState(4);
  const [amount, setAmount] = useState('50000');
  const st: Statements = period === 0 ? E.sinceStart(s) : E.trailing(s, period);
  const i = st.income, b = st.balance, c = st.cash;
  const cents = Math.round(Number(amount) * 100) || 0;
  const L = (label: string, v: number, opts: { bold?: boolean; neg?: boolean } = {}) =>
    <Row label={label} value={usd(opts.neg ? -v : v)} bold={opts.bold} tone={opts.bold ? ((opts.neg ? -v : v) < 0 ? 'bad' : undefined) : undefined} onClick={GLOSSARY[label] ? () => help(label) : undefined} />;
  return (
    <>
      <div className="mb-2 flex gap-1">{[[4, 'Month'], [12, 'Quarter'], [48, 'Year'], [0, 'All time']].map(([n, l]) => <Btn key={n} active={period === n} onClick={() => setPeriod(n as number)}>{l}</Btn>)}</div>
      <Card title="Income statement" right={<span className="text-xs text-slate-500">Tap a line to learn it</span>}>
        {L('Revenue', i.revenue)}{L('Cost of goods sold', i.cogs, { neg: true })}{L('Gross profit', i.grossProfit, { bold: true })}
        {L('Wages', i.wages, { neg: true })}{L('Maintenance', i.maintenance, { neg: true })}{L('SG&A and admin', i.sga, { neg: true })}
        {L('Depreciation', i.depreciation, { neg: true })}{L('Property tax', i.propertyTax, { neg: true })}{L('Operating profit (EBIT)', i.ebit, { bold: true })}
        {L('Interest', i.interest, { neg: true })}{i.disposal !== 0 && L('Loss on disposals', i.disposal, { neg: true })}
        {L('Pre-tax profit', i.pretax, { bold: true })}{L('Income tax', i.incomeTax, { neg: true })}{L('Net income', i.netIncome, { bold: true })}
      </Card>
      <Card title="Balance sheet">
        {L('Cash', b.cash)}{L('Inventory', b.inventory)}{L('Facilities (net)', b.netPpe)}{L('Total assets', b.totalAssets, { bold: true })}
        {L('Credit line', b.revolver)}{b.overdraft > 0 && L('Overdraft', b.overdraft)}{b.taxLoan > 0 && L('Government tax loan', b.taxLoan)}
        {L('Taxes payable', b.taxesPayable)}{L('Taxes due (prior year)', b.taxesDuePriorYear)}{L('Total liabilities', b.totalLiabilities, { bold: true })}
        {L('Paid-in capital', b.paidIn)}{L('Retained earnings', b.retained)}{L('Total equity', b.equity, { bold: true })}
      </Card>
      <Card title="Cash flow">
        {L('Cash from operations', c.operating)}{L('Cash from investing', c.investing)}{L('Cash from financing', c.financing)}{L('Net change in cash', c.net, { bold: true })}
      </Card>
      <Card title="Taxes">
        <Row label="Accrued this year" value={usd(b.taxesPayable)} />
        <Row label="Due from last year" value={usd(b.taxesDuePriorYear)} tone={b.taxesDuePriorYear > 0 ? 'bad' : undefined} />
        {b.taxesDuePriorYear > 0 && <p className="my-1 text-xs text-amber-300">{s.tax.graceTicksLeft} weeks left before it becomes a Government Tax Loan at {pct(K.baseRate + K.taxLoanSpread, 1)} plus a {pct(K.taxLoanFee)} fee.</p>}
        <div className="mt-2"><Btn disabled={b.taxesDuePriorYear <= 0} onClick={() => act(E.payTaxes(s))}>Pay {usd(b.taxesDuePriorYear)} now</Btn></div>
      </Card>
      <Card title="Credit line">
        <Row label="Borrowing base" value={usd(E.creditLimit(s))} /><Row label="Drawn" value={usd(b.revolver)} /><Row label="Rate" value={pct(K.baseRate + K.revolverSpread, 1)} />
        <div className="mt-2 flex items-center gap-1.5"><span className="text-sm">$</span>
          <input id="credit-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} className="num w-28 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm" />
          <Btn onClick={() => act(E.borrow(s, cents))}>Borrow</Btn><Btn onClick={() => act(E.repay(s, cents))}>Repay</Btn></div>
      </Card>
    </>
  );
}

// --- 5. Personal ledger ----------------------------------------------------------------
function Personal({ s, act }: { s: GameState; act: (r: string | null) => void }) {
  const [amount, setAmount] = useState('10000');
  const cents = Math.round(Number(amount) * 100) || 0;
  return (
    <>
      <Card title="Founder">
        <Row label="Personal cash" value={usd(s.personal.cash)} /><Row label="Invested in the company" value={usd(s.personal.invested)} />
        <Row label="Dividends received" value={usd(s.personal.dividends)} /><Row label="Company book equity" value={usd(E.equity(s.ledger))} />
        <Row label="Net worth" value={usd(E.founderNetWorth(s))} bold />
      </Card>
      <Card title="Move money across the corporate veil">
        <p className="mb-2 text-xs text-slate-400">Personal and corporate cash are separate. Money crosses only as an equity injection or a dividend.</p>
        <div className="flex items-center gap-1.5"><span className="text-sm">$</span>
          <input id="veil-amount" inputMode="numeric" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))} className="num w-28 rounded border border-slate-600 bg-slate-800 px-2 py-1.5 text-sm" />
          <Btn onClick={() => act(E.inject(s, cents))}>Inject</Btn><Btn onClick={() => act(E.payDividend(s, cents))}>Pay dividend</Btn></div>
      </Card>
      <Card title="Not in this slice yet"><p className="text-sm text-slate-400">Brokerage, specialist jobs, degrees and the exit screen come with later milestones.</p></Card>
    </>
  );
}

// --- Dev tuning drawer -----------------------------------------------------------------
function Tuning({ onClose }: { onClose: () => void }) {
  const [, bump] = useState(0);
  const keys = (Object.keys(K) as (keyof typeof K)[]).filter((k) => typeof K[k] === 'number');
  return (
    <Sheet title="Dev tuning" onClose={onClose}>
      <p className="mb-2 text-xs text-slate-400">Live values from constants.ts. Changes apply from the next tick and are not saved with the game.</p>
      {keys.map((k) => (
        <label key={k} className="flex items-center justify-between py-0.5 text-sm"><span className="text-slate-300">{k}</span>
          <input defaultValue={String(K[k])} inputMode="decimal" className="num w-28 rounded border border-slate-600 bg-slate-800 px-2 py-1 text-right text-sm"
            onBlur={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) { (K as unknown as Record<string, number>)[k] = v; touchTuning(); bump((x) => x + 1); } }} /></label>
      ))}
    </Sheet>
  );
}
