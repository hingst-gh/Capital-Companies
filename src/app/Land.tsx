/**
 * Land on screen: the Land block of the build sheet and of a building, land surveys and their finds, empty land, and what
 * a city has of districts, minerals, ports and airfields.
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Climate, DistrictId } from '../data/cities.ts';
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { DISTRICT_IDS, LAND, groupOf, homeDistrict, landUnits, suitedDistricts } from '../data/land.ts';
import type { TerminalKind } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState, Plot, Tenure } from '../engine/index.ts';

type Act = (r: string | null) => void;
/** Compact money: $950, $36.2k, $1.62M. */
export const cash = (c: number): string => {
  const d = Math.abs(c) / 100;
  return (c < 0 ? '−$' : '$') + (d >= 999_500 ? (d / 1e6).toFixed(2) + 'M' : d >= 99_950 ? Math.round(d / 1e3) + 'k' : d >= 1e3 ? (d / 1e3).toFixed(1) + 'k' : Math.round(d));
};
const pct = (x: number, d = 0) => (Number.isFinite(x) ? (x * 100).toFixed(d).replace('-', '−') + '%' : 'n/a');
const units = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: n < 100 ? 2 : 0 });
const landWord = (n: number) => `${units(n)} land unit${n === 1 ? '' : 's'}`;
const cityOf = (s: GameState, id: number | undefined) => s.cities?.[id ?? 0]?.name ?? '';
export const DISTRICT_NAME: Record<DistrictId, string> = { downtown: 'Downtown', commercial: 'Commercial', industrial: 'Industrial', outskirts: 'Outskirts', harbor: 'Harbor', airfield: 'Airfield' };
export const CLIMATE_NAME: Record<Climate, string> = {
  TEMPERATE: 'Temperate', CONTINENTAL: 'Continental', MEDITERRANEAN: 'Mediterranean', SUBTROPICAL: 'Subtropical', TROPICAL: 'Tropical', ARID_IRRIGATED: 'Dry, irrigated',
};
/** The districts a city has: only a city on the coast has a harbor. */
const districtsIn = (s: GameState, city: number) => DISTRICT_IDS.filter((d) => E.districtOf(s, city, d));
/** How much of a district is in use, housing and the city itself included. */
export const districtUse = (s: GameState, city: number, d: DistrictId) => LAND.cityUse + (E.districtOf(s, city, d)?.used ?? 0) / E.effectiveArea(s, city, d);

export function TenureToggle({ value, set }: { value: Tenure; set: (t: Tenure) => void }) {
  if (!LAND.allowBuy || !LAND.allowRent) return null;
  return <div className="seg" style={{ minWidth: 140 }}>{(['buy', 'rent'] as const).map((t) => <button key={t} className={value === t ? 'on' : ''} style={{ height: 32 }} aria-pressed={value === t} onClick={() => set(t)}>{t.toUpperCase()}</button>)}</div>;
}
const emptyRule = () => (LAND.useIt ? `Empty land is taxed ${pct(LAND.holdingTax, 1)} of its value a week and returns to the city after ${LAND.idleWeeks} weeks.` : '');

/** Whether a crop likes the city's climate, and what it costs when it does not. Nothing for other buildings. */
export function ClimateNote({ s, id, city, f }: { s: GameState; id: ProductId; city: number; f?: Facility }) {
  const ag = RECIPES[id].agriculture, climate = s.cities?.[city]?.climate;
  if (!ag || !climate) return null;
  const fit = f ? E.fitOf(s, f) : E.climateYield(s, id, city), suits = E.climateSuits(s, id, city);
  const likes = ag.suitableClimates.map((c) => CLIMATE_NAME[c].toLowerCase()).join(', ');
  return (
    <p className={fit < 1 ? 'bad' : 'sub'} style={{ margin: '6px 0' }}>
      {cityOf(s, city)} has a {CLIMATE_NAME[climate].toLowerCase()} climate. {suits ? `It suits ${RECIPES[id].name}, so the harvest is full.`
        : fit < 1 ? `It does not suit ${RECIPES[id].name}: the harvest is ${pct(1 - fit)} smaller for the same cost. It grows fully in these climates: ${likes}.`
        : 'It does not suit this crop, but this farm was here first and keeps its full harvest.'}
    </p>
  );
}

