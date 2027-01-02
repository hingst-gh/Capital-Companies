/** One of our buildings, as it stands: results, staffing, machines, land, soil or deposit, goods in and out, and its upgrades. Laid out as in the sandbox (FacilityScreen). */
import { Fragment, useContext, useState } from 'react';
import { addedShare, climateName, productOf as entryOf, researchable, rules, unitOf, upgradeName, upgradeOf } from '../catalog.ts';
import { Changing, Pick, ResearchPick, SettingsNote, Step, Switch } from '../controls.tsx';
import { useTap } from '../desktop.ts';
import { bare, clean, count, many, money, one, pct, price, qty, timeLeft, usd } from '../format.ts';
import { SETTINGS, chosen, limitsOf, tidy, waitingValue } from '../setting.ts';
import type { Peaker, Stance } from '../setting.ts';
import type { PlayerView } from '../types.ts';
import { Chev, Held, Kpi, Ln, Sec, opens } from '../ui.tsx';
import { Window, useAsk, useGive } from '../window.tsx';
import { preview } from '../preview.ts';
import { LabResearch, LicenceFigures, LicenceOffers, ResearchPast, optionGroups, premiumNotes, qualityNotes, usedNotes } from '../../research/parts.tsx';
import { ClearanceGoods, EmptyShelves, PrestigeFigures, clearanceNotes } from '../../stores/parts.tsx';
import { AskRow, BuyWindow, OfferTable, SalesByPrice, StockRow, inStock, topOffer } from './Goods.tsx';
import { RoyaltyStep, WRITE, royaltyStart } from './Licences.tsx';
import { ResearchSales } from './researchSale.tsx';
import { StockTargets } from './Targets.tsx';
import { BuildTimer, FinishWindow, SiteTimer } from './Quickstart.tsx';
import type { Goal } from './Quickstart.tsx';
import { RetoolBanner, RetoolOff } from '../../switching/parts.tsx';
import { SiteWindow } from './siteWindows.tsx';
import { ListedMachines } from './UsedMachines.tsx';
import type { SiteAct } from './siteWindows.tsx';
import { buildingOf, cityOf, condition, failing, goodsOf, isStore, machinesWanted, marketOf, optional, periodLabel, productOf, shelfSupply, siteName, storable, storesBeside } from './look.ts';
import type { Site } from './look.ts';

type Machines = NonNullable<Site['machines']>;
/** A number of machines: whole, unless part of one is worn away. */
const some = (n: number): string => one(n).replace('.0', '');
const Kv = ({ label, muted, children }: { label: React.ReactNode; muted?: boolean; children: React.ReactNode }) => <div className={'kv pad' + (muted ? ' muted' : '')} style={{ fontSize: 11.5 }}><span>{label}</span><span>{children}</span></div>;

