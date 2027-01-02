/**
 * Land on other screens: the Land block of the build sheet and of a building, empty land under the balance sheet, and what
 * a city has of districts, minerals, ports and airfields.
 */
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { Climate, DistrictId } from '../data/cities.ts';
import { K } from '../data/constants.ts';
import { ALL_PRODUCT_IDS, RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { DISTRICT_IDS, LAND, groupOf, homeDistrict, landUnits, suitedDistricts } from '../data/land.ts';
import type { TerminalKind } from '../data/transport.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState, Plot, Tenure } from '../engine/index.ts';
import { AskFirst, Ln, Note, usd } from './kit.tsx';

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
const emptyRule = () => (LAND.useIt ? `Empty land is taxed ${pct(LAND.holdingTax, 1)} of its value (or of the price paid to another company, if higher) a week and returns to the city after ${LAND.idleWeeks} weeks.` : '');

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
        <thead><tr><th scope="col">District</th><th scope="col">Per unit</th><th scope="col">{rent ? 'Rent/wk' : 'Land'}</th>{shop && <th scope="col">Shoppers</th>}{!isLab(id) && <th scope="col">ROI</th>}</tr></thead>
        <tbody>{districtsIn(s, city).map((d) => {
          const lot = E.quoteLand(s, city, d, need), fits = suits.includes(d), on = !plot && pick.district === d;
          const r = E.estimate(s, id, 1, 100, true, 0, city, undefined, { district: d, tenure: pick.tenure }).roic;
          return (
            <tr key={d} className={'tap' + (on ? ' sel' : '')} onClick={() => set({ district: d, tenure: pick.tenure })} aria-label={`Build in ${DISTRICT_NAME[d]}`}>
              <th scope="row">{DISTRICT_NAME[d]}<span className={'tag ' + (fits ? 'good' : 'muted')} style={{ display: 'block', fontSize: 10 }}>{d === homeDistrict(id) ? 'usual place' : fits ? 'suits it' : `building +${pct(misfit)}`}</span></th>
              <td>{cash(lot.price)}</td><td>{cash(rent ? lot.weekly : lot.cost)}</td>{shop && <td>{pct(LAND.districts[d].traffic)}</td>}
              {!isLab(id) && <td className={r > 0.15 ? 'good' : r < 0 ? 'bad' : ''}>{pct(r)}</td>}
            </tr>
          );
        })}</tbody>
      </table></div>
      {plots.length > 0 && <>
        <div className="lbl" style={{ margin: '8px 0 4px' }}>Or build on land we hold here</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>{plots.map((p) => (
          <button key={p.id} className={'btn sm' + (plot?.id === p.id ? ' on' : '')} style={{ whiteSpace: 'normal', textAlign: 'left', padding: '6px 8px' }} aria-pressed={plot?.id === p.id}
            onClick={() => set(plot?.id === p.id ? { district: homeDistrict(id), tenure: pick.tenure } : { district: p.district, tenure: p.owned > 0 ? 'buy' : 'rent', plot: p })}>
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
/** Asks before empty land goes back to the city, or its lease ends. */
export function GiveUpLand({ s, plot: p, act, onClose, done }: { s: GameState; plot: Plot; act: Act; onClose: () => void; done?: () => void }) {
  const own = p.owned > 0, rent = E.weeklyRent(p.rented, p.rent);
  return (
    <AskFirst s={s} act={act} title={`${DISTRICT_NAME[p.district]}, ${cityOf(s, p.city)}`} cue={`${units(p.owned + p.rented)} units`} pays={own ? undefined : 'You get for it'} label={(pays) => (own ? `SELL TO THE CITY · ${usd(pays)}` : 'END THE LEASE')} order={(x) => E.sellPlot(x, p.id)} onClose={onClose} done={done}>
      {own && <Ln label="Worth today">{usd(E.landValue(s, p.city, p))}</Ln>}{own && <Ln kind="s" label="the city keeps">{pct(LAND.sellFee)} of it</Ln>}
      {rent > 0 && <Ln label="Rent a week that ends">{usd(rent)}</Ln>}
      {p.find && <Note bad head="What was found there is lost to you.">{RECIPES[p.find.recipe].name}, grade {pct(p.find.grade)}. What the survey cost is written off.</Note>}
      {p.ask !== undefined && <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>It comes off the public list.</p>}
      <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>It happens at once and cannot be taken back.</p>
    </AskFirst>
  );
}
/** Land with nothing on it: what it costs to hold and how long it can stay empty. */
export function EmptyLand({ s, act, build }: { s: GameState; act: Act; build?: (p: Plot) => void }) {
  const plots = s.plots ?? [], [leaving, setLeaving] = useState<number | null>(null), going = plots.find((p) => p.id === leaving);
  if (!plots.length) return null;
  return (
    <>
      <div className="sec"><h2>Empty land</h2><span>{plots.length} plot{plots.length > 1 ? 's' : ''}</span></div>
      {plots.map((p) => {
        const value = E.landValue(s, p.city, p), left = weeksLeft(s, p);
        const tax = Math.round((p.cost * K.propertyTaxRate) / K.ticksPerYear) + E.idleTax(s, p);
        return (
          <div className="pad" key={p.id} style={{ borderBottom: '1px solid var(--line)' }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{DISTRICT_NAME[p.district]}, {cityOf(s, p.city)}</b><span className="mono" style={{ fontSize: 12 }}>{units(p.owned + p.rented)} units {p.owned > 0 ? 'bought' : 'rented'}</span></div>
            {p.find && <div className="good" style={{ fontSize: 12.5 }}>{findText(p.find)}</div>}
            <div className="mono muted" style={{ fontSize: 11, margin: '3px 0 6px' }}>
              {p.owned > 0 ? `paid ${cash(p.cost)} · worth ${cash(value)} · tax ${cash(tax)}/wk` : `rent ${cash(E.weeklyRent(p.rented, p.rent))}/wk`}
              {left !== null && <> · <span className={left <= K.ticksPerQuarter ? 'bad' : ''}>back to the city in {left} wk</span></>}
            </div>
            <div style={{ display: 'flex', gap: 6 }}>
              {build && <button className="btn sm pri" onClick={() => build(p)}>BUILD ON IT</button>}
              <button className="btn sm" onClick={() => setLeaving(p.id)}>{p.owned > 0 ? `SELL · ${cash(E.saleProceeds(value))}` : 'END LEASE'}</button>
            </div>
          </div>
        );
      })}
      {going && <GiveUpLand s={s} plot={going} act={act} onClose={() => setLeaving(null)} />}
      <p className="sub pad" style={{ margin: 0 }}>{emptyRule()}{LAND.useIt ? ` The city then pays ${pct(LAND.idleRefund)} of what bought land cost or is worth, whichever is less.` : ''}</p>
    </>
  );
}

/** How finds of a mineral stand against normal, in plain words. */
const findWord = (size: number): string => (size > 0.985 ? 'normal' : size > 0.9 ? 'a little poorer' : size > 0.75 ? 'poorer' : 'much poorer');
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