export interface SitePick { district: DistrictId; tenure: Tenure; plot?: Plot }
/** Cash a building needs on the day it is ordered: its shell, and the land if that is bought or missing from the plot. */
export function payNow(s: GameState, id: ProductId, city: number, pick: SitePick): number {
  if (!pick.plot) return E.nextBuildCost(s, id, city, pick);
  return E.shellCost(id, 1, s.facilities.length + 1, pick.district) + E.plotShortfall(s, pick.plot, landUnits(id, 1), pick.tenure);
}
/** The Land block of the build sheet: where in the city, bought or rented, or on land we already hold. */
export function LandBlock({ s, id, city, pick, set }: { s: GameState; id: ProductId; city: number; pick: SitePick; set: (p: SitePick) => void }) {
  const need = landUnits(id, 1), suits = suitedDistricts(id), shop = groupOf(id) === 'shop', rent = pick.tenure === 'rent';
  const plots = (s.plots ?? []).filter((p) => p.city === city), plot = pick.plot;
  const lack = plot ? Math.max(0, need - plot.owned - plot.rented) : need;
  const q = lack > 0 ? E.quoteLand(s, city, pick.district, lack) : null;
  const misfit = LAND.groups[groupOf(id)].misfit;
  return (
    <section aria-label="Land">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 8, marginTop: 10 }}>
        <span><span className="lbl amber" style={{ fontWeight: 600 }}>Land</span> <span className="lbl">· needs {landWord(need)}</span></span>
        <TenureToggle value={pick.tenure} set={(tenure) => set({ ...pick, tenure })} />
      </div>
      <div className="tw" style={{ margin: '4px 0 0', padding: 0 }}><table className="t">
        <thead><tr><th scope="col">District</th><th scope="col">Per unit</th><th scope="col">{rent ? 'Rent/wk' : 'Land'}</th>{shop && <th scope="col">Shoppers</th>}<th scope="col">ROI</th></tr></thead>
        <tbody>{districtsIn(s, city).map((d) => {
          const lot = E.quoteLand(s, city, d, need), fits = suits.includes(d), on = !plot && pick.district === d;
          const r = E.estimate(s, id, 1, 100, true, 0, city, undefined, { district: d, tenure: pick.tenure }).roic;
          return (
            <tr key={d} className={'tap' + (on ? ' sel' : '')} onClick={() => set({ district: d, tenure: pick.tenure })} aria-label={`Build in ${DISTRICT_NAME[d]}`}>
              <th scope="row">{DISTRICT_NAME[d]}<span className={'tag ' + (fits ? 'good' : 'muted')} style={{ display: 'block', fontSize: 10 }}>{d === homeDistrict(id) ? 'usual place' : fits ? 'suits it' : `building +${pct(misfit)}`}</span></th>
              <td>{cash(lot.price)}</td><td>{cash(rent ? lot.weekly : lot.cost)}</td>{shop && <td>{pct(LAND.districts[d].traffic)}</td>}
              <td className={r > 0.15 ? 'good' : r < 0 ? 'bad' : ''}>{pct(r)}</td>
            </tr>
          );
        })}</tbody>
      </table></div>
      {plots.length > 0 && <>
        <div className="lbl" style={{ margin: '8px 0 4px' }}>Or build on land we hold here</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>{plots.map((p) => (
          <button key={p.id} className={'btn sm' + (plot === p ? ' on' : '')} style={{ whiteSpace: 'normal', textAlign: 'left', padding: '6px 8px' }} aria-pressed={plot === p}
            onClick={() => set(plot === p ? { district: homeDistrict(id), tenure: pick.tenure } : { district: p.district, tenure: p.owned > 0 ? 'buy' : 'rent', plot: p })}>
            {DISTRICT_NAME[p.district]} · {units(p.owned + p.rented)} units {p.owned > 0 ? 'bought' : 'rented'}{p.find ? ` · ${findText(p.find)}` : ''}
          </button>
        ))}</div>
        {plot?.find && plot.find.recipe !== id && <p className="amber" style={{ margin: '6px 0' }}>This land was surveyed for {RECIPES[plot.find.recipe].name}. The find is lost if something else is built on it.</p>}
      </>}
      <ClimateNote s={s} id={id} city={city} />
      <div className="kv"><span>{plot ? (q ? `Land the plot lacks, ${units(lack)} units` : 'Land') : `Land in ${DISTRICT_NAME[pick.district]}`}</span>
        <span>{q ? (rent ? `${cash(q.weekly)} a week` : `${cash(q.cost)} to buy`) : 'covered by the plot'}</span></div>
      <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>{rent ? `Rent follows the land price: it can rise ${pct(LAND.rentRiseCap, 1)} a week at most and falls at once.` : `Bought land keeps its value and is not written down. Selling it costs ${pct(LAND.sellFee)}.`}{LAND.ownShareSurcharge ? ' The more of a district we hold, the dearer its next unit.' : ''}</p>
    </section>
  );
}