/** `chosen` is the window that is open: an input's id, `out` or `machines`. */
/** A building without machines hires nobody; its crew setting counts once it holds some. */
export const WAITS = 'Nobody is hired until it holds machines. Set how many under Machines; its crew setting counts from then.';
export function Facility({ v, f, chosen, back }: { v: PlayerView; f: Site; chosen?: string; back: () => void }) {
  const [edit, setEdit] = useState(chosen ?? null), close = () => setEdit(null), [act, setAct] = useState<SiteAct | null>(null), [finishing, finish] = useState<Goal | null>(null), busy = f.buildTicksLeft > 0, tap = useTap();
  const r = f.results.month, label = periodLabel(v, 'month'), m = f.machines, g = f.ground, name = productOf(f.recipe), out = goodsOf(v, f.recipe), notice = v.me.notices.find((n) => n.facilityId === f.id);
  const kind = f.crop ? 'soil' : g?.deposit ? 'grade' : 'site', computers = m?.product === 'T9' || m?.product === 'T10';
  const R = rules(), top = R?.buildings.automationMaxLevel, maxed = top !== undefined && (f.automation ?? 0) >= top, wage = R?.work.stanceWage[f.stance];
  // Only where research counts toward the product's quality now.
  const research = v.me.research[f.recipe], lab = f.lab ?? null, studied = lab?.product ? v.me.research[lab.product] : undefined;
  // Closed while it changes over: what the closure holds still is off, and the page says why.
  const off = f.retool ? { to: productOf(f.retool.to), left: f.retool.left, level: f.retool.level === f.level ? undefined : f.retool.level } : null, shut = off !== null;
  const inputs = (v.me.buying.find((b) => b.building === f.recipe)?.inputs ?? []).filter((i) => f.useOptional || !optional(f.recipe, i.product));
  return (
    <div className={'body facility' + (lab ? ' lab' : '')}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '6px 12px 6px 0', borderBottom: '1px solid var(--line)' }}>
        <button className="step" style={{ flex: 'none', display: 'grid', placeItems: 'center', border: 0, background: 'transparent' }} aria-label="Back to sites" onClick={back}><Chev dir="l" /></button>
        <span style={{ minWidth: 0 }}><span className="lbl" style={{ display: 'block' }}>OPS › SITES › {name} · {cityOf(v, f.city)}</span><span style={{ fontSize: 15, fontWeight: 600 }}>{siteName(f)}</span></span>
      </div>
      {off && <RetoolBanner {...off} />}
      {notice && <div className="banner"><span><span className="lbl bad" style={{ fontWeight: 600 }}>Exception </span>{notice.note}</span></div>}
      {busy && <div style={{ padding: '10px 12px', borderBottom: '1px solid var(--line)' }}><SiteTimer v={v} f={f} finish={finish} /></div>}
      {/* The wrappers from here on are for the desktop layout (`desktop.css`). On a phone they have no box. */}
      <div className="contents figs-two"><div className="kpis">
        <Kpi label="Util" value={f.buildTicksLeft || shut ? '—' : pct(f.lastUtil, 0)} sub={f.buildTicksLeft ? `building ${f.buildTicksLeft}w` : off ? 'retooling' : f.paused ? 'paused' : undefined} tone="amber" />
        {m ? <Kpi label="Machines" value={condition(f)} sub={`upkeep ${pct(f.maintFloor, 0)}`} /> : <Kpi label="Soil" value={g ? pct(g.soil, 0) : '—'} sub={g ? `found at ${pct(g.found, 0)}` : undefined} />}
        {lab ? <Kpi label="Research" value={lab.product === null ? '—' : count(studied?.quality ?? 0)} sub={lab.product === null ? 'no product' : 'of 100'} tone={lab.product === null ? 'amber' : undefined} /> : <Kpi label="Q out" value={f.lastQuality ? count(f.lastQuality) : '—'} sub={g ? `${kind} ${pct(g.now, 0)}` : undefined} />}
        <Kpi label="Employees" value={one(f.employees)} sub={`${count(f.hours)} h/wk`} />
      </div>
      {lab ? <><Sec title={label === 'to date' ? 'Cost to date' : 'Cost last month'} right={label} />
      <div className="kpis">
        <Kpi label="Wages" value={bare(r.wages)} /><Kpi label="Supplies" value={bare(r.materials)} />
        <Kpi label="Other" value={bare(r.directCost - r.wages - r.materials)} sub="upkeep etc." /><Kpi label="In all" value={bare(r.directCost)} />
      </div></> : <><Sec title={label === 'to date' ? 'Results to date' : 'Last month'} right={`${label} · output at market price`} />
      <div className="kpis">
        <Kpi label="Output val" value={bare(r.output)} /><Kpi label="Direct cost" value={bare(-r.directCost)} />
        <Kpi label="Contrib" value={bare(r.contribution)} sub={r.contribution < 0 ? 'a loss' : undefined} tone="bad" /><Kpi label="Margin" value={pct(r.margin)} />
      </div></>}</div>
      <div className={'contents fac' + (lab && !lab.product ? ' fac-none' : '')}>{lab && <div className="contents fac-lab"><LabPart v={v} f={f} lab={lab} idle={shut} /></div>}<div className="contents fac-set">{f.prestige && <PrestigePart v={v} f={f} x={f.prestige} idle={shut} />}<Sec title="Settings" />
      <SettingsNote />{off && <RetoolOff {...off} />}
      <div className="rows">
        <Switch v={v} idle={shut} of={SETTINGS.paused(f.id)} name="Work" label="Work at this building" words={['PAUSED', 'ON']} get={(x) => !x} put={(on) => !on} notes={[lab ? 'paused, it researches nothing and uses no inputs' : 'paused, it makes nothing and uses no inputs']} />
        {f.waitsForMachines ? <div className="ctl"><span><span className="t1">Employees</span><span className="t2">{WAITS}</span></span><span className="v amber" style={{ gridColumn: '2 / -1', fontSize: 12, textAlign: 'right' }}>waiting for machines</span></div>
        : <Step v={v} idle={shut} of={SETTINGS.staff(f.id)} name="Employees" show={(x) => (f.normalCrew === null ? pct(x / 100, 0) : one((f.normalCrew * x) / 100))} sub={(x) => pct(x / 100, 0)} notes={[`normal ${one(f.normalCrew)}${R ? `, with room for ${clean(pct(R.work.staffMaxPct / 100))} of that` : ''} · wages ${usd(f.wages)} a week${f.laborValue !== undefined && f.laborValue < 0.995 ? ' · over the cap, so work takes longer' : ''}`]} />}
        <Held name="Automation" value={top === undefined ? (f.automation ? `level ${f.automation}` : 'none') : `${f.automation ?? 0} of ${top}`} notes={[`each level cuts the hours ${lab ? 'its work takes' : 'a unit takes'}${R && !f.upgrades.some((x) => x.id === 'controlStation') ? ` by ${clean(pct(R.buildings.automationHoursCut))}` : ''}${maxed ? ' · maxed' : ''}`, f.costs.automate !== null && `the next level costs ${usd(f.costs.automate)}`]} act={<button className="step" aria-label="Add automation" disabled={maxed || busy || shut || f.costs.automate === null} onClick={() => setAct({ do: 'automate' })}>+</button>} />
        {m && <MachineRow v={v} f={f} m={m} open={() => setEdit('machines')} />}
        {computers && <Step v={v} of={SETTINGS.software(f.id)} name="Enterprise SaaS seats" show={(x) => `${x}%`} notes={[`a top-up, not a stand-in: lets the crew work up to ${f.saasPct ?? 0}% more hours than our working computers carry${R ? ` · at most ${clean(pct(R.work.softwareTopUpMax))}` : ''} · ${f.saasLive ? `${one(f.saasLive)} seats live` : 'none live'}`]} />}
        <Pick<Stance> v={v} idle={shut} of={SETTINGS.stance(f.id)} name="Pay stance" options={[['budget', 'BUDGET'], ['standard', 'STANDARD'], ['elite', 'ELITE']]} notes={[`CHRO · ${wage === undefined ? '' : `wage ${clean(pct(wage))} of the going one · `}${lab ? 'higher pay adds no research' : 'higher pay lifts quality'}`]} />
        {research && <div data-help="research-row"><Held name="Research" value={count(research.quality)} sub="of 100" notes={qualityNotes(research, pct(research.weight, 0))} /><ResearchPast weeks={research.history} /></div>}
        {m && <Step v={v} of={SETTINGS.upkeep(f.id)} name="Upkeep" show={(x) => pct(x, 0)} notes={['COO · it slows wear and never stops it']} />}
        {f.crop && <Switch v={v} of={SETTINGS.optional(f.id)} name="Farm chemicals" notes={['optional input, lifts crop quality']} />}
        {f.premium && <div data-help="premium"><Switch v={v} of={SETTINGS.optional(f.id)} name="Premium inputs" notes={premiumNotes(f.premium.inputs.map(productOf), price(f.premium.perUnit), f.premium.lastWeek && { ...f.premium.lastWeek, cost: usd(f.premium.lastWeek.cost) })} /></div>}
        <LandSettings v={v} f={f} search={() => setAct({ do: 'search' })} />
      </div>{!lab && research && <MakerLicences v={v} id={f.recipe} own={research.quality ?? 0} idle={shut} />}</div>
      <div className="contents fac-io">{lab ? <Sec title="Supplies" right="bought each week" /> : <Sec title="Inputs and output" right="prices publish next cycle" />}
      <div className="tw sideways"><table className="t">
        <thead><tr><th scope="col">Item</th><th scope="col">Stock</th><th scope="col">Need/w</th><th scope="col">Bid</th><th scope="col">Mkt</th></tr></thead>
        <tbody>
          {inputs.map((i) => {
            const need = i.needOfAll ?? 0, short = storable(i.product) && need > 0 && (goodsOf(v, i.product)?.stock?.qty ?? 0) < need;
            return <tr key={i.product} className={'tap' + (short ? ' sel' : '')} {...opens(() => setEdit(i.product))} aria-label={`Buying limits for ${productOf(i.product)}`}><th scope="row">{productOf(i.product)} · in <span className="amber">›</span></th><td>{inStock(v, i.product)}</td><td>{qty(need)}</td><td>{goodsOf(v, i.product) ? price(goodsOf(v, i.product)!.bid) : '–'}</td><td>{price(marketOf(v, i.product)?.price ?? null)}</td></tr>;
          })}
          {!lab && <tr className="tap" {...opens(() => setEdit('out'))} aria-label={`Selling price for ${name}`}><th scope="row" className="good">{name} · out <span className="amber">›</span></th><td>{inStock(v, f.recipe)}</td><td>sold {qty(out?.lastWeek?.sold ?? 0)}</td><td>{price(out?.price ?? null)}</td><td>{price(marketOf(v, f.recipe)?.price ?? null)}</td></tr>}
        </tbody>
      </table></div>
      <div className="lbl" style={{ padding: '6px 12px' }}>{lab ? `${tap} a row to change what we pay. It is set for the whole company, so every ` : `${tap} a row to change what we pay or charge. Both are set for the whole company, so every `}{buildingOf(f.recipe)} follows {lab ? 'it' : 'them'}.</div>
      {!lab && <StockTargets v={v} only={f.recipe} />}</div>
      <div className="contents fac-more">{!lab && <PerUnit v={v} f={f} />}
      {!lab && !isStore(f.recipe) && <SalesByPrice v={v} id={f.recipe} />}
      <FacilityLand v={v} f={f} />
      <Sec title="Value" right="at today's market" />
      <div className="pad" style={{ paddingTop: 0 }}>
        <div className="kv"><span>Building</span><span>{usd(f.value.shell)}</span></div>{m && <div className="kv"><span>Machines</span><span>{usd(f.value.machines)}</span></div>}{f.value.land > 0 && <div className="kv"><span>Land</span><span>{usd(f.value.land)}</span></div>}
        <div className="kv"><span><b>In all</b></span><span><b>{usd(f.value.total)}</b></span></div>
        <div className="kv"><span>On the books, after depreciation</span><span>{usd(f.book - f.accumDep)}</span></div><div className="kv"><span>Written down so far</span><span>{usd(f.accumDep)}</span></div>
        {f.count === 1 && <div className="kv"><span>Expanding it to L{f.level + 1} costs</span><span>{usd(f.costs.upgrade)}</span></div>}
        <div className="kv"><span>Selling it{f.land?.owned ? ', with its land,' : ''} pays</span><span>{usd(f.costs.sale)}</span></div>
        {R && <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>A sale pays {clean(pct(R.buildings.saleShare))} of what the building itself is worth, and its machines in full.{f.land?.owned ? ` Selling the land costs ${clean(pct(R.land.saleFee))} of its worth.` : ''}</p>}
      </div>
      </div>
      <div className="contents fac-up"><Upgrades v={v} f={f} act={setAct} finish={finish} /></div></div>
      {off && <RetoolOff {...off} />}
      <div className="acts">
        {f.count === 1 && <button className="btn pri" disabled={busy || shut} onClick={() => setAct({ do: 'expand' })}>EXPAND TO L{f.level + 1} · {money(f.costs.upgrade)}</button>}
        {f.count === 1 && <button className="btn" disabled={busy || shut} onClick={() => setAct({ do: 'change' })}>CHANGE PRODUCT</button>}
        <button className="btn" onClick={() => setAct({ do: 'divest' })}>DIVEST{f.land?.owned ? ' WITH LAND' : ''} · {money(f.costs.sale)}</button>
      </div>
      {act && act.do !== 'sellMachine' && act.do !== 'listed' && <SiteWindow v={v} f={f} act={act} onClose={() => setAct(null)} />}
      {finishing && <FinishWindow goal={finishing} onClose={() => finish(null)} />}
      {edit !== null && edit !== 'out' && edit !== 'machines' && <BuyWindow v={v} building={f.recipe} input={edit} onClose={close} />}
      {edit === 'out' && (
        <Window title={`${name} · selling`} onClose={close}>
          <SettingsNote inset />
          <div style={{ margin: '0 -12px' }}><div className="rows" style={{ borderTop: 0 }}><AskRow v={v} id={f.recipe} />{storable(f.recipe) && <StockRow v={v} id={f.recipe} name="Unsold stock to hold" />}{out && <Switch v={v} of={SETTINGS.sell(f.recipe)} name="Sell to others" label={`Sell ${name} to others`} notes={['off, all of it is kept for our own buildings and stores']} />}</div><SalesByPrice v={v} id={f.recipe} /></div>
          <div className="lbl" style={{ padding: '8px 0' }}>The price applies to every {buildingOf(f.recipe)}.{f.lastQuality ? ` This building made Q${count(f.lastQuality)}.` : ''}</div>
        </Window>
      )}
      {edit === 'machines' && m && act?.do !== 'sellMachine' && act?.do !== 'listed' && <MachineWindow v={v} f={f} m={m} onClose={close} act={setAct} />}
      {(act?.do === 'sellMachine' || act?.do === 'listed') && <SiteWindow v={v} f={f} act={act} onClose={() => setAct(null)} />}
    </div>
  );
}

