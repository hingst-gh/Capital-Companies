/** The OPS tab: our buildings, side by side too, land, prices and stock. Laid out as in the sandbox (`src/app/App.tsx` and `LandOps.tsx`). */
import { Fragment, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Pick, SettingsNote, Step, Switch } from '../controls.tsx';
import { useDesktop, useTap } from '../desktop.ts';
import { bare, clean, count, money, one, pct, price, qty, usd } from '../format.ts';
import { ResearchList } from '../../research/parts.tsx';
import { floorWords } from '../../stores/parts.tsx';
import { RoyaltyStep } from './Licences.tsx';
import { ResearchSales } from './researchSale.tsx';
import { districtName, productOf as entryOf, rules, upgradeName } from '../catalog.ts';
import { SETTINGS, chosen } from '../setting.ts';
import type { Shelf } from '../setting.ts';
import type { PlayerView } from '../types.ts';
import { Badge, Chev, Choice, Held, Kpi, Sec, SubNav, opens, useKept } from '../ui.tsx';
import { Build } from './Build.tsx';
import { Facility } from './Facility.tsx';
import { AskRow, BuyWindow, SalesByPrice, StockRow } from './Goods.tsx';
import { Land } from './Land.tsx';
import { ListedMachines, ListedWindow } from './UsedMachines.tsx';
import type { ListedAsk } from './UsedMachines.tsx';
import { StockTargets, hasTargets, toTargets } from './Targets.tsx';
import { Team } from './Team.tsx';
import type { Prefs } from '../ui.tsx';
import { BoostLines, FinishWindow, SiteTimer, SourceBar } from './Quickstart.tsx';
import type { Goal } from './Quickstart.tsx';
import { cityOf, condition, failing, goodsOf, isLab, isStore, loses, marketOf, onClearance, optional, periodLabel, productOf, running, shelfOf, siteName, siteTag, storable, userName, workOf } from './look.ts';
import type { Period, Site } from './look.ts';

const TABS = ['SITES', 'COMPARE', 'BUILD', 'LAND', 'PRICES', 'STOCK', 'TEAM'] as const;
export type OpsTab = (typeof TABS)[number];
/** What is open first: a sub-tab, a building, and in either the row whose detail shows. Without them it is the sub-tab the player had open last. */
export function Ops({ v, prefs, setPrefs, start, site, chosen }: { v: PlayerView; /** What the device remembers of these screens. */ prefs?: Prefs; setPrefs?: (p: Partial<Prefs>) => void; start?: OpsTab; site?: number; chosen?: string }) {
  const [kept, setTab] = useKept<OpsTab>('ops', 'SITES'), [first, setFirst] = useState(start), [open, setOpen] = useState<number | null>(site ?? null), f = v.me.facilities.find((x) => x.id === open), tab = first ?? kept, [plot, setPlot] = useState<number | null>(null);
  const go = (t: OpsTab) => { setFirst(undefined); setPlot(null); setTab(t); };
  const wide = useDesktop();
  if (f) return <><Facility key={f.id} v={v} f={f} chosen={chosen} back={() => setOpen(null)} />{wide && <><SwitchStrip v={v} at={f.id} open={setOpen} /><SubNav tabs={TABS} value="SITES" set={(t) => { setOpen(null); go(t); }} /></>}</>;
  return (
    <>
      {tab === 'LAND' ? <Land v={v} chosen={chosen} openSite={setOpen} build={(id) => { go('BUILD'); setPlot(id); }} /> : <div className="body">
        {tab === 'SITES' && <Sites v={v} openSite={setOpen} compare={() => go('COMPARE')} build={() => go('BUILD')} />}
        {tab === 'BUILD' && <Build key={plot ?? 'any'} v={v} open={prefs?.buildOpen} keep={(buildOpen) => setPrefs?.({ buildOpen })} plot={plot} chosen={chosen} done={() => go('SITES')} />}
        {tab === 'COMPARE' && <Compare v={v} openSite={setOpen} />}
        {tab === 'PRICES' && <Prices v={v} />}
        {tab === 'STOCK' && <Stock v={v} chosen={chosen} />}
        {tab === 'TEAM' && <Team v={v} chosen={chosen} />}
      </div>}
      <SubNav tabs={TABS} value={tab} set={go} />
    </>
  );
}

