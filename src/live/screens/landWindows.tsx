/** The windows of OPS, LAND: a survey and its review, the public list, and land bought, rented, offered or given up. As in the sandbox (`src/app/LandOps.tsx`). */
import { useState } from 'react';
import { buildingName, climateName, districtName, productOf as entryOf, rules } from '../catalog.ts';
import { area, many, money, one, pct, usd } from '../format.ts';
import { askLines, giveUpLines, landLines, listedLines, morePlots, offerLines, reviewLabel, reviewLines, surveyLines, surveyStrip } from '../physical.ts';
import type { Take, Tenure } from '../physical.ts';
import { effect, preview } from '../preview.ts';
import type { OrderArgs, PlayerView } from '../types.ts';
import { Choice, Setting, Strip } from '../ui.tsx';
import { ActionWindow, Items, Stepper, creditOf, dollarText, useAsk, useFunded, useMoney, usePriced, leftAfter } from '../window.tsx';
import { cityOf, productOf } from './look.ts';

type LandView = PlayerView['me']['land'];
type Holding = LandView['holdings'][number];
type Product = OrderArgs['surveyLand']['id'];
type District = OrderArgs['buyPlot']['district'];
interface Base { v: PlayerView; onClose: () => void }
const TENURES: [Tenure, string][] = [['buy', 'BUY'], ['rent', 'RENT']];
/** What this world allows. */
const tenures = (): [Tenure, string][] => { const R = rules()?.land; return TENURES.filter(([t]) => R?.[t] !== false); };
const Cities = ({ v, value, set }: { v: PlayerView; value: number; set: (id: number) => void }) => <Setting label="City"><select className="inp" style={{ width: 200 }} aria-label="City" value={value} onChange={(e) => set(Number(e.target.value))}>{v.cities.map((c) => <option key={c.id} value={c.id}>{c.name}{c.climate ? ` · ${climateName(c.climate).toLowerCase()}` : ''}</option>)}</select></Setting>;