/** A lab: the product it works on, how far the company has come with it, and what the lab adds. */
function LabPart({ v, f, lab, idle }: { v: PlayerView; f: Site; lab: NonNullable<Site['lab']>; idle: boolean }) {
  const tree = useAsk(preview('productTree', {})), groups = optionGroups(researchable(), v.me.facilities.map((x) => x.recipe), tree.figures ?? [], productOf);
  return (
    <>
      <Sec title="Research" right="as of last week" />
      <SettingsNote />
      <div className="rows"><ResearchPick v={v} of={SETTINGS.research(f.id)} groups={groups} product={productOf} idle={idle} notes={['a change is free · what we know of the old product stays']} /></div>
      <LabResearch product={lab.product && productOf(lab.product)} known={(lab.product && v.me.research[lab.product]) || null} perWeek={lab.perWeek} />
      {lab.product && v.me.licences.offered[lab.product] && <><Sec title="Licenses to others" right="prices publish next cycle" /><div className="rows"><RoyaltyStep v={v} id={lab.product} idle={idle} /></div><LicenceFigures x={v.me.licences.offered[lab.product]} write={WRITE} /></>}
      {lab.product && <><Sec title="Buy and sell research" right="settled when a week starts" /><ResearchSales v={v} only={lab.product} /></>}
    </>
  );
}
/** A building that sells to households: its standard and prestige, and what a store sells off. */
function PrestigePart({ v, f, x, idle }: { v: PlayerView; f: Site; x: NonNullable<Site['prestige']>; idle: boolean }) {
  return (
    <>
      <Sec title={x.kind === 'store' ? 'Store standard and prestige' : 'Standard and prestige'} right="as of last week" />
      <PrestigeFigures x={x} name={productOf} />
      {x.clearance && <>
        <Sec title="Clearance" right="applies next cycle" />
        <div className="rows"><Step v={v} idle={idle} of={SETTINGS.clearance(f.id)} name="Clear goods under" label="Clearance quality" none="off" offAt={0} start={rules()?.buildings.standardQuality ?? limitsOf('quality').step ?? null} clear="no clearance" show={(q) => `Q${count(q)}`} notes={clearanceNotes} warn={(q) => <EmptyShelves line={q} goods={shelfSupply(v, f.recipe)} beside={storesBeside(v, f)} />} /></div>
        <ClearanceGoods goods={x.clearance.goods} name={productOf} write={{ price, units: qty }} />
      </>}
    </>
  );
}
/** Of a building that makes the product: whose research went into it last week, what we pay and accept for a licence, and what is offered. */
function MakerLicences({ v, id, own, idle }: { v: PlayerView; id: string; own: number; idle: boolean }) {
  const t = (v.me.licences.taken as Partial<PlayerView['me']['licences']['taken']>)[id];
  if (!t) return null;
  const named = <T extends { company: { name: string } | null }>(x: T) => ({ ...x, name: x.company?.name ?? null });
  return (
    <>
      <Sec title="Licenses on research" right="apply next cycle" />
      <div className="rows">
        <div data-help="licence-used"><Held name="Research used last week" value={count(t.quality)} sub="of 100" notes={usedNotes({ ...t, from: t.from.map(named) }, WRITE)} /></div>
        <div data-help="licence-most"><Step v={v} idle={idle} of={SETTINGS.maxRoyalty(id)} name="Highest royalty" show={price} typed={100} max={t.most ?? undefined} start={royaltyStart(v, id)} clear="use no license" notes={['the most we pay a unit for better research than ours · with none set we use our own']} /></div>
        <div data-help="licence-least"><Step v={v} idle={idle} of={SETTINGS.minResearch(id)} name="Lowest research quality" show={count} none="any" offAt={0} start={limitsOf('researchQuality').step ?? null} notes={['licenses on research under this are left alone · it has to be better than ours in any case']} /></div>
      </div>
      <LicenceOffers offers={t.offers.map(named)} own={own} most={chosen(v, SETTINGS.maxRoyalty(id)) ?? null} least={chosen(v, SETTINGS.minResearch(id)) ?? null} write={WRITE} />
      <ResearchSales v={v} only={id} sells={false} />
    </>
  );
}
/** What one unit takes of each input, and what the company pays for that now. */
function PerUnit({ v, f }: { v: PlayerView; f: Site }) {
  const inputs = (entryOf(f.recipe)?.inputs ?? []).filter((i) => !i.optional || f.useOptional);
  return inputs.length > 0 && (
    <>
      <Sec title={`Inputs for one ${unitOf(f.recipe)}`} right="at today's bids" />
      <div className="tw"><table className="t">
        <thead><tr><th scope="col">Item</th><th scope="col">Per unit</th><th scope="col">Bid</th></tr></thead>
        <tbody>{inputs.map((i) => <tr key={i.product}><th scope="row">{productOf(i.product)}</th><td>{i.qty} {unitOf(i.product)}</td><td>{price(goodsOf(v, i.product)?.bid ?? null)}</td></tr>)}</tbody>
      </table></div>
    </>
  );
}
/** Its upgrade slots: what is in them, and what could go in a free one. */
function Upgrades({ v, f, act, finish }: { v: PlayerView; f: Site; act: (a: SiteAct) => void; finish: (g: Goal) => void }) {
  const R = rules()?.buildings, can = Object.entries(f.costs.features), slots = f.upgradeSlots ?? 0;
  if (!f.upgrades.length && !can.length) return null;
  return (
    <>
      <Sec title="Upgrades" right={`${f.upgrades.length} of ${count(f.upgradeSlots)} slot${slots === 1 ? '' : 's'} used`} />
      <div className="rows">
        {f.upgrades.map((x) => <Fragment key={x.id + (x.leaving ? 'x' : '')}><Held name={upgradeName(x.id)} value={x.leaving || x.ticksLeft > 0 ? `${x.ticksLeft} wk` : 'in use'} notes={[
          x.leaving ? 'Being taken out' : x.ticksLeft > 0 ? 'Being built' : x.id === 'aiIntegration' ? `Software did ${pct(f.aiLive ?? 0, 0)} of the crew's hours last week.` : x.id === 'computerization' && (f.compLive ?? 0) <= 0 ? 'No software seats were bought last week, so admin was not reduced.' : upgradeOf(x.id)?.blurb ?? null,
        ]} act={!x.leaving && <button className="btn" aria-label={`Take out ${upgradeName(x.id)}`} onClick={() => act({ do: 'remove', upgrade: x.id })}>REMOVE</button>} />
          {x.ticksLeft > 0 && !x.leaving && <div style={{ padding: '8px 12px', borderBottom: '1px solid var(--line)' }}><BuildTimer v={v} goal={{ kind: 'feature', id: f.id, feature: x.id, name: upgradeName(x.id) }} left={x.ticksLeft} word="Works" total={R?.featureWeeks} finish={finish} /></div>}</Fragment>)}
        {can.map(([id, cost]) => { const u = upgradeOf(id); return <Held key={id} name={upgradeName(id)} value={usd(cost)} notes={[u && `${u.blurb} ${R ? `Takes ${many(R.featureWeeks, 'week')} and adds` : 'Adds'} ${clean(pct(addedShare(id, f.recipe)))} to each expansion.`, f.upgrades.length >= slots && (slots > 0 ? 'no slot is free, so it would replace another' : 'no slot is free')]} act={<button className="btn" aria-label={`Add ${upgradeName(id)}`} disabled={!!f.retool || slots === 0 || (f.upgrades.length >= slots && f.upgrades.every((x) => x.leaving))} onClick={() => act({ do: 'add', upgrade: id })}>ADD</button>} />; })}
      </div>
      {R && <p className="muted pad" style={{ margin: 0, fontSize: 11.5 }}>{slots >= R.featureSlotsMax ? `A building holds at most ${R.featureSlotsMax} upgrades.` : `More slots come with higher levels, up to ${R.featureSlotsMax}.`} Removing one takes {many(R.featureWeeks, 'week')} and what it cost is written off.</p>}
    </>
  );
}