/** On a desktop: every building over the open one, to go from one to the next. */
function SwitchStrip({ v, at, open }: { v: PlayerView; at: number; open: (id: number) => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { box.current?.querySelector('.on')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [at]);
  return (
    <div className="sites-strip" ref={box} role="group" aria-label="Buildings">{v.me.facilities.map((f) => {
      const building = f.buildTicksLeft > 0, run = running(f), r = f.results.month;
      return <button key={f.id} className={f.id === at ? 'on' : ''} aria-current={f.id === at} onClick={() => open(f.id)}>
        <b>{siteName(f)}</b><span className={!building && run && f.lastUtil < 0.85 ? 'bad' : ''}>{building ? `${f.buildTicksLeft}w` : run ? pct(f.lastUtil, 0) : '—'}</span>
        <i>{cityOf(v, f.city)}</i><span className={loses(f, r.contribution) ? 'bad' : ''}>{building ? '' : r.ticks ? bare(r.contribution) : '—'}</span>
      </button>;
    })}</div>
  );
}

// --- sites ----------------------------------------------------------------------------------
function Sites({ v, openSite, compare, build }: { v: PlayerView; openSite: (id: number) => void; compare: () => void; build: () => void }) {
  const [finishing, finish] = useState<Goal | null>(null);
  const { facilities: all, company: { load } } = v.me, live = all.filter(running), sum = (of: (f: Site) => number | null): number => all.reduce((a, f) => a + (of(f) ?? 0), 0);
  // Buildings stand together by city and district.
  const places = new Map<string, Site[]>();
  for (const f of all) { const home = f.land?.district ?? entryOf(f.recipe)?.building.homeDistrict, at = `${cityOf(v, f.city)}${home ? ` · ${districtName(home)}` : ''}`; places.set(at, [...(places.get(at) ?? []), f]); }
  return (
    <>
      <div className="kpis">
        <Kpi label="Sites" value={String(all.length)} sub={`${new Set(all.filter((f) => !f.lab).map((f) => f.recipe)).size} product${new Set(all.filter((f) => !f.lab).map((f) => f.recipe)).size === 1 ? '' : 's'}`} />
        <Kpi label="Avg util" value={live.length ? pct(live.reduce((a, f) => a + f.lastUtil, 0) / live.length, 0) : 'n/a'} />
        <Kpi label="Employees" value={one(sum((f) => f.employees))} sub={`${count(sum((f) => f.hours))} h/wk`} />
        <Kpi label="CU load" value={`${count(load.total)}/${one(load.cap)}`} sub={`drag ${pct(load.adminRate)}`} tone={load.ratio > 1 ? 'amber' : ''} />
      </div>
      <SourceBar v={v} />
      {all.length > 0 && <div className="tw" style={{ paddingTop: 4, paddingBottom: 0 }}><table className="t">
        <thead><tr><th scope="col">Facility</th><th scope="col">Util</th><th scope="col">Cond</th><th scope="col">Contrib</th><th scope="col" style={{ width: 14 }} /></tr></thead>
        <tbody>{[...places].map(([at, here]) => <Fragment key={at}><tr className="grp-row"><th scope="rowgroup" colSpan={3}>{at}</th><td colSpan={2}>{here.length} SITE{here.length === 1 ? '' : 'S'}</td></tr>{here.map((f) => {
          const building = f.buildTicksLeft > 0, tag = building ? null : siteTag(f), r = f.results.month, run = running(f);
          return (
            <Fragment key={f.id}><tr className={'tap' + (building ? ' open-below' : '')} {...opens(() => openSite(f.id))}>
              <th scope="row"><span style={{ fontSize: 13, fontWeight: 600 }}>{siteName(f)}</span><br /><span className="tag muted">{workOf(f)}</span>{tag && <span className={'tag ' + tag.tone}> {tag.text}</span>}</th>
              <td className={run && f.lastUtil < 0.85 ? 'bad' : ''}>{building ? '' : run ? pct(f.lastUtil, 0) : '—'}</td>
              <td className={failing(f) ? 'bad' : ''}>{building ? '' : condition(f)}</td>
              <td className={loses(f, r.contribution) ? 'bad' : f.lab ? '' : 'good'} style={{ fontWeight: 600 }}>{building ? '' : r.ticks ? bare(r.contribution) : '—'}</td>
              <td className="muted"><Chev /></td>
            </tr>{building && <tr className="under"><td colSpan={5}><SiteTimer v={v} f={f} finish={finish} /></td></tr>}</Fragment>
          );
        })}</Fragment>)}</tbody>
      </table></div>}
      <BoostLines v={v} />
      <Research v={v} open={openSite} />
      {all.length === 0 && <div className="pad sub">No sites yet. Build the first one, or order a survey under LAND to find good ground for it.</div>}
      <div className="pad muted" style={{ fontSize: 11.5 }}>CONTRIB · {periodLabel(v, 'month')}: output at market price less the building's own costs. Overhead, interest and tax stay with the company.</div>
      <div className="acts"><button className="btn pri" onClick={build}>+ BUILD</button><button className="btn" disabled={all.length < 2} onClick={compare}>COMPARE P&L</button></div>
      {finishing && <FinishWindow goal={finishing} onClose={() => finish(null)} />}
    </>
  );
}

/** What the company has researched, and the labs that work on it. Nothing without either. */
function Research({ v, open }: { v: PlayerView; open: (id: number) => void }) {
  const known = v.me.research as Partial<PlayerView['me']['research']>, labs = v.me.facilities.filter((f) => f.lab), ids = new Set([...Object.keys(known).filter((id) => (known[id]!.quality ?? 0) > 0), ...labs.flatMap((f) => f.lab!.product ?? [])]);
  const sale = v.me.researchSale, sells = Object.keys(sale.own).length + sale.offers.length + sale.lots.length > 0;
  return (ids.size > 0 || sells) && <><Sec title="Research" right="as of last week" /><ResearchList open={open} rows={[...ids].map((id) => ({ product: id, name: productOf(id), quality: known[id]?.quality ?? 0, share: known[id]?.share ?? 0, labs: labs.filter((f) => f.lab!.product === id).map((f) => ({ id: f.id, name: `${siteName(f)}, ${cityOf(v, f.city)}` })) }))} />
    {[...ids].filter((id) => v.me.licences.offered[id] && (v.me.licences.offered[id].royalty !== null || labs.some((f) => f.lab!.product === id))).map((id) => <RoyaltyStep key={id} v={v} id={id} name={`License for ${productOf(id)}`} />)}
    {sells && <ResearchSales v={v} />}</>;
}

// --- compare --------------------------------------------------------------------------------
type Results = Site['results'][Period];
const ROWS: [string, (r: Results, f: Site) => string, ((r: Results, f: Site) => string)?, boolean?][] = [
  ['Output value', (r) => bare(r.output)],
  ['Materials', (r) => bare(-r.materials)], ['Wages', (r) => bare(-r.wages)], ['Upkeep', (r) => bare(-r.maintenance)],
  ['Depreciation', (r) => bare(-r.depreciation)], ['Property tax', (r) => bare(-r.propertyTax)], ['Land rent', (r) => bare(-r.rent)],
  ['Contribution', (r) => bare(r.contribution), (r, f) => (loses(f, r.contribution) ? 'bad' : f.lab ? '' : 'good'), true],
  ['Margin', (r, f) => (f.lab ? '–' : pct(r.margin)), (r) => (r.margin < 0 ? 'bad' : '')],
  ['Return on book', (r, f) => (f.lab ? '–' : pct(r.returnOnBook)), (r, f) => (r.returnOnBook < 0 && !f.lab ? 'bad' : '')],
  ['Employees', (_, f) => one(f.employees)], ['Hours a week', (_, f) => count(f.hours)],
  ['Machines', (_, f) => (f.machines ? one(f.machines.count).replace('.0', '') : 'none')],
  ['Utilisation', (_, f) => pct(f.lastUtil, 0)], ['Machines Q', (_, f) => condition(f)],
];
/** Up to four buildings side by side, the weakest first until the player chooses. */
function Compare({ v, openSite }: { v: PlayerView; openSite: (id: number) => void }) {
  const [period, setPeriod] = useKept<Period>('compare-period', 'month'), [chosen, setChosen] = useKept<(number | null)[]>('compare-sites', []), all = v.me.facilities;
  const worst = [...all].sort((a, b) => Number(!!a.lab) - Number(!!b.lab) || a.results[period].contribution - b.results[period].contribution).map((f) => f.id);
  const slots = [0, 1, 2, 3].map((n) => { const id = chosen[n]; return id === null ? null : id !== undefined && all.some((f) => f.id === id) ? id : worst[n] ?? null; });
  const cols = slots.flatMap((id) => all.find((f) => f.id === id) ?? []);
  return (
    <>
      <Sec title="Compare buildings" right={periodLabel(v, period)} />
      <div className="pad" style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 6, paddingTop: 0 }}>
        {slots.map((id, n) => (
          <select key={n} className="inp" aria-label={`Building ${n + 1}`} value={id ?? ''} onChange={(e) => setChosen(slots.map((x, i) => (i === n ? (e.target.value === '' ? null : Number(e.target.value)) : x)))}>
            <option value="">None</option>
            {all.map((f) => <option key={f.id} value={f.id} disabled={slots.includes(f.id) && f.id !== id}>{`${siteName(f)} #${f.id}`}</option>)}
          </select>
        ))}
      </div>
      <div className="pad" style={{ paddingTop: 0 }}><Choice label="Period" value={period} set={setPeriod} options={[['month', 'MONTH'], ['quarter', 'QTR'], ['year', 'YEAR']]} /></div>
      {cols.length === 0 ? <div className="pad sub">Build a facility to compare.</div> : (
        <div className="tw sideways"><table className="t">
          <thead><tr><th scope="col">Line</th>{cols.map((f) => <th scope="col" key={f.id}><button className="co-name" onClick={() => openSite(f.id)}>{userName(f.recipe).split(' ')[0].slice(0, 7)} #{f.id}</button></th>)}</tr></thead>
          <tbody>{ROWS.map(([label, get, tone, bold]) => (
            <tr key={label} className={bold ? 'b' : ''}><th scope="row">{label}</th>{cols.map((f) => <td key={f.id} className={tone?.(f.results[period], f)}>{get(f.results[period], f)}</td>)}</tr>
          ))}</tbody>
        </table></div>
      )}
      <div className="pad muted" style={{ fontSize: 11.5 }}>Output and materials are valued at market price, so a building that supplies your other buildings is judged as if it sold at market. Admin overhead, interest and income tax are not allocated.</div>
    </>
  );
}

// --- prices ---------------------------------------------------------------------------------
const plus = (x: number): string => clean(pct(x, 1, true));
/** One good on our store shelves: the going price, a markup on cost, or a fixed price. */
function ShelfRow({ v, id }: { v: PlayerView; id: string }) {
  const g = goodsOf(v, id), going = marketOf(v, id)?.shelfPrice ?? null;
  if (!g) return null;
  const of = SETTINGS.shelf(id), { markup, price: fixed } = chosen(v, of)!, held = g.stock && g.stock.qty > 0 ? g.stock : null, cost = held && (held.cost * 1000) / held.qty;
  // A good we make is marked up from our own wholesale price; one we buy in, from what the stock cost us.
  const own = v.me.facilities.some((f) => f.recipe === id), basis = own ? g.price : cost ?? marketOf(v, id)?.price ?? null, shelf = g.shelfPrice ?? going, first = basis !== null && basis > 0 && shelf !== null ? Math.round((shelf / basis - 1) * 100) / 100 : 0;
  const off = onClearance(v, id), rule = fixed !== null ? `Fixed price: stays at ${price(fixed)} whatever our cost or the market does.` : markup !== null ? `Markup on ${own ? 'our wholesale price' : 'cost'}: it moves when that moves.` : 'Going: matches other stores for this quality, never below cost.';
  const say = (x: Shelf): string => (x.price !== null ? price(x.price) : x.markup !== null ? `${plus(x.markup)} on cost` : 'going price');
  return (
    <>
      <Pick<Shelf> v={v} of={of} name={productOf(id)} label={`${productOf(id)}: how its shelf price is set`} show={say} options={[['going', 'GOING'], ['markup', 'MARKUP'], ['fixed', 'FIXED']]} get={(x) => (x.price !== null ? 'fixed' : x.markup !== null ? 'markup' : 'going')}
        put={(key) => (key === 'going' ? { markup: null, price: null } : key === 'markup' ? { markup: markup ?? first, price: null } : shelf === null ? undefined : { markup: null, price: fixed ?? shelf })}
        notes={[<>shelf {price(g.shelfPrice)} · going {price(going)} at usual Q{cost !== null && ` · cost ${price(cost)}`} · sold {qty(g.lastWeek?.retail ?? 0)} · stock {qty(held?.qty ?? 0)}</>, rule, off && <span className="amber">{off}</span>]} />
      {fixed !== null ? <Step<Shelf> v={v} of={of} quiet name="Shelf price" label={`${productOf(id)} shelf price`} range="unitPrice" typed={100} get={(x) => x.price} put={(n) => ({ markup: null, price: n })} show={price} />
        : markup !== null && <Step<Shelf> v={v} of={of} quiet name={own ? 'Markup on our wholesale price' : 'Markup on cost'} label={`${productOf(id)} shelf markup`} range="shelfMarkup" get={(x) => x.markup} put={(n) => ({ markup: n, price: null })} show={plus} />}
    </>
  );
}
/** A good we make, sold straight to households at a markup on our wholesale price. */
function DirectRow({ v, id }: { v: PlayerView; id: string }) {
  const g = goodsOf(v, id);
  if (!g) return null;
  const on = chosen(v, SETTINGS.direct(id)) !== false && g.shipsHome;
  return (
    <>
      <Switch v={v} of={SETTINGS.direct(id)} name={productOf(id)} label={`${productOf(id)} straight to households`} idle={!g.shipsHome} get={(x) => x && g.shipsHome} notes={[
        on ? `direct ${price(g.directPrice)} · wholesale ${price(g.price)} · going shelf ${price(marketOf(v, id)?.shelfPrice ?? null)} · sold direct ${qty(g.soldDirect)}` : 'sold to companies only', !g.shipsHome && `needs the upgrade "${upgradeName('shipHome')}" at a building that makes it`,
      ]} />
      {on && <Step v={v} of={SETTINGS.directMarkup(id)} name="Markup on our wholesale price" label={`${productOf(id)} direct markup`} show={plus} />}
    </>
  );
}
function Prices({ v }: { v: PlayerView }) {
  const built = [...new Set(v.me.facilities.map((f) => f.recipe as string))], outputs = built.filter((id) => !isStore(id) && !isLab(id)), stores = built.filter(isStore), shelf = [...new Set(stores.flatMap((id) => shelfOf(id)))];
  const direct = outputs.filter((id) => storable(id) && marketOf(v, id)?.shelfPrice != null), ads = [...new Set([...shelf, ...direct])], kept = outputs.filter(storable);
  const r = rules()?.selling;
  return (
    <>
      <SettingsNote />
      <Sec title="Ask vs market" right="prices publish next cycle" />
      <div className="rows">{outputs.length === 0 && <div className="pad sub">Nothing made for sale yet.</div>}{outputs.map((id) => <Fragment key={id}><AskRow v={v} id={id} /><details className="lim"><summary>Past sales by price · {productOf(id)}</summary><SalesByPrice v={v} id={id} /></details></Fragment>)}</div>
      {outputs.length > 0 && <div className="lbl" style={{ padding: '6px 12px' }}>Unit cost is last week's direct cost per unit made: inputs at market price, wages, upkeep, depreciation and property tax. Admin overhead, interest and income tax are not in it.</div>}
      {stores.length > 0 && <>
        <Sec title="Store shelves" right="going price, markup or fixed price" />
        <div className="rows">
          {stores.map((id) => { const room = v.me.facilities.filter((f) => f.recipe === id).reduce((a, f) => a + (f.ground?.capacity ?? 0), 0), w = goodsOf(v, id)?.lastWeek; return <div className="kv" style={{ padding: '7px 12px' }} key={id}><span>{productOf(id)}<br /><span className="tag muted">{pct(room > 0 ? (w?.sold ?? 0) / room : 0, 0)} of shelf space used</span></span><span>sales {bare(w?.revenue ?? 0)}</span></div>; })}
          {shelf.map((id) => <ShelfRow key={id} v={v} id={id} />)}
        </div>
        <p className="sub pad">A store buys these goods from any maker and resells them. Shoppers compare the price with the going price for that quality. Foot traffic comes from shelf space, store quality and marketing.</p>
      </>}
      {direct.length > 0 && <>
        <Sec title="Direct to households" right="markup on our wholesale price" />
        <div className="rows">{direct.map((id) => <DirectRow key={id} v={v} id={id} />)}</div>
        <p className="sub pad">{r && `Selling direct costs ${clean(pct(r.directHandling))} of the sale in order handling, returns and service, plus parcels at ${usd(r.parcelFeePerM3)} a m³ and ${r.parcelHoursPerM3} work hours a m³, plus freight. `}A store reaches the same shopper for less, so price direct well above wholesale or leave it to the stores.</p>
      </>}
      {ads.length > 0 && <>
        <Sec title="Marketing" right="spend a week on ad campaigns" />
        <div className="rows">{ads.map((id) => { const g = goodsOf(v, id); return <Step key={id} v={v} of={SETTINGS.marketing(id)} name={productOf(id)} label={`Marketing for ${productOf(id)}, a week`} typed={100} show={usd} notes={[`remembered ${bare(g?.marketing.remembered ?? 0)} · our foot traffic +${pct(g?.marketing.lift ?? 0)} · share of the need +${pct(marketOf(v, id)?.adLift ?? 0)}`]} />; })}</div>
        <p className="sub pad">Campaigns are bought each week and remembered for a while{r && `, fading ${clean(pct(r.marketingFadeAWeek))} a week`}. They pull shoppers to us for that good, and every seller's campaigns together raise how much of the household need the good fills.</p>
      </>}
      {kept.length > 0 && <>
        <Sec title="Unsold stock to hold" right="production stops at the limit" />
        <div className="rows">{kept.map((id) => <StockRow key={id} v={v} id={id} />)}</div>
      </>}
    </>
  );
}

// --- stock ----------------------------------------------------------------------------------
/** A limit in force, and the one that waits beside it. */
const toBe = (now: number | null, then: number | null, show: (x: number | null) => string): ReactNode => (now === then ? show(now) : <>{show(now)} → <span className="amber">{show(then)}</span></>);
/** `first` is a building and its input, M4 E3, a store and a good it holds to a target, C3:F15, or machines on the market to sell, used:7. */
function Stock({ v, chosen: first }: { v: PlayerView; chosen?: string }) {
  const tap = useTap(), used = first?.startsWith('used:') ? Number(first.slice(5)) : null, target = used === null && first?.includes(':') ? first : undefined, [listed, setListed] = useState<ListedAsk | null>(used === null ? null : { listing: used, take: false }), [open, setOpen] = useState(target || used !== null ? null : first ?? null), [building = '', input = ''] = open?.split(' ') ?? [], held = Object.entries(v.me.products).filter(([, g]) => (g.stock?.qty ?? 0) > 0);
  return (
    <>
      <StockTargets v={v} chosen={target} />
      <Sec title="Warehouse" right={`value ${money((v.me.money.inventory ?? 0) - (v.me.usedMachines ?? []).reduce((a, x) => a + (x.book ?? 0), 0))}`} />
      {held.length > 0 && <div className="tw"><table className="t">
        <thead><tr><th scope="col">Item</th><th scope="col">Qty</th><th scope="col">Q</th><th scope="col">Cost</th></tr></thead>
        <tbody>{held.map(([id, g]) => <tr key={id}><th scope="row">{productOf(id)}<span className="muted" style={{ display: 'block', fontSize: 10 }}>{g.stockByCity.map((n, city) => ((n ?? 0) > 0 ? `${cityOf(v, city)} ${qty(n)}` : '')).filter(Boolean).join(' · ')}</span></th><td>{qty(g.stock!.qty)}</td><td>{count(g.stock!.quality)}</td><td>{bare(g.stock!.cost)}</td></tr>)}</tbody>
      </table></div>}
      {held.length === 0 && <div className="pad sub">Empty.</div>}
      <ListedMachines v={v} ask={setListed} />
      {listed && <ListedWindow v={v} ask={listed} onClose={() => setListed(null)} />}
      <Sec title="Buying" right="CPO · how much, at what price and Q" />
      {!hasTargets(v) && <SettingsNote />}
      {v.me.buying.map((b) => {
        const inputs = b.inputs.filter((i) => !optional(b.building, i.product) || v.me.facilities.some((f) => f.recipe === b.building && f.useOptional)), stored = inputs.some((i) => storable(i.product));
        return inputs.length > 0 && (
          <div className="rows" key={b.building}>
            {stored && b.stockBy === 'targets' ? <Held name={userName(b.building)} value="" notes={['supplies are held to stock targets']} act={<button className="btn" aria-label={`Stock targets for ${userName(b.building)}`} onClick={toTargets}>TARGETS</button>} />
              : stored ? <Step v={v} of={SETTINGS.parWeeks(b.building)} name={userName(b.building)} label={`Input par for ${userName(b.building)}`} show={(x) => `${x} wk`} notes={['input par · weeks of supply kept on hand']} />
              : <Held name={userName(b.building)} value="" notes={['inputs are bought as they are used']} />}
            {inputs.map((i) => {
              const ok = i.offers.filter((o) => o.inReach).length;
              return (
                <button key={i.product} className="xrow" onClick={() => setOpen(`${b.building} ${i.product}`)} aria-label={`Price and quality limits for ${productOf(i.product)}`}>
                  <Badge role="CPO" />
                  <span style={{ minWidth: 0 }}><span className="t">{productOf(i.product)}</span><span className="n">max {toBe(i.maxPrice ?? null, chosen(v, SETTINGS.maxPrice(b.building, i.product)) ?? null, (x) => (x === null ? 'any price' : price(x)))} · min {toBe(i.minQ ?? null, chosen(v, SETTINGS.minQuality(b.building, i.product)) ?? null, (x) => (x === null ? 'any Q' : `Q${x}`))}{i.floor !== null && i.floor > (i.minQ ?? 0) && <span className="amber"> · {floorWords(i.floor, i.minQ)}</span>}</span></span>
                  <span className={'mono ' + (ok ? '' : 'bad')} style={{ fontSize: 12, fontWeight: 600, textAlign: 'right' }}>{ok}/{i.offers.length}<span className="muted" style={{ display: 'block', fontSize: 10, fontWeight: 400 }}>in reach</span></span>
                  <Chev />
                </button>
              );
            })}
          </div>
        );
      })}
      {v.me.buying.length === 0 ? <div className="pad sub">Nothing is bought until there is a building that needs it.</div> : <p className="sub pad">{`${tap} an input to see who is offering it and to set limits for it.`}</p>}
      {open && <BuyWindow v={v} building={building} input={input} onClose={() => setOpen(null)} />}
    </>
  );
}
