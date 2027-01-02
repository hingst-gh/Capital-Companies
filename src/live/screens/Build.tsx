/** OPS, BUILD: every kind of building with what it costs and returns, and the window that orders one. Laid out as in the sandbox (`src/app/App.tsx`, Build; `Land.tsx`). */
import { Fragment, useContext, useState } from 'react';
import { buildingName, climateName, districtName, industryOf, isLab, isStore, optional, productName, productOf, researchable, rules, unitOf } from '../catalog.ts';
import { area, count, money, one, pct, price, qty, usd } from '../format.ts';
import { ListSearch, NothingFound, SpecializationNote, TypeRow, byType, highest, lowest, searched, useTypes } from '../../switching/parts.tsx';
import { ProductPicker, optionGroups } from '../../research/parts.tsx';
import { CashShort } from '../../stock/CashShort.tsx';
import type { FirstWeeks } from '../../stock/CashShort.tsx';
import { ROUGH_EITHER, ROUGH_MADE, buildLines, buildStrip, demandText, makesText, overLimit, returnTone, madeText, supplyAbout, supplyTone } from '../physical.ts';
import type { Tenure } from '../physical.ts';
import { preview } from '../preview.ts';
import { useTap } from '../desktop.ts';
import type { PlayerView } from '../types.ts';
import { Choice, Row, Sec, Strip, Table } from '../ui.tsx';
import { Acting, ActionWindow, Items, creditOf, useAsk, leftAfter, useFunded, useMoney } from '../window.tsx';
import { INDUSTRIES, cityOf, marketOf } from './look.ts';

const Chip = ({ on, tap, children }: { on: boolean; tap: () => void; children: string }) => <button className={'btn' + (on ? ' on' : '')} style={{ padding: '0 8px', minWidth: 44, fontSize: 11 }} aria-pressed={on} onClick={tap}>{children}</button>;
type Plot = PlayerView['me']['land']['holdings'][number];
/** Land we hold that nothing stands on. */
export const emptyPlots = (v: PlayerView): Plot[] => v.me.land.holdings.filter((h) => h.use.kind === 'empty');
const plotTenure = (p: Plot): Tenure => (p.bought > 0 ? 'buy' : 'rent');
/** The best return first. What nothing is known of comes last. */
export const byReturn = (a: { roic: number | null }, b: { roic: number | null }): number => (a.roic === null || b.roic === null ? Number(a.roic === null) - Number(b.roic === null) : b.roic - a.roic);
interface Site { district: string; tenure: Tenure; plot: number | null }
/**
 * Where a building goes when the player has not said: on a plot of ours in the city with a find for it, or else one in its usual district without a find,
 * so that the land is not left idle; or else on new land there.
 */
export function usualSite(v: PlayerView, recipe: string, city: number): Site {
  const home = productOf(recipe)?.building.homeDistrict ?? 'industrial', here = emptyPlots(v).filter((p) => p.city === city), p = here.find((x) => x.find?.product === recipe) ?? here.find((x) => !x.find && x.district === home);
  return p ? { district: p.district, tenure: plotTenure(p), plot: p.use.id } : { district: home, tenure: rules()?.land.buy === false ? 'rent' : 'buy', plot: null };
}