// --- machines -------------------------------------------------------------------------------
const due = (m: Machines): number => m.groups.filter((x) => x.q < (m.replaceBelow ?? 0)).reduce((a, x) => a + x.n, 0);
/** What it will buy at the week's close to hold as many as it is set to, with the change that waits. */
function buys(v: PlayerView, f: Site, m: Machines): string | null {
  const lack = (machinesWanted(v, f) ?? 0) - (m.count ?? 0);
  return lack <= 0.01 ? null : m.quote ? `buys ${some(lack)} at the week's close · about ${usd(m.quote.cost * lack)} · Q${count(m.quote.quality)}` : 'no machine on offer within the buying limits';
}
function MachineRow({ v, f, m, open }: { v: PlayerView; f: Site; m: Machines; open: () => void }) {
  const all = m.count ?? 0, broken = all - (m.working ?? 0), want = machinesWanted(v, f) ?? Math.round(all), idle = (f.hours ?? 0) - (m.hours ?? 0), old = due(m), buy = buys(v, f, m);
  return (
    <button className="ctl held tap" onClick={open} aria-label="Machines of this building">
      <span><span className="t1">Machines · {productOf(m.product)} <span className="amber">›</span></span>
        <span className="t2">{all < 0.01 ? <span className="bad">none yet: this building makes nothing until it holds machines · </span> : broken > 0.05 && <span className="bad">{one(broken)} broken · </span>}{all >= 0.01 && `Q${count(m.quality)} on average · `}carry {count(m.hours)} h a week{idle > 0.5 && <span className="amber"> · {count(idle)} h of our crew have no machine</span>}{old > 0 && <span className="amber"> · {some(old)} due for replacement</span>}</span>
        {buy && <span className="cost">{buy}</span>}</span>
      <span className="v">{some(all)} of {want}</span>
    </button>
  );
}
function MachineWindow({ v, f, m, onClose, act }: { v: PlayerView; f: Site; m: Machines; onClose: () => void; act: (a: SiteAct) => void }) {
  const settings = useContext(Changing), { off, give } = useGive(), normal = Math.round(m.normal ?? 0), weakest = [...m.groups].sort((a, b) => a.q - b.q)[0], fresh = m.quoteNew ?? null, better = fresh && weakest && (fresh.quality ?? 0) > weakest.q + 1;
  const all = m.count ?? 0, buy = buys(v, f, m), below = m.replaceBelow ?? 0, ok = m.offers.filter((o) => o.inReach).length, standard = rules()?.buildings.standardQuality, dearest = topOffer(v, SETTINGS.machinePrice(f.id), m.offers), swap = waitingValue(v, 'replaceMachines', { id: f.id }, 'count'), trading = swap === undefined ? f.replaceNow : swap as number | null;
  return (
    <Window title={`Machines · ${productOf(m.product)}`} onClose={onClose}>
      <SettingsNote inset />
      <div className="grp">Holding</div>
      <div style={{ margin: '0 -12px' }}><Step v={v} of={SETTINGS.machines(f.id)} name="Machines to hold" min={Math.max(0, Math.ceil(all - 0.01))} max={m.room === null ? undefined : Math.floor(m.room)} typed={1} show={count} notes={[`${m.normal === null ? 'n/a' : some(m.normal)} carry a normal crew · room for ${m.room === null ? 'n/a' : some(m.room)} · working machines carry ${count(m.hours)} h a week`, buy ? <span className="amber">{buy}</span> : m.quote && `one more costs ${usd(m.quote.cost)} · Q${count(m.quote.quality)}`]} /></div>
      {settings && (machinesWanted(v, f) ?? 0) < normal && <button className="lnk" disabled={settings.blocked() !== null} onClick={() => settings.set(SETTINGS.machines(f.id), normal)}>set to the normal {count(normal)}</button>}
      {all >= 0.01 && <>
        <Ln label="Working, of those it holds">{some(Math.min(m.working ?? 0, all))} of {some(all)}</Ln><Ln label="Quality, on average">Q{count(m.quality)}{failing(f) && <span className="bad"> · some near their end</span>}</Ln>
        {m.groups.map((x, n) => <Ln key={n} kind="s" label={<>{some(x.n)} at Q{count(x.q)}{x.q < below && <span className="amber"> · due for replacement</span>}</>}>trade-in {usd(x.tradeIn)} each</Ln>)}
        <div className="grp">Replacing</div>
        {trading ? <p className="amber" style={{ margin: '8px 0 0', fontSize: 12.5 }}>Trading in {trading} at the week's close. <button className="lnk" disabled={off} onClick={() => give({ name: 'replaceMachines', args: { id: f.id, count: 0 } })}>cancel</button></p>
          : better && <button className="lnk" disabled={off} onClick={() => give({ name: 'replaceMachines', args: { id: f.id, count: 1 } })}>replace the weakest (Q{count(weakest.q)}): a Q{count(fresh!.quality)} costs {usd(fresh!.cost)}, trade-in pays {usd(weakest.tradeIn)}</button>}
        {!trading && !better && <p className="sub" style={{ fontSize: 12, margin: '8px 0 0' }}>No machine more than a point better than the weakest is on offer within the buying limits.</p>}
        <div style={{ margin: '0 -12px' }}><Step v={v} of={SETTINGS.replaceBelow(f.id)} name="Replace below" label="Replace machines below quality" show={(x) => (x > 0 ? `Q${count(x)}` : 'never')} notes={['your COO trades in any machine under this quality when a better one is in reach · a machine breaks for good at nothing']} /></div>
      </>}
      {all >= 0.99 && <button className="btn" style={{ width: '100%', margin: '10px 0' }} disabled={!!f.retool} onClick={() => act({ do: 'sellMachine' })}>SELL MACHINES</button>}
      <ListedMachines v={v} product={m.product} ask={(a) => act({ do: 'listed', ...a })} />
      <div className="grp">Buying</div>
      <p className="sub" style={{ fontSize: 12, margin: '8px 0 4px' }}>Machines on offer, delivered to {cityOf(v, f.city)}, best value first. A better machine carries more hours and lasts longer.</p>
      <div style={{ margin: '0 -12px' }}><OfferTable v={v} offers={m.offers} maxPrice={f.machineMaxPrice} q each={m.unitsEach ?? 1} />
        <div className="rows"><Step v={v} of={SETTINGS.machineQuality(f.id)} name="Machine target Q" none="any" start={limitsOf('quality').step} offAt={0} show={(x) => `Q${count(x)}`} notes={[`lowest quality of machine or part this building buys · ${ok} of ${m.offers.length} offers in reach${standard === undefined ? '' : ` · standard is Q${standard}`}`]} />
          <Step v={v} of={SETTINGS.machinePrice(f.id)} name="Machine max price" none="any" start={dearest} clear="no limit" typed={100} show={price} notes={[`most this building pays per unit of ${productOf(m.product)}, delivered`]} /></div></div>
    </Window>
  );
}

