/** OPS, LAND: every piece of land held, surveys and what they found, the public list, and what land costs in each city. */
import { useState } from 'react';
import { QUARTER_WEEKS, area, clean, many, money, one, pct, short, usd } from '../format.ts';
import { climateName, districtName, productOf as entryOf, rules } from '../catalog.ts';
import type { PlayerView } from '../types.ts';
import { Choice, Dock, Ln, Row, Screen, Strip, Table, TightSec, useKept } from '../ui.tsx';
import type { Cell } from '../ui.tsx';
import { cityOf, productOf } from './look.ts';

type LandView = PlayerView['me']['land'];
type Holding = LandView['holdings'][number];
const idOf = (r: Holding): string => r.use.kind + r.use.id;
const tenure = (r: Holding): string => (r.bought > 0 ? (r.rented > 0 ? 'part rented' : 'bought') : 'rented');
const headOf = (r: Holding): Cell => ({
  text: `${r.cityName}, ${r.districtName}`, subTone: r.use.kind === 'empty' ? 'bad' : undefined,
  sub: `${tenure(r)} · ${r.use.kind === 'empty' ? (r.weeksLeft === null ? 'empty' : `empty, lost in ${r.weeksLeft} wk`) : r.use.name + (r.use.building ? ', being built' : '')}`,
});
/** Grade and deposit of a piece of ground, as two cells. */
const ground = (f: { grade: number | null; deposit: number | null }): Cell[] => [f.grade === null ? { text: '–' } : { text: pct(f.grade, 0), tone: 'good' }, f.deposit === null ? { text: '–', sub: f.grade === null ? undefined : 'farmland' } : { text: pct(f.deposit, 0), tone: f.deposit >= 1 ? 'good' : '', sub: 'of average' }];
const Ground = ({ f }: { f: { grade: number | null; deposit: number | null } }) => <>{f.grade !== null && <Ln label="Grade" tone="good">{pct(f.grade, 0)}</Ln>}{f.deposit !== null && <Ln label="Deposit, against an average one">{pct(f.deposit, 0)}</Ln>}</>;

/** Where the land of a find is, as finds of a product are always in the same district. */
const inDistrict = (product: string): string => { const d = entryOf(product)?.building.homeDistrict; return d ? ` of ${districtName(d)}` : ''; };
/** What becomes of land that nothing is built on. Empty when the world has no such rule, or the rules are not here yet. */
export function emptyRule(): string {
  const R = rules()?.land;
  return R?.useIt ? `Empty land is taxed ${clean(pct(R.idleTaxAWeek))} of its value (or of the price paid to another company, if higher) a week and returns to the city after ${many(R.idleWeeks, 'week')}. The city then pays ${clean(pct(R.idleRefund))} of what bought land cost or is worth, whichever is less.` : '';
}
const LeftEmpty = () => { const R = rules()?.land; return R?.useIt ? <Ln label="Left empty, it goes back to the city in" tone="amber">{many(R.idleWeeks, 'week')}</Ln> : null; };