/** `plot`: empty land the player chose to build on. `chosen`: the kind of building whose window is open. `open`: the building types that show their products. `find`: searched for from the start. */
export function Build({ v, open = [], keep = () => {}, find, plot = null, chosen = null, done }: { v: PlayerView; open?: readonly string[]; keep?: (open: string[]) => void; find?: string; plot?: number | null; chosen?: string | null; done: () => void }) {
  const tap = useTap(), from = emptyPlots(v).find((p) => p.use.id === plot), [industry, setIndustry] = useState(''), [where, setWhere] = useState<number | null>(from?.city ?? null), [sel, setSel] = useState<string | null>(chosen ?? from?.find?.product ?? null);
  const list = useAsk(preview('buildList', where === null ? {} : { city: where })), { cash } = v.me.money, left = v.me.funding.unused, funds = cash + Math.max(0, left);
  const rows = (list.figures ?? []).filter((r) => !industry || industryOf(r.recipe) === industry).sort(byReturn);
  // The building types the list is grouped by. It waits for them, so that the rows do not move once it shows, and goes without on a server that does not have them.
  const tree = useAsk(preview('productTree', {})), ready = list.figures && (tree.figures || tree.error || tree.refusal);
  const types = useTypes(open, keep, find), groups = ready ? searched(byType(rows, (r) => r.recipe, tree.figures ?? []), types.query, (r) => [productName(r.recipe), buildingName(r.recipe)]) : [];
  // Land surveyed for a product decides its city, unless the player has picked one.
  const cityFor = (recipe: string): number => from?.city ?? where ?? emptyPlots(v).find((p) => p.find?.product === recipe)?.city ?? list.figures?.find((r) => r.recipe === recipe)?.city ?? v.cities[0]?.id ?? 0;
  return (
    <>
      <Sec title="Build a facility" right={`cash ${money(cash)} · credit ${money(left)}`} />
      {from && <p className="amber pad" style={{ paddingTop: 0 }}>For your empty land in {from.cityName}, {from.districtName}{from.find ? `, surveyed for ${from.find.name}` : ''}. Choose what goes on it.</p>}
      <div className="pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 0 }}>{[['', 'ALL'], ...INDUSTRIES].map(([key, label]) => <Chip key={key} on={industry === key} tap={() => setIndustry(key)}>{label}</Chip>)}</div>
      <div className="lbl pad" style={{ paddingBottom: 0 }}>Where · best return first</div>
      <div className="pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 4 }}><Chip on={where === null} tap={() => setWhere(null)}>BEST CITY</Chip>{v.cities.map((c) => <Chip key={c.id} on={where === c.id} tap={() => setWhere(c.id)}>{c.name.toUpperCase()}</Chip>)}</div>
      {list.error ? <p className="amber pad retry" role="alert">{list.error} <button className="btn" onClick={list.retry}>TRY AGAIN</button></p> : !ready && <p className="sub pad" role="status">Working out what each building would cost and return…</p>}
      {ready && rows.some((r) => r.rough && !isStore(r.recipe)) && <p className="sub pad" style={{ margin: 0 }}>{ROUGH_EITHER}</p>}
      {ready && groups.length === 0 && types.seeking ? <NothingFound query={types.query} narrowed={industry !== ''} /> : <div className={list.figures && !list.current ? 'dim' : undefined}><Table cols={[['Facility', 43], ['Supply', 22], ['Capex', 18], ['Est ROI', 17]]}>
        {groups.map((g) => { const roi = highest(g.rows.map((r) => (r.lab || isLab(r.recipe) ? null : r.roic))); return <Fragment key={g.type}>
          <TypeRow name={g.name} n={g.rows.length} open={types.isOpen(g.type)} toggle={() => types.toggle(g.type)} capex={money(lowest(g.rows.map((r) => r.capex)))} roi={pct(roi, 0)} tone={returnTone(roi)} faded={g.rows.every((r) => funds < (r.capex ?? 0))} />
          {types.isOpen(g.type) && g.rows.map((r) => {
          const text = (x: string) => (funds < (r.capex ?? 0) ? <span style={{ opacity: 0.5 }}>{x}</span> : x);
          return <Row key={r.recipe} tap={() => setSel(r.recipe)} head={{ text: text(buildingName(r.recipe)), sub: `${r.lab ? 'research for our products' : productName(r.recipe)} · ${where === null ? 'best in' : 'in'} ${cityOf(v, r.city)}` }} cells={[{ text: <span style={{ fontSize: 11 }}>{isStore(r.recipe) || r.lab ? '–' : supplyAbout(r.room, r.rough)}</span>, tone: isStore(r.recipe) || r.lab ? '' : supplyTone(r.room) }, { text: text(money(r.capex)) }, r.lab || isLab(r.recipe) ? { text: money(r.lab?.cost ?? null), sub: 'cost/wk' } : { text: pct(r.roic, 0), tone: returnTone(r.roic) }]} />;
        })}</Fragment>; })}
      </Table></div>}
      {ready && <p className="muted pad" style={{ fontSize: 11.5 }}>{`Capex is the building, its land and its machines. Faded ones cost more than cash and the credit line together. ${rows.some((r) => isStore(r.recipe)) ? 'A store makes nothing of its own, so it has no supply figure. ' : ''}${rows.some((r) => r.lab) ? 'A lab sells nothing, so its weekly cost stands in place of a return. ' : ''}${tap} a building type to see its products, and a product to see what it takes.`}</p>}
      <ListSearch query={types.query} ask={types.ask} />
      {sel && <BuildWindow key={sel} v={v} recipe={sel} city={cityFor(sel)} plot={from ?? null} onClose={() => setSel(null)} done={done} />}
    </>
  );
}