// --- land -----------------------------------------------------------------------------------
/** A farm's crop and soil, a mine's deposit, a power plant's reserve. */
function LandSettings({ v, f, search }: { v: PlayerView; f: Site; search: () => void }) {
  const unit = unitOf(f.recipe), g = f.ground, d = g?.deposit, R = rules()?.buildings, grown = entryOf(f.recipe)?.building.crop, hold = limitsOf('soilFloor').step, spend = limitsOf('soilSpend').step;
  if (f.crop) {
    return (
      <>
        <Kv label="Crop in the ground">{f.crop.qty > 0 ? `${count(f.crop.qty / 1000)} ${unit} · harvest in ${f.crop.weeksToHarvest ?? 'some'} wk` : f.resting ? 'fields resting for the winter' : 'nothing sown yet'}</Kv>
        <Kv muted label={`${grown ? `Grows ${many(grown.weeks, 'week')}, then the` : 'The'} whole harvest comes in at once`}>cost so far {usd(f.crop.cost)}</Kv>
        <Step v={v} of={SETTINGS.soil(f.id)} name="Hold soil at" get={(x) => x || null} put={(n) => n ?? 0} none="off" offAt={0} start={hold === undefined ? null : Math.max(hold, tidy(Math.round((g?.soil ?? 0) / hold) * hold))} show={(x) => pct(x, 0)} notes={[g ? `soil now ${pct(g.soil, 0)}, found at ${pct(g.found, 0)}` : null, 'a year of full work wears it, and worn soil gives a poorer crop']} />
        {!!chosen(v, SETTINGS.soil(f.id)) && <Step v={v} of={SETTINGS.soilSpend(f.id)} name="Soil spend cap" none="none" start={spend === undefined ? null : spend * 10} clear="no cap" typed={100} show={usd} notes={['most to spend on soil chemicals in a week']} />}
        <Switch v={v} of={SETTINGS.winterRest(f.id)} name="Rest fields in winter" notes={[`${grown ? `winter yield is ${clean(pct(grown.winterYield))} of normal · ` : ''}a resting field wins back some of its soil`]} />
      </>
    );
  }
  if (d) {
    const low = R !== undefined && (d.left ?? 1) <= R.autoSearchAt;
    if (d.renewable) return <Kv label="Living stock"><span className={(d.left ?? 1) < 0.5 ? 'bad' : ''}>{pct(d.left, 0)} of full</span> · a bigger crew runs it down</Kv>;
    return (
      <>
        <Kv label="Deposit"><span className={low ? 'bad' : ''}>{pct(d.left, 0)} left</span> · {d.weeks === null ? 'holds at the normal take' : `about ${timeLeft(Math.round(d.weeks))} at the normal take`}</Kv>
        <Kv muted label={`Grade now ${pct(d.grade, 0)}, found at ${pct(g!.found, 0)}`}>{R ? `output slows below ${clean(pct(R.depositTail))} left` : 'it fades as the deposit empties'}</Kv>
        <Held name="New deposit" value={f.search ? `${f.search.weeksLeft} wk` : 'none'} notes={[f.search ? 'search under way · the mine works the old deposit meanwhile' : `a search ${R ? `takes ${many(R.searchWeeks, 'week')} and ` : ''}replaces this deposit with what it finds: grade and size are a roll`, !f.search && f.costs.search !== null && `a search costs ${usd(f.costs.search)}`]} act={!f.search && f.costs.search !== null && <button className="btn" disabled={f.buildTicksLeft > 0 || !!f.retool} onClick={search}>SEARCH</button>} />
        <Switch v={v} of={SETTINGS.searchByItself(f.id)} name="Search by itself" notes={[`your COO orders the search when ${R ? `${clean(pct(R.autoSearchAt))} of the deposit is left` : 'the deposit runs low'}, if the cash is there`]} />
      </>
    );
  }
  if (f.recipe === 'E3') {
    const going = marketOf(v, 'E3')?.cityPrices?.[f.city] ?? marketOf(v, 'E3')?.price ?? null, first = going === null ? null : Math.round(going * 1.05);
    return (
      <>
        <Switch<Peaker> v={v} of={SETTINGS.peaker(f.id)} name="Peaker reserve" get={(x) => x.on} put={(on, x) => ({ on, minPrice: x.minPrice ?? first })} show={(x) => (x.on ? `on, from ${price(x.minPrice)}` : 'off')} notes={[<>{f.peaker?.on && f.peaking && <span className="good">switched in this week · </span>}adds {R ? `${clean(pct(R.peakerExtra))} ` : ''}output while the city's going price is at or above a set price · the extra burns {R ? `${R.peakerFuel}x the` : 'more'} fuel</>]} />
        {chosen(v, SETTINGS.peaker(f.id))?.on && <Step<Peaker> v={v} of={SETTINGS.peaker(f.id)} name="Switch in at" label="Price the reserve switches in at" quiet typed={100} get={(x) => x.minPrice} put={(minPrice, x) => ({ on: x.on, minPrice })} show={price} notes={[`going price here is ${price(going)} per ${unit}`]} />}
      </>
    );
  }
  return null;
}
function FacilityLand({ v, f }: { v: PlayerView; f: Site }) {
  const h = f.land, place = v.me.land.holdings.find((x) => x.use.kind === 'building' && x.use.id === f.id);
  if (!h) return null;
  const city = v.cities.find((c) => c.id === f.city), here = city?.districts.find((d) => d.id === h.district), district = here?.name ?? place?.districtName ?? '', entry = entryOf(f.recipe), likes = entry?.building.crop?.climates as string[] | undefined, suits = !!city?.climate && !!likes?.includes(city.climate);
  return (
    <>
      <Sec title="Land" right={`${district} · ${cityOf(v, f.city)}`} />
      <div className="pad" style={{ paddingTop: 0 }}>
        <div className="kv"><span>Land units</span><span>{one(h.owned + h.rented)} · {h.owned > 0 && h.rented > 0 ? `${one(h.owned)} bought, ${one(h.rented)} rented` : h.owned > 0 ? 'bought' : 'rented'}</span></div>
        {h.owned > 0 && <div className="kv"><span>Paid · worth today</span><span>{usd(h.cost)} · <span className={f.value.land < h.cost ? 'bad' : 'good'}>{usd(f.value.land)}</span></span></div>}
        {h.rented > 0 && place && <div className="kv"><span>Rent</span><span>{usd(place.rent)} a week</span></div>}
        {here && entry?.building.landUse === 'shop' && <div className="kv"><span>Shoppers passing, against a commercial street</span><span>{pct(here.shoppers, 0)}</span></div>}
        {!!place?.tax && <div className="kv"><span>Property tax on the land</span><span>{usd(place.tax)} a week</span></div>}
        {likes && city?.climate && <p className={suits ? 'sub' : 'bad'} style={{ margin: '6px 0' }}>{city.name} has a {climateName(city.climate).toLowerCase()} climate. {suits ? `It suits ${entry!.name}, so the harvest is full.` : `It does not suit ${entry!.name}, which grows fully in these climates: ${likes.map((x) => climateName(x).toLowerCase()).join(', ')}.`}</p>}
      </div>
    </>
  );
}