const findText = (x: { recipe: ProductId; grade: number; reserve?: number }) =>
  `${RECIPES[x.recipe].name}, grade ${pct(x.grade)}${x.reserve === undefined ? '' : `, deposit ${pct(x.reserve / E.averageReserve(x.recipe, 1))} of average`}`;

/** The land under a building. */
export function FacilityLand({ s, f }: { s: GameState; f: Facility }) {
  const h = f.land;
  if (!h) return null;
  const all = h.owned + h.rented, value = E.landValue(s, f.city ?? 0, h);
  return (
    <>
      <div className="sec"><h2>Land</h2><span>{DISTRICT_NAME[h.district]} · {cityOf(s, f.city)}</span></div>
      <div className="pad" style={{ paddingTop: 0 }}>
        <div className="kv"><span>Land units</span><span>{units(all)} · {h.owned > 0 && h.rented > 0 ? `${units(h.owned)} bought, ${units(h.rented)} rented` : h.owned > 0 ? 'bought' : 'rented'}</span></div>
        {h.owned > 0 && <div className="kv"><span>Paid · worth today</span><span>{cash(h.cost)} · <span className={value < h.cost ? 'bad' : 'good'}>{cash(value)}</span></span></div>}
        {h.rented > 0 && <div className="kv"><span>Rent</span><span>{cash(E.weeklyRent(h.rented, h.rent))} a week</span></div>}
        {groupOf(f.recipe) === 'shop' && <div className="kv"><span>Shoppers passing, against a commercial street</span><span>{pct(E.trafficIn(f.recipe, h.district))}</span></div>}
        <ClimateNote s={s} id={f.recipe} city={f.city ?? 0} f={f} />
      </div>
    </>
  );
}
/** What selling a building pays: the shell at a discount, its machines, and the land it owns after the cost of selling it. */
export function salePrice(s: GameState, f: Facility): number {
  const v = E.marketValue(s, f);
  return Math.max(0, Math.round(v.shell * K.divestRecovery) + v.machines - E.searchOwed(s, f)) + E.saleProceeds(v.land);
}