/** Warns when the cash this build leaves would not keep the building running at first. Nothing on a server that does not send the figures. */
export function RunningCash({ answer, recipe }: { answer: { firstWeeks?: FirstWeeks | null } | null; recipe: string }) {
  const acts = useContext(Acting);
  return <CashShort of={answer?.firstWeeks} usd={usd} store={isStore(recipe)} toCredit={() => acts?.toFunding('auto')} toDeposit={() => acts?.toFunding('deposit')} />;
}
function BuildWindow({ v, recipe, city: start, plot: first, onClose, done }: { v: PlayerView; recipe: string; city: number; plot: Plot | null; onClose: () => void; done: () => void }) {
  const acts = useContext(Acting), [city, setCity] = useState(start), [picked, setSite] = useState<Site | null>(first ? { district: first.district, tenure: plotTenure(first), plot: first.use.id } : null), [equip, setEquip] = useState<'yes' | 'no'>('yes');
  const entry = productOf(recipe), home = entry?.building.homeDistrict ?? '', machine = entry?.building.machine ?? null, here = v.cities.find((c) => c.id === city), plots = emptyPlots(v).filter((p) => p.city === city);
  // The district and the lease carry over from city to city, unless the city has no such district. A plot stands in one city.
  const fits = picked && (picked.plot === null ? here?.districts.some((d) => d.id === picked.district) : plots.some((p) => p.use.id === picked.plot)), site = fits ? picked : usualSite(v, recipe, city), plot = plots.find((p) => p.use.id === site.plot);
  const args = { recipe, city, district: site.district, tenure: site.tenure, ...(plot ? { plotId: plot.use.id } : {}) } as { recipe: typeof v.me.facilities[number]['recipe']; city: number; district: Plot['district']; tenure: Tenure; plotId?: number };
  const lab = isLab(recipe), [studied, study] = useState<string | null>(null), tree = useAsk(preview('productTree', {}));
  const p = useFunded((credit) => preview('build', { ...args, ...(studied ? { researching: studied as typeof args.recipe } : {}), ...(credit ? { credit } : {}) }), (x) => ({ funds: x })), m = useMoney('build', args, p), x = p.figures, dim = x !== null && !p.current, cityName = here?.name ?? '';
  const shop = entry?.building.landUse === 'shop', rent = site.tenure === 'rent', likes = entry?.building.crop?.climates as string[] | undefined, R = rules()?.land;
  return (
    <ActionWindow title={buildingName(recipe)} cue={cityName} onClose={onClose} answer={p} pay={{ ...leftAfter(p, m), rate: v.me.funding.rate }} strip={<Strip cells={buildStrip(x, lab)} />} label={`BUILD${x ? ` · ${usd(x.payNow)}` : ''}`}
      order={{ name: 'build', args: { ...args, ...creditOf(p.pay) } }} done={(sent) => { const want = machine && equip === 'yes' ? machine.normal : 0; if (want > 0 || studied) acts?.equip?.({ order: sent.order.id, recipe, city, want, ...(studied ? { research: studied } : {}) }); done(); }}>
      <Items items={overLimit(x?.complexity)} dim={dim} />
      <div className={dim ? 'dim' : undefined}><RunningCash answer={x} recipe={recipe} /></div>
      <p className="sub" data-help-page="window/build" style={{ margin: '8px 0' }}>{makesText(recipe)}</p>
      <SpecializationNote product={recipe} makes={v.me.facilities.map((f) => f.recipe)} tree={tree.figures ?? []} />
      {lab && <><div className="grp">What it researches</div>
        <div style={{ margin: '8px 0' }}><ProductPicker groups={optionGroups(researchable(), v.me.facilities.map((f) => f.recipe), tree.figures ?? [], productName)} value={studied} pick={study} name={productName} quality={(id) => (v.me.research as Partial<PlayerView['me']['research']>)[id]?.quality ?? 0} none="Choose a product, now or later" /></div>
        <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>{studied ? 'It starts on this as soon as it is open. The product can be changed for free at any time.' : 'Without a product the lab stands idle once it is open. The product can be changed for free at any time.'}</p></>}
      <div className="grp">Where to build</div>
      <div className={dim ? 'dim' : undefined} style={{ margin: '0 -12px' }}>{lab ? <Table cols={[['City', 40], ['Wage', 30], ['Free', 30]]}>
        {x ? x.cities.map((c) => <Row key={c.city} sel={c.city === city} tap={() => setCity(c.city)} head={cityOf(v, c.city)} cells={[money(c.wage), count(c.free)]} />) : v.cities.map((c) => <Row key={c.id} sel={c.id === city} tap={() => setCity(c.id)} head={c.name} cells={['–', '–']} />)}
      </Table> : <Table cols={[['City', 25], ['Want', 15], ['Made', 15], ['Wage', 15], ['Free', 15], ['ROI', 15]]}>
        {x ? x.cities.map((c) => <Row key={c.city} sel={c.city === city} tap={() => setCity(c.city)} head={{ text: cityOf(v, c.city), sub: x.market.local ? `at ${price(c.price)}` : undefined }} cells={[isStore(recipe) ? '–' : qty(c.demand), madeText(c), money(c.wage), count(c.free), { text: pct(c.roic, 0), tone: returnTone(c.roic) }]} />)
          : v.cities.map((c) => <Row key={c.id} sel={c.id === city} tap={() => setCity(c.id)} head={c.name} cells={['–', '–', '–', '–', '–']} />)}
      </Table>}</div>
      {x && !isStore(recipe) && <p className="sub" style={{ margin: '6px 0 0', fontSize: 12.5 }}>{demandText(x, cityOf(v, x.city))}</p>}
      {x && isStore(recipe) && x.cities.some((c) => c.rough) && <p className="sub" style={{ margin: '6px 0 0', fontSize: 12.5 }}>{ROUGH_MADE}</p>}
      <div className="grp split">Land<span>needs {area(entry?.building.land ?? null)} units</span></div>
      {!plot && R?.buy && R.rent && <div><Choice label="Buy or rent the land" value={site.tenure} set={(tenure) => setSite({ ...site, tenure })} options={[['buy', 'BUY'], ['rent', 'RENT']]} /></div>}
      <div className={dim ? 'dim' : undefined} style={{ margin: '0 -12px' }}><Table cols={[['District', 38], ['Per unit', 22], [rent ? 'Rent / wk' : 'Land', 22], [shop ? 'Shoppers' : lab ? '' : 'ROI', 18]]}>
        {(x?.districts ?? []).map((d) => {
          const suits = (entry?.building.districts as string[] | undefined)?.includes(d.id);
          return <Row key={d.id} sel={!plot && d.id === site.district} tap={() => setSite({ district: d.id, tenure: plot ? 'buy' : site.tenure, plot: null })} head={{ text: districtName(d.id), sub: d.id === home ? 'usual place' : suits ? 'suits it' : 'building costs more', subTone: suits || d.id === home ? 'good' : '' }}
            cells={[money(d.land.price), money(rent ? d.land.weekly : d.land.cost), shop ? { text: pct((here?.districts.find((y) => y.id === d.id)?.shoppers) ?? null, 0), sub: `ROI ${pct(d.roic, 0)}` } : lab ? '' : { text: pct(d.roic, 0), tone: returnTone(d.roic) }]} />;
        })}
      </Table></div>
      {plots.length > 0 && <>
        <p className="lbl" style={{ margin: '8px 0 4px' }}>Or build on land we hold here</p>
        {plots.map((h) => { const on = plot?.use.id === h.use.id; return <button key={h.use.id} className={'btn' + (on ? ' on' : '')} style={{ display: 'block', width: '100%', marginBottom: 4, whiteSpace: 'normal', textAlign: 'left', padding: '6px 8px' }} aria-pressed={on} onClick={() => setSite(on ? { district: home, tenure: site.tenure, plot: null } : { district: h.district, tenure: plotTenure(h), plot: h.use.id })}>{h.districtName} · {area(h.units)} units {h.bought > 0 ? 'bought' : 'rented'}{h.find ? ` · ${h.find.name}, grade ${pct(h.find.grade, 0)}` : ''}</button>; })}
        {plot?.find && plot.find.product !== recipe && <p className="amber" style={{ margin: '6px 0' }}>This land was surveyed for {plot.find.name}. The find is lost if something else is built on it.</p>}
      </>}
      {entry?.building.survey && plot?.find?.product !== recipe && <p className="amber" style={{ margin: '6px 0' }}>Nobody has surveyed this ground, so what is in it is only known once the building stands. A survey under LAND tells it first.</p>}
      {likes && here?.climate && <p className={likes.includes(here.climate) ? 'sub' : 'bad'} style={{ margin: '6px 0' }}>{here.name} has a {climateName(here.climate).toLowerCase()} climate. {likes.includes(here.climate) ? 'It suits this crop, so the harvest is full.' : `It does not suit this crop, which grows fully in these climates: ${likes.map((c) => climateName(c).toLowerCase()).join(', ')}.`}</p>}
      {machine && <><div className="grp">{machine.normal === 1 ? 'Its one machine' : `Its ${count(machine.normal)} machines`}</div><Choice label="Order its normal machines with it" value={equip} set={setEquip} options={[['yes', machine.normal === 1 ? 'ORDER IT' : 'ORDER THEM'], ['no', 'NOT YET']]} /></>}
      <Items items={buildLines(x, m.figures, { recipe, tenure: site.tenure, equip: equip === 'yes', credit: p.pay.need, load: v.me.company.load, research: studied })} dim={dim} />
      <div className="grp">{lab ? 'Supplies for a week of full work' : `Inputs for one ${unitOf(recipe)}`}</div>
      {(entry?.inputs ?? []).map((i) => <div className="ln" key={i.product}><span>{productName(i.product)}{i.premium ? ' (premium, optional)' : optional(recipe, i.product) ? ' (optional)' : ''}</span><span>{lab ? one((i.qty * (entry?.building.output ?? 0)) / 1000) : i.qty} × {price(marketOf(v, i.product)?.price ?? null)}</span></div>)}
      {!entry?.inputs.length && <p className="sub" style={{ margin: '6px 0' }}>None.</p>}
      <div style={{ height: 8 }} />
    </ActionWindow>
  );
}