export function SurveyWindow({ v, city: start, onClose }: Base & { city: number }) {
  const { options, limit } = v.me.land.survey, crops = options.filter((o) => entryOf(o.product)?.building.crop), rest = options.filter((o) => !crops.includes(o)), most = Math.max(1, limit ?? 1);
  const [city, setCity] = useState(start), [id, setId] = useState<Product>((crops[0] ?? options[0]).product), [plots, setPlots] = useState(1), ask = (n: number, credit?: number) => preview('survey', { city, product: id, plots: n, ...(credit ? { credit } : {}) });
  const p = useFunded((credit) => ask(plots, credit), (x) => ({ funds: x })), next = (p.figures as { next?: number | null } | null)?.next, more = useAsk(plots < most && p.figures && next === undefined ? ask(plots + 1) : null), climate = v.cities.find((c) => c.id === city)?.climate ?? null;
  return (
    <ActionWindow title="Order a survey" cue={`company cash ${usd(v.me.money.cash)}`} onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} strip={<Strip cells={surveyStrip(p.figures, plots)} />}
      label={`SURVEY${p.figures ? ` · ${usd(p.figures.cost)}` : ''}`} order={{ name: 'surveyLand', args: { city, id, plots, ...creditOf(p.pay) } }}>
      <Setting label="Look for"><select className="inp" style={{ width: 200 }} aria-label="Look for" value={id} onChange={(e) => setId(e.target.value as Product)}>
        <optgroup label="Farmland">{crops.map((o) => <option key={o.product} value={o.product}>{o.name}</option>)}</optgroup><optgroup label="Deposits, forests, fishing grounds">{rest.map((o) => <option key={o.product} value={o.product}>{o.name}</option>)}</optgroup>
      </select></Setting>
      <Cities v={v} value={city} set={setCity} />
      <Stepper label="Plots in this round" note={morePlots(plots, most, next, more.current ? more.figures?.cost ?? null : null, p.current)} value={plots} set={setPlots} step={1} min={1} max={most} typed={false} width={44} />
      <Items items={surveyLines(p.figures, id, plots, climate, p.pay.need, (v.market.finds as Record<string, { size: number | null; grade: number | null }>)[id])} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
/** The round that came back: take any of the finds, and the rest go on the public list. */
export function ReviewWindow({ v, onClose }: Base) {
  const finds = v.me.land.found, [picked, setPicked] = useState<Record<number, Tenure>>({}), takes: Take[] = finds.flatMap((f) => (picked[f.id] ? [{ id: f.id, tenure: picked[f.id] }] : [])), f = finds[0];
  const p = useFunded((credit) => (finds.length ? preview('review', { takes, ...(credit ? { credit } : {}) }) : null), (x) => ({ funds: x }));
  if (!f) return null;
  const mixed = finds.some((x) => x.product !== f.product || x.city !== f.city), at = entryOf(f.product)?.building.homeDistrict;
  return (
    <ActionWindow title={mixed ? 'Survey finds' : `${f.name}, ${f.cityName}`} cue={many(finds.length, 'find')} onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={reviewLabel(takes.length, finds.length)} order={{ name: 'reviewSurvey', args: { takes, ...creditOf(p.pay) } }}
      strip={<Strip cells={[['Buy one', mixed ? '–' : money(f.claimCost), mixed ? 'see below' : 'land price'], ['Rent one', mixed ? '–' : money(f.claimRent), mixed ? 'see below' : 'a week'], ['You take', String(takes.length), `of ${finds.length}`], ['Paid now', p.figures ? money(p.figures.cost) : '–', 'for land']]} />}>
      {finds.map((x) => (
        <Setting key={x.id} label={<>{mixed && `${x.name}, ${x.cityName} · `}Grade <span className="good">{pct(x.grade, 0)}</span></>} note={`${x.deposit === null ? 'farmland' : `deposit ${pct(x.deposit, 0)} of average`}${mixed ? ` · ${money(x.claimCost)} or ${money(x.claimRent)} a week` : ''}`}>
          <Choice<Tenure | 'pass'> label={`Find of grade ${pct(x.grade, 0)}`} value={picked[x.id] ?? 'pass'} options={[['pass', 'PASS'], ...tenures()]} set={(to) => { const next = { ...picked }; if (to === 'pass') delete next[x.id]; else next[x.id] = to; setPicked(next); }} />
        </Setting>
      ))}
      {!mixed && <div className="ln"><span>Land each takes{at ? `, in ${districtName(at)}` : ''}</span><span>{area(f.units)} units</span></div>}
      <Items items={reviewLines(p.figures, takes.length, p.pay.need)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}

// --- the public list ------------------------------------------------------------------------
export type Listed = PlayerView['land']['finds'][number] & LandView['listed'][number];
export function ListedWindow({ v, find: f, start, onClose }: Base & { find: Listed; start: Tenure }) {
  const [tenure, setTenure] = useState(start), args = { id: f.id, tenure }, p = usePriced('takeListed', args, tenure === 'buy' ? f.claimCost : 0);
  return (
    <ActionWindow title={`${productOf(f.product)}, ${cityOf(v, f.city)}`} cue={`${f.weeksLeft} wk on the list`} onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={tenure === 'buy' ? `BUY IT · ${usd(f.claimCost)}` : `RENT IT · ${usd(f.claimRent)} A WEEK`} order={{ name: 'takeListed', args: { ...args, ...creditOf(p.pay) } }}>
      <Choice label="Buy or rent the land" value={tenure} set={setTenure} options={tenures()} />
      <Items items={listedLines(p.figures, f, tenure, p.pay.need)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function OfferWindow({ v, offer: o, onClose }: Base & { offer: PlayerView['land']['offers'][number] }) {
  const p = usePriced('buyOffer', { id: o.id }, o.ask), name = districtName(o.district);
  return (
    <ActionWindow title={`${o.product ? productOf(o.product) : name}, ${cityOf(v, o.city)}`} cue="sold by a company" onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={`BUY IT · ${usd(o.ask)}`} order={{ name: 'buyOffer', args: { id: o.id, ...creditOf(p.pay) } }}>
      <Items items={offerLines(p.figures, o, name, p.pay.need)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}

// --- our own empty land, and new land -------------------------------------------------------
export function AskWindow({ v: _, plot: h, onClose }: Base & { plot: Holding }) {
  const [n, setN] = useState(Math.round((h.worth ?? 0) / 100)), price = n * 100, p = useAsk(n > 0 ? preview('askForPlot', { id: h.use.id, price }) : null);
  return (
    <ActionWindow title="Sell to another company" cue={`${area(h.units)} units`} onClose={onClose} answer={p} missing={n > 0 ? null : 'Enter a price.'} label={`ASK ${usd(price)}`} order={{ name: 'askForPlot', args: { id: h.use.id, price } }}>
      <Stepper label="Price" note={`worth ${usd(h.worth)} as plain land`} value={n} set={setN} step={1000} width={100} show={dollarText} />
      <Items items={askLines(p.figures, h.weeksLeft)} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function GiveUpWindow({ plot: h, onClose }: Base & { plot: Holding }) {
  const p = useAsk(effect('sellPlot', { id: h.use.id }));
  return <ActionWindow title={`${h.districtName}, ${h.cityName}`} cue={`${area(h.units)} units`} onClose={onClose} answer={p} danger label={h.bought > 0 ? 'SELL TO THE CITY' : 'END THE LEASE'} order={{ name: 'sellPlot', args: { id: h.use.id } }}><Items items={giveUpLines(p.figures, h)} /></ActionWindow>;
}
/** Land for nothing yet, in any district of any city. */
export function TakeLandWindow({ v, city: startCity, district: startDistrict, onClose }: Base & { city: number; district: string }) {
  const [city, setCity] = useState(startCity), [want, setDistrict] = useState(startDistrict), [units, setUnits] = useState(10), [tenure, setTenure] = useState<Tenure>(tenures()[0]?.[0] ?? 'buy'), here = v.cities.find((c) => c.id === city)?.districts ?? [], district = (here.some((d) => d.id === want) ? want : here[0]?.id ?? want) as District;
  const args = { city, district, units, tenure }, p = useFunded((credit) => (units > 0 ? preview('land', { ...args, ...(credit ? { credit } : {}) }) : null), (x) => ({ funds: x })), m = useMoney('buyPlot', args, p), x = p.figures;
  // The kinds of building that usually stand there tell how much land to take.
  const usual = v.me.facilities.map((f) => f.recipe).filter((r, n, all) => all.indexOf(r) === n && entryOf(r)?.building.homeDistrict === district);
  return (
    <ActionWindow title="Take land" cue={districtName(district)} onClose={onClose} answer={p} missing={units > 0 ? null : 'Enter how many units.'} pay={{ ...leftAfter(p, m), rate: v.me.funding.rate }} label={`${tenure === 'buy' ? 'BUY' : 'RENT'} ${one(units).replace('.0', '')} UNITS${x ? ` · ${usd(tenure === 'buy' ? x.cost : x.weekly)}${tenure === 'rent' ? ' A WEEK' : ''}` : ''}`} order={{ name: 'buyPlot', args: { ...args, ...creditOf(p.pay) } }}>
      <Cities v={v} value={city} set={setCity} />
      <Setting label="District"><select className="inp" style={{ width: 200 }} aria-label="District" value={district} onChange={(e) => setDistrict(e.target.value)}>{here.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Setting>
      <Stepper label="Units" note={usual.length ? usual.slice(0, 2).map((r) => `${buildingName(r)} takes ${area(entryOf(r)!.building.land)}`).join(' · ') : 'a building shows what it takes under BUILD'} value={units} set={setUnits} step={1} min={0} width={70} />
      <Choice label="Buy or rent the land" value={tenure} set={setTenure} options={tenures()} />
      <Items items={landLines(x, m.figures, tenure, p.pay.need)} dim={x !== null && !p.current} />
    </ActionWindow>
  );
}