export function Land({ v, chosen, openSite }: { v: PlayerView; chosen?: string; openSite: (id: number) => void }) {
  const [city, setCity] = useKept('land-city', v.cities[0]?.id ?? 0), [sel, setSel] = useState(chosen ?? null), l = v.me.land, here = v.cities.find((c) => c.id === city) ?? v.cities[0];
  const pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null), districtOf = (o: { city: number; district: string }): string => v.cities.find((c) => c.id === o.city)?.districts.find((d) => d.id === o.district)?.name ?? '';
  // What the land of a listed find would cost us comes apart from the find itself.
  const listed = v.land.finds.flatMap((f) => { const cost = l.listed.find((x) => x.id === f.id); return cost ? [{ ...f, ...cost }] : []; });
  // The list does not say which offers are our own, so those that match land we ask a price for are left out.
  const ours = l.holdings.filter((h) => h.ask !== undefined), offers = v.land.offers.filter((o) => !ours.some((h) => h.ask === o.ask && h.city === o.city && h.district === o.district && Math.abs(h.bought - (o.units ?? 0)) < 0.01));
  const R = rules()?.land, held = l.holdings.find((r) => idOf(r) === sel), found = l.found.find((r) => 'found' + r.id === sel), find = listed.find((r) => 'listed' + r.id === sel), offer = offers.find((r) => 'offer' + r.id === sel), search = l.searching.find((r) => 'search' + r.id === sel);
  return (
    <Screen chosen={sel} strip={<Strip cells={[
      ['Units held', one(l.units), l.cities === 1 ? '1 city' : `${l.cities} cities`], ['Bought', money(l.worth), 'today'], ['Cost', money(l.weekly), 'a week'],
      ['Idle', one(l.idleUnits), l.idleWeeksLeft === null ? 'none empty' : `${l.idleWeeksLeft} wk left`, l.idleWeeksLeft === null ? '' : l.idleWeeksLeft <= QUARTER_WEEKS ? 'bad' : 'amber'],
    ]} />} dock={held ? <HeldPanel v={v} r={held} openSite={openSite} onClose={close} />
      : found ? <Dock title={`${found.name}, ${found.cityName}`} cue="found · only you see it" onClose={close}><Ground f={found} /><Ln label="Land it takes">{area(found.units)} units{inDistrict(found.product)}</Ln><Ln label="To buy it">{usd(found.claimCost)}</Ln><Ln label="Or to rent it">{usd(found.claimRent)} a week</Ln><LeftEmpty /><p className="sub" style={{ margin: '8px 0 0' }}>It waits for your review. What you pass on goes on the public list{R && ` for ${many(R.listWeeks, 'week')}`}, where any company can take it.</p></Dock>
      : find ? <Dock title={`${productOf(find.product)}, ${cityOf(v, find.city)}`} cue={`${find.weeksLeft} wk on the list`} onClose={close}><Ground f={find} /><Ln label="Land it takes">{area(find.units)} units{inDistrict(find.product)}</Ln><Ln label="To buy it">{usd(find.claimCost)}</Ln><Ln label="Or to rent it">{usd(find.claimRent)} a week</Ln><LeftEmpty /></Dock>
      : offer ? <Dock title={`${offer.product ? productOf(offer.product) : districtOf(offer)}, ${cityOf(v, offer.city)}`} cue="sold by a company" onClose={close}><Ground f={offer} /><Ln label="Land">{area(offer.units)} units of {districtOf(offer)}</Ln><Ln label="Worth as plain land">{usd(offer.worth)}</Ln><Ln label="The price">{usd(offer.ask)}</Ln>{offer.weeksLeft !== null && <Ln label="Left empty, it goes back to the city in" tone="amber">{many(offer.weeksLeft, 'week')}</Ln>}</Dock>
      : search && <Dock title={`${search.name}, ${search.cityName}`} cue="under way" onClose={close}><Ln label="The answer comes in">{many(search.weeksLeft, 'week')}</Ln><Ln label="Paid for the search">{usd(search.paid)}</Ln><Ln label="After that">you review it, in your own time</Ln></Dock>}>
      <TightSec title="Land held" />
      {l.holdings.length > 0 ? <Table cols={[['City and district', 43], ['Units', 14], ['Worth', 22], ['A week', 21]]}>
        {l.holdings.map((r) => <Row key={idOf(r)} sel={sel === idOf(r)} tap={() => pick(idOf(r))} head={headOf(r)} cells={[area(r.units), r.bought > 0 ? { text: money(r.worth), sub: r.ask === undefined ? undefined : `asks $${short(r.ask)}`, subTone: 'amber' } : '–', { text: money(r.weekly), sub: r.rent > 0 ? (r.tax > 0 ? 'rent and tax' : 'rent') : 'tax' }]} />)}
      </Table> : <div className="pad sub">No land yet. A building brings its own, or a survey finds some.</div>}
      {l.idleUnits > 0 && <p className="muted" style={{ margin: 0, padding: '6px 12px 0', fontSize: 11.5 }}>{emptyRule()}</p>}
      <TightSec title="Surveys" right={l.found.length ? `${many(l.found.length, 'find')} to review` : l.searching.length ? 'under way' : 'none open'} />
      <Table cols={[['Search', 43], ['Grade', 16], ['Deposit', 21], ['Weeks', 20]]}>
        {l.found.map((f) => <Row key={f.id} sel={sel === 'found' + f.id} tap={() => pick('found' + f.id)} head={{ text: `${f.name}, ${f.cityName}`, sub: 'found · only you see it', subTone: 'good' }} cells={[...ground(f), '–']} />)}
        {l.searching.map((f) => <Row key={f.id} sel={sel === 'search' + f.id} tap={() => pick('search' + f.id)} head={{ text: `${f.name}, ${f.cityName}`, sub: `under way · paid ${money(f.paid)}` }} cells={['–', '–', { text: String(f.weeksLeft), sub: 'left' }]} />)}
        {!l.found.length && !l.searching.length && <Row head="None" cells={['–', '–', '–']} />}
      </Table>
      <p className="muted" style={{ margin: 0, padding: '6px 12px 0', fontSize: 11.5 }}>A survey takes {many(l.survey.weeks, 'week')} and costs {money(l.survey.from)} or more, for up to {many(l.survey.limit, 'plot')} in one round.</p>
      {l.survey.blocked && !l.found.length && <p className="amber" style={{ margin: 0, padding: '4px 12px 0', fontSize: 12.5 }}>{l.survey.blocked}.</p>}
      <TightSec title="Public list" right="open to every company" />
      <Table cols={[['Land', 43], ['Grade', 16], ['Deposit', 21], ['Price', 20]]}>
        {listed.map((f) => <Row key={'l' + f.id} sel={sel === 'listed' + f.id} tap={() => pick('listed' + f.id)} head={{ text: `${productOf(f.product)}, ${cityOf(v, f.city)}`, sub: `listed for ${f.weeksLeft} more wk` }} cells={[...ground(f), money(f.claimCost)]} />)}
        {offers.map((o) => { const id = 'offer' + o.id; return <Row key={id} sel={sel === id} tap={() => pick(id)} head={{ text: `${o.product ? productOf(o.product) : districtOf(o)}, ${cityOf(v, o.city)}`, sub: o.grade === null ? 'by a company, not surveyed' : 'sold by a company' }} cells={[...ground(o), money(o.ask)]} />; })}
        {!listed.length && !offers.length && <Row head={{ text: 'Empty', sub: 'finds companies pass on' }} cells={['–', '–', '–']} />}
      </Table>
      {here && <>
        <TightSec title="District prices" right={`per unit${here.climate ? ` · ${climateName(here.climate).toLowerCase()}` : ''}`} />
        <div style={{ padding: '2px 12px', flex: 'none' }}>{v.cities.length <= 4 ? <Choice label="City" value={String(here.id)} set={(x) => setCity(Number(x))} options={v.cities.map((c) => [String(c.id), c.name.toUpperCase()])} />
          : <select className="inp" aria-label="City" value={here.id} onChange={(e) => setCity(Number(e.target.value))}>{v.cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</div>
        <Table low cols={[['District', 28], ['Buy', 18], ['Rent / yr', 20], ['Full', 14], ['Shoppers', 20]]}>
          {here.districts.map((d) => <Row key={d.id} head={d.name} cells={[money(d.price), money(d.rentYear), { text: <span className={'full' + ((d.full ?? 0) > 0.8 ? ' hot' : '')}>{pct(d.full, 0)}<u aria-hidden="true"><u style={{ width: `${Math.min(1, d.full ?? 0) * 100}%` }} /></u></span> }, pct(d.shoppers, 0)]} />)}
        </Table>
        {R && <p className="muted" style={{ margin: 0, padding: '6px 12px 0', fontSize: 11.5 }}>Rent follows the land price: it can rise {clean(pct(R.rentRiseAWeek))} a week at most and falls at once. Selling bought land to the city costs {clean(pct(R.saleFee))} of its worth.{R.ownShareSurcharge && ' The more of a district you hold, the dearer its next unit.'}</p>}
      </>}
      <div style={{ flex: 'none', height: 8 }} />
    </Screen>
  );
}
function HeldPanel({ v, r, openSite, onClose }: { v: PlayerView; r: Holding; openSite: (id: number) => void; onClose: () => void }) {
  const paid = r.use.kind === 'building' ? v.me.facilities.find((f) => f.id === r.use.id)?.land?.cost : undefined;
  return (
    <Dock title={`${r.cityName}, ${r.districtName}`} cue={`${area(r.units)} units ${tenure(r)}`} onClose={onClose} foot={r.use.kind === 'building' && <button className="btn" onClick={() => openSite(r.use.id)}>OPEN THE BUILDING</button>}>
      <Ln label="Used for">{r.use.kind === 'empty' ? 'nothing yet' : r.use.name}</Ln>
      {r.find && <Ln label="Found here" tone="good">{r.find.name}, grade {pct(r.find.grade, 0)}</Ln>}
      {r.bought > 0 && <Ln label={paid === undefined ? 'Worth today' : 'Paid · worth today'}>{paid === undefined ? '' : `${usd(paid)} · `}{usd(r.worth)}</Ln>}
      {r.ask !== undefined && <Ln label="Asked of other companies" tone="amber">{usd(r.ask)}</Ln>}
      {r.rent > 0 && <Ln label="Rent a week">{usd(r.rent)}</Ln>}{r.tax > 0 && <Ln label="Tax a week">{usd(r.tax)}</Ln>}
      {r.weeksLeft !== null && <Ln label="Goes back to the city in" tone={r.weeksLeft <= QUARTER_WEEKS ? 'bad' : 'amber'}>{many(r.weeksLeft, 'week')}</Ln>}
      {r.use.kind === 'terminal' && <p className="sub" style={{ margin: '8px 0 0' }}>It is run under MKTS, FREIGHT.</p>}
    </Dock>
  );
}