/** Weeks until empty land goes back to the city, or null when that rule is off. */
const weeksLeft = (s: GameState, p: Plot): number | null => (LAND.useIt ? Math.max(0, p.since + LAND.idleWeeks - s.tick) : null);
/** Land with nothing on it: what it costs to hold and how long it can stay empty. */
export function EmptyLand({ s, act, build }: { s: GameState; act: Act; build?: (p: Plot) => void }) {
  const plots = s.plots ?? [];
  const [asking, setAsking] = useState<{ id: number; price: string } | null>(null);
  if (!plots.length) return null;
  return (
    <>
      <div className="sec"><h2>Empty land</h2><span>{plots.length} plot{plots.length > 1 ? 's' : ''}</span></div>
      {plots.map((p) => {
        const value = E.landValue(s, p.city, p), left = weeksLeft(s, p);
        const tax = Math.round((p.cost * K.propertyTaxRate) / K.ticksPerYear) + (LAND.useIt ? Math.round(value * LAND.holdingTax) : 0);
        return (
          <div className="pad" key={p.id} style={{ borderBottom: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{DISTRICT_NAME[p.district]}, {cityOf(s, p.city)}</b><span className="mono" style={{ fontSize: 12 }}>{units(p.owned + p.rented)} units {p.owned > 0 ? 'bought' : 'rented'}</span></div>
            {p.find && <div className="good" style={{ fontSize: 12.5 }}>{findText(p.find)}</div>}
            <div className="mono muted" style={{ fontSize: 11, margin: '3px 0 6px' }}>
              {p.owned > 0 ? `paid ${cash(p.cost)} · worth ${cash(value)} · tax ${cash(tax)}/wk` : `rent ${cash(E.weeklyRent(p.rented, p.rent))}/wk`}
              {left !== null && <> · <span className={left <= K.ticksPerQuarter ? 'bad' : ''}>back to the city in {left} wk</span></>}
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {build && <button className="btn sm pri" onClick={() => build(p)}>BUILD ON IT</button>}
              <button className="btn sm" onClick={() => act(E.sellPlot(s, p.id))}>{p.owned > 0 ? `SELL TO CITY · ${cash(E.saleProceeds(value))}` : 'END LEASE'}</button>
              {p.owned > 0 && (p.ask !== undefined
                ? <button className="btn sm" onClick={() => act(E.askForPlot(s, p.id, null))}>TAKE OFF LIST · {cash(p.ask)}</button>
                : <button className="btn sm" onClick={() => setAsking(asking?.id === p.id ? null : { id: p.id, price: String(Math.round((p.cost + (p.find?.fee ?? 0)) / 100)) })}>LIST FOR SALE</button>)}
            </div>
            {asking?.id === p.id && p.ask === undefined && <div style={{ display: 'flex', gap: 6, marginTop: 6, alignItems: 'center' }}>
              <input className="inp" inputMode="numeric" aria-label="Asking price in dollars" value={asking.price} onChange={(e) => setAsking({ id: p.id, price: e.target.value })} />
              <button className="btn sm pri" onClick={() => { act(E.askForPlot(s, p.id, Math.round(Number(asking.price.replace(/[$,\s]/g, '')) * 100))); setAsking(null); }}>ASK THIS PRICE</button>
            </div>}
          </div>
        );
      })}
      <p className="sub pad" style={{ margin: 0 }}>{emptyRule()}{LAND.useIt ? ` Selling land on does not restart that year. The city then pays ${pct(LAND.idleRefund)} of what bought land cost or is worth, whichever is less.` : ''}</p>
    </>
  );
}

const SURVEYABLE = ALL_PRODUCT_IDS.filter((id) => E.canSurvey(id));
/** A round that has come back: every find side by side. The ones ticked are taken, the rest go on the public list. */
function Review({ s, act }: { s: GameState; act: Act }) {
  const finds = E.surveyFinds(s);
  const [picked, setPicked] = useState<Record<number, Tenure>>({});
  if (!finds.length) return null;
  const takes = finds.filter((x) => picked[x.id]).map((x) => ({ id: x.id, tenure: picked[x.id] })), cost = E.reviewCost(s, takes), rest = finds.length - takes.length;
  return (
    <>
      <div className="sec"><h2>Survey to review</h2><span>{finds.length} find{finds.length > 1 ? 's' : ''}</span></div>
      {finds.map((x) => {
        const d = homeDistrict(x.recipe), lot = E.quoteLand(s, x.city, d, landUnits(x.recipe, 1)), set = (v?: Tenure) => { const next = { ...picked }; if (v) next[x.id] = v; else delete next[x.id]; setPicked(next); };
        return (
          <div className="pad" key={x.id} style={{ borderBottom: '1px solid var(--line)' }}>
            <b>{RECIPES[x.recipe].name}, {cityOf(s, x.city)}</b>
            <div className="mono" style={{ fontSize: 12, margin: '3px 0 6px' }}>grade <span className="good">{pct(x.grade)}</span>{x.reserve !== undefined && <> · deposit {pct(x.reserve / E.averageReserve(x.recipe, 1))} of average</>} <span className="muted">· {units(lot.units)} units of {DISTRICT_NAME[d]}</span></div>
            <div className="seg">
              <button className={!picked[x.id] ? 'on' : ''} style={{ height: 32 }} aria-pressed={!picked[x.id]} onClick={() => set()}>PASS</button>
              {LAND.allowBuy && <button className={picked[x.id] === 'buy' ? 'on' : ''} style={{ height: 32 }} aria-pressed={picked[x.id] === 'buy'} onClick={() => set('buy')}>BUY · {cash(lot.cost)}</button>}
              {LAND.allowRent && <button className={picked[x.id] === 'rent' ? 'on' : ''} style={{ height: 32 }} aria-pressed={picked[x.id] === 'rent'} onClick={() => set('rent')}>RENT · {cash(lot.weekly)}/WK</button>}
            </div>
          </div>
        );
      })}
      <div className="pad"><button className="btn pri" style={{ width: '100%' }} onClick={() => { const bad = E.reviewSurvey(s, takes); if (!bad) setPicked({}); act(bad); }}>
        {takes.length ? `TAKE ${takes.length}${cost ? ` · PAY ${cash(cost)}` : ''}${rest ? ` · PASS ON ${rest}` : ''}` : `PASS ON ${rest > 1 ? 'ALL' : 'IT'}`}</button></div>
      <p className="sub pad" style={{ margin: 0 }}>Nobody else sees these yet. What you pass on goes on the public list, where any company can take it. Land you take waits empty until you build on it, and the building gets exactly this grade{finds.some((x) => x.reserve !== undefined) ? ' and deposit' : ''}. {emptyRule()}</p>
    </>
  );
}
/** Finds companies passed on, at the normal land price, and empty land companies ask a price for. */
function LandForSale({ s, act }: { s: GameState; act: Act }) {
  const finds = s.listed ?? [], offers = E.plotsForSale(E.companiesOf(s));
  return (
    <>
      <div className="sec"><h2>Surveyed land for sale</h2><span>{finds.length + offers.length}</span></div>
      {!finds.length && !offers.length && <p className="sub pad" style={{ margin: 0 }}>Nothing is on the public list. Finds that companies pass on show up here for {LAND.listWeeks} weeks.</p>}
      {finds.map((x) => { const lot = E.quoteLand(s, x.city, homeDistrict(x.recipe), landUnits(x.recipe, 1)); return (
        <div className="pad" key={'f' + x.id} style={{ borderBottom: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{RECIPES[x.recipe].name}, {cityOf(s, x.city)}</b><span className="mono amber" style={{ fontSize: 12 }}>{Math.max(0, x.until - s.tick)} wk left</span></div>
          <div className="mono" style={{ fontSize: 12, margin: '3px 0 6px' }}>grade <span className="good">{pct(x.grade)}</span>{x.reserve !== undefined && <> · deposit {pct(x.reserve / E.averageReserve(x.recipe, 1))} of average</>}</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {LAND.allowBuy && <button className="btn sm pri" onClick={() => act(E.takeListed(s, x.id, 'buy'))}>BUY LAND · {cash(lot.cost)}</button>}
            {LAND.allowRent && <button className="btn sm pri" onClick={() => act(E.takeListed(s, x.id, 'rent'))}>RENT · {cash(lot.weekly)}/WK</button>}
          </div>
        </div>
      ); })}
      {offers.map(({ seller, plot: p }) => { const left = weeksLeft(s, p); return (
        <div className="pad" key={`p${seller.ai?.name ?? 'you'}${p.id}`} style={{ borderBottom: '1px solid var(--line)' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{DISTRICT_NAME[p.district]}, {cityOf(s, p.city)}</b><span className="muted" style={{ fontSize: 12 }}>{seller === s ? 'yours' : seller.ai?.name}</span></div>
          <div className="mono" style={{ fontSize: 12, margin: '3px 0 6px' }}>{p.find && <><span className="good">{findText(p.find)}</span> · </>}{units(p.owned)} units, worth {cash(E.landValue(seller, p.city, p))} as plain land{left !== null && ` · back to the city in ${left} wk`}</div>
          {seller === s ? <button className="btn sm" onClick={() => act(E.askForPlot(s, p.id, null))}>TAKE OFF LIST · {cash(p.ask!)}</button>
            : <button className="btn sm pri" onClick={() => act(E.buyFromCompany(s, seller, p.id))}>BUY · {cash(p.ask!)}</button>}
        </div>
      ); })}
    </>
  );
}
/** How finds of a mineral stand against normal, in plain words. */
const findWord = (size: number): string => (size > 0.985 ? 'normal' : size > 0.9 ? 'a little poorer' : size > 0.75 ? 'poorer' : 'much poorer');
/** OPS > LAND: order a survey round, review what it found, buy from the public list, and look after empty land. */
export function LandScreen({ s, act, build }: { s: GameState; act: Act; build: (p: Plot) => void }) {
  const [city, setCity] = useState(0);
  const [id, setId] = useState<ProductId>(SURVEYABLE.find((x) => E.isCrop(x)) ?? SURVEYABLE[0]);
  const [want, setWant] = useState(1);
  const limit = E.surveyLimitOf(s), plots = Math.min(want, limit), busy = E.surveyBlock(s);
  const q = E.surveyQuote(s, city, id, plots), going = (s.surveys ?? []).filter((x) => x.ticksLeft > 0);
  const crop = E.isCrop(id), ore = E.ORES.includes(id), average = E.averageReserve(id, 1);
  return (
    <>
      <Review s={s} act={act} />
      {going.length > 0 && <>
        <div className="sec"><h2>Survey under way</h2><span>{going.length} plot{going.length > 1 ? 's' : ''}</span></div>
        <div className="pad" style={{ paddingTop: 0 }}><div className="kv"><span>{RECIPES[going[0].recipe].name}, {cityOf(s, going[0].city)}</span><span>{going[0].ticksLeft} wk left</span></div></div>
      </>}
      <EmptyLand s={s} act={act} build={build} />
      <LandForSale s={s} act={act} />
      <div className="sec"><h2>Order a survey</h2><span>{q.weeks} weeks</span></div>
      <div className="pad" style={{ paddingTop: 0 }}>
        <p className="sub" style={{ margin: '0 0 8px' }}>A survey looks for good farmland or a deposit and shows what is there before you pay for land. A building put up without one takes its chances.</p>
        <label className="lbl" htmlFor="survey-for">Look for</label>
        <select id="survey-for" className="inp" style={{ margin: '4px 0 8px' }} value={id} onChange={(e) => setId(e.target.value as ProductId)}>
          <optgroup label="Farmland">{SURVEYABLE.filter((x) => E.isCrop(x)).map((x) => <option key={x} value={x}>{RECIPES[x].name}</option>)}</optgroup>
          <optgroup label="Deposits, forests, fishing grounds">{SURVEYABLE.filter((x) => !E.isCrop(x)).map((x) => <option key={x} value={x}>{RECIPES[x].name}</option>)}</optgroup>
        </select>
        <div className="lbl">Where</div>
        <div className="tw" style={{ padding: 0 }}><table className="t">
          <thead><tr><th scope="col">City</th>{crop && <><th scope="col">Harvest</th><th scope="col">Climate</th></>}<th scope="col">Land</th><th scope="col">Rent</th></tr></thead>
          <tbody>{(s.cities ?? []).map((c) => { const x = E.surveyQuote(s, c.id, id); return (
            <tr key={c.id} className={'tap' + (c.id === city ? ' sel' : '')} onClick={() => setCity(c.id)} aria-label={`Survey in ${c.name}`}>
              <th scope="row">{c.name}</th>{crop && <><td className={x.climate < 1 ? 'bad' : ''}>{pct(x.climate)}</td><td>{c.climate ? CLIMATE_NAME[c.climate] : ''}</td></>}
              <td>{cash(x.land.cost)}</td><td>{cash(x.land.weekly)}/wk</td>
            </tr>
          ); })}</tbody>
        </table></div>
        {crop && <p className="muted" style={{ margin: '4px 0 6px', fontSize: 11.5 }}>Harvest: share of a full harvest in this climate.</p>}
        {ore && <p className={q.size > 0.9 ? 'muted' : 'amber'} style={{ margin: '4px 0 6px', fontSize: 11.5 }}>Finds of {RECIPES[id].name} are {findWord(q.size)} in the whole realm today: the average deposit is {pct(q.size)} of the usual size. Heavy digging and searching anywhere makes finds poorer for a while; they recover when it eases. A very good one can always turn up.</p>}
        <div className="kv"><span>Grade it can find</span><span>{pct(q.grade[0])} to {pct(q.grade[1])}, {pct(q.average)} on average</span></div>
        {q.reserve && <div className="kv"><span>Deposit it can find, against an average one</span><span>{pct(q.reserve[0] / average)} to {pct(q.reserve[1] / average)}</span></div>}
        {q.bigOdds > 0 && <div className="kv"><span>Chance of a very big one, {LAND.bigFind[0]} to {LAND.bigFind[1]} times as large</span><span>{pct(q.bigOdds, 1)} a plot</span></div>}
        <div className="kv"><span>Land a find takes, {units(q.land.units)} units</span><span>{cash(q.land.cost)} or {cash(q.land.weekly)}/wk</span></div>
        <div className="ctl" style={{ padding: '8px 0' }}><span><span className="t1">Plots in this round</span><span className="t2">{q.next === undefined ? `the most you can have in a round is ${limit}` : `one more costs ${cash(q.next)}`}</span></span>
          <button className="step" aria-label="Fewer plots" disabled={plots <= 1} onClick={() => setWant(plots - 1)}>−</button><span className="v">{plots}</span>
          <button className="step" aria-label="More plots" disabled={plots >= limit} onClick={() => setWant(plots + 1)}>+</button></div>
        <div className="acts" style={{ padding: '10px 0 0' }}><button className="btn pri" disabled={!!busy} onClick={() => act(E.surveyLand(s, city, id, plots))}>SURVEY {cityOf(s, city).toUpperCase()} · {cash(q.cost)} · {q.weeks} WK</button></div>
        {busy && <p className="amber" style={{ margin: '6px 0 0', fontSize: 12 }}>{busy}.</p>}
      </div>
    </>
  );
}

const plain = (n: number) => (n > 0 ? units(n) : '–');
const Bar = ({ x }: { x: number }): ReactNode => <span className={x > 1 ? 'bad' : x > 0.8 ? 'amber' : ''}>{pct(x)}</span>;
/** What a port or airfield handled last week against its room, companies' own first and the city's after them. */
export function terminalUse(s: GameState, kind: TerminalKind, city: number): { company: number; public: number; companyRoom: number; publicRoom: number; wanted: number } {
  const key = E.terminalKey(kind, city), book = s.haul;
  const companyRoom = E.companyTerminalRoom(s, kind, city), publicRoom = E.publicTerminalRoom(s, kind, city);
  const moved = Math.min(companyRoom + publicRoom, (book?.lastTermPaid?.[key] ?? 0) / (book?.index || 1)), company = Math.min(moved, companyRoom);
  return { company, public: moved - company, companyRoom, publicRoom, wanted: book?.lastTermWant?.[key] ?? 0 };
}
/** The land side of a city on MKTS > CITIES. */
export function CityLand({ s, city }: { s: GameState; city: number }) {
  const c = s.cities?.[city];
  if (!c) return null;
  const crops = ALL_PRODUCT_IDS.filter((id) => E.isCrop(id) && E.climateSuits(s, id, city));
  return (
    <>
      <div className="lbl" style={{ marginTop: 10 }}>Climate</div>
      <div className="kv" style={{ alignItems: 'baseline' }}><span style={{ whiteSpace: 'nowrap' }}>{c.climate ? CLIMATE_NAME[c.climate] : ''}</span><span style={{ fontFamily: 'var(--sans)' }}>{crops.length ? `grows ${crops.map((id) => RECIPES[id].name).join(', ')}` : 'suits no crop'}</span></div>
      <section aria-label="Districts">
        <div className="lbl" style={{ marginTop: 10 }}>Districts · price of a land unit</div>
        <div className="tw" style={{ padding: 0 }}><table className="t">
          <thead><tr><th scope="col">District</th><th scope="col">Price</th><th scope="col">Rent/yr</th><th scope="col">In use</th><th scope="col">Ours</th></tr></thead>
          <tbody>{districtsIn(s, city).map((d) => { const price = E.landPrice(s, city, d); return (
            <tr key={d}><th scope="row">{DISTRICT_NAME[d]}</th><td>{cash(price)}</td><td>{cash(price * LAND.rentYield)}</td><td><Bar x={districtUse(s, city, d)} /></td><td>{plain(E.ownUnits(s, city, d))}</td></tr>
          ); })}</tbody>
        </table></div>
        <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>In use counts homes and city services as {pct(LAND.cityUse)}. Prices climb as a district fills, and it can go past 100%: building there is never refused, only dearer.</p>
      </section>
      <div className="lbl" style={{ marginTop: 10 }}>Minerals · whole realm</div>
      <div className="tw" style={{ padding: 0 }}><table className="t">
        <thead><tr><th scope="col">Mineral</th><th scope="col">Finds are</th><th scope="col">Average find</th><th scope="col">Average grade</th></tr></thead>
        <tbody>{E.ORES.map((id) => { const size = E.averageFind(s, id); return <tr key={id}><th scope="row">{RECIPES[id].name}</th><td className={size < 0.75 ? 'bad' : size < 0.9 ? 'amber' : ''}>{findWord(size)}</td><td>{pct(size)}</td><td>{pct(E.averageGrade(s, id))}</td></tr>; })}</tbody>
      </table></div>
      <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>Average find: its size against a usual deposit. The more the realm has dug and searched for a mineral over the last year and a half, the poorer the finds, in every city alike.</p>
      <div className="lbl" style={{ marginTop: 10 }}>Port and airfield · last week</div>
      {(['port', 'airport'] as const).map((kind) => {
        const u = terminalUse(s, kind, city);
        if (u.publicRoom <= 0) return <div className="kv" key={kind}><span>{E.TERMINAL_NAME[kind]}</span><span>none, the city is inland</span></div>;
        return (
          <div className="kv" key={kind}><span>{E.TERMINAL_NAME[kind]}</span><span>city's own {pct(u.public / u.publicRoom)} full of {cash(u.publicRoom)}/wk<br />{u.companyRoom > 0 ? `companies' ${pct(u.company / u.companyRoom)} full of ${cash(u.companyRoom)}/wk` : 'no company runs one'}</span></div>
        );
      })}
    </>
  );
}
