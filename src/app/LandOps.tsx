/** OPS, LAND: every piece of land held, surveys and what they found, and what land costs in each city. */
import { useState } from 'react';
import { K } from '../data/constants.ts';
import { LAND, homeDistrict } from '../data/land.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { GameState, Plot } from '../engine/index.ts';
import { Choice, Ln, Panel, Row, Screen, Sec, Strip, Table, Window, many, money, one, pct, usd } from './kit.tsx';
import type { Act, Cell } from './kit.tsx';

const doing = (act: Act, done: () => void) => (r: string | null): void => { act(r); if (r === null) done(); };
const area = (n: number): string => (n < 1 ? n.toFixed(2) : one(n));

export function LandOps({ s, act, build, openSite }: { s: GameState; act: Act; build: (p: Plot) => void; openSite: (id: number) => void }) {
  const [city, setCity] = useState(0), [sel, setSel] = useState<string | null>(null), [ordering, setOrdering] = useState(false), v = E.landView(s, city), cities = s.cities ?? [];
  const pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null), idOf = (r: E.LandRow) => r.use.kind + r.use.id;
  const held = v.holdings.find((r) => idOf(r) === sel), find = v.found.find((r) => 'find' + r.id === sel), search = v.searching.find((r) => 'search' + r.id === sel);
  const tenure = (r: E.LandRow): string => (r.bought > 0 ? (r.rented > 0 ? 'part rented' : 'bought') : 'rented');
  const head = (r: E.LandRow): Cell => ({
    text: `${r.cityName}, ${r.districtName}`, subTone: r.use.kind === 'empty' ? 'bad' : undefined,
    sub: `${tenure(r)} · ${r.use.kind === 'empty' ? (r.weeksLeft === null ? 'empty' : `empty, lost in ${r.weeksLeft} wk`) : r.use.name + (r.use.building ? ', being built' : '')}`,
  });
  return (
    <>
      <Screen chosen={sel} strip={<Strip cells={[
        ['Units held', one(v.units), v.cities === 1 ? '1 city' : `${v.cities} cities`], ['Bought', money(v.worth), 'today'], ['Cost', money(v.weekly), 'a week'],
        ['Idle', one(v.idleUnits), v.idleWeeksLeft === null ? 'none empty' : `${v.idleWeeksLeft} wk left`, v.idleWeeksLeft === null ? '' : v.idleWeeksLeft <= K.ticksPerQuarter ? 'bad' : 'amber'],
      ]} />} dock={held ? <HeldPanel s={s} r={held} how={tenure(held)} act={act} build={build} openSite={openSite} onClose={close} /> : find ? <FindPanel s={s} f={find} act={act} onClose={close} /> : search && (
        <Panel title={`${search.name}, ${search.cityName}`} cue="under way" onClose={close}><Ln label="The answer comes in">{many(search.weeksLeft, 'week')}</Ln><Ln label="Paid for the search">{usd(search.paid)}</Ln><Ln label="Then you have, to decide">{LAND.offerWeeks} weeks</Ln></Panel>
      )}>
        <Sec title="Land held" />
        <Table cols={[['City and district', 43], ['Units', 14], ['Worth', 22], ['A week', 21]]}>
          {v.holdings.map((r) => <Row key={idOf(r)} sel={sel === idOf(r)} tap={() => pick(idOf(r))} head={head(r)} cells={[area(r.units), r.bought > 0 ? money(r.worth) : '–', { text: money(r.weekly), sub: r.rent > 0 ? (r.tax > 0 ? 'rent and tax' : 'rent') : 'tax' }]} />)}
        </Table>
        {!v.holdings.length && <div className="pad sub">No land yet. A building brings its own, or a survey finds some.</div>}
        <Sec title="Surveys" right={`${v.found.length + v.searching.length} open`} />
        <Table cols={[['Search', 43], ['Grade', 16], ['Deposit', 21], ['Weeks', 20]]}>
          {v.found.map((f) => <Row key={f.id} sel={sel === 'find' + f.id} tap={() => pick('find' + f.id)} head={{ text: `${f.name}, ${f.cityName}`, sub: `found · claim for ${money(f.claimCost)}`, subTone: 'good' }}
            cells={[{ text: pct(f.grade, 0), tone: 'good' }, f.deposit === null ? { text: '–', sub: 'farmland' } : { text: pct(f.deposit, 0), tone: f.deposit >= 1 ? 'good' : '', sub: 'of average' }, { text: String(f.weeksLeft), sub: 'to decide' }]} />)}
          {v.searching.map((f) => <Row key={f.id} sel={sel === 'search' + f.id} tap={() => pick('search' + f.id)} head={{ text: `${f.name}, ${f.cityName}`, sub: `under way · paid ${money(f.paid)}` }} cells={['–', '–', { text: String(f.weeksLeft), sub: 'left' }]} />)}
          {!v.found.length && !v.searching.length && <Row head={{ text: 'None', sub: 'order one below' }} cells={['–', '–', '–']} />}
        </Table>
        <div style={{ padding: '6px 12px 0', flex: 'none' }}><button className="btn" style={{ width: '100%', fontSize: 11 }} onClick={() => setOrdering(true)}>ORDER A SURVEY · {v.survey.weeks} WEEKS · FROM {money(v.survey.from).toUpperCase()}</button></div>
        <Sec title="District prices" right={`per unit · ${v.climateName.toLowerCase()}`} />
        <div style={{ padding: '2px 12px', flex: 'none' }}>{cities.length <= 4 ? <Choice label="City" value={city} set={setCity} options={cities.map((c) => [c.id, c.name.toUpperCase()])} />
          : <select className="inp" aria-label="City" value={city} onChange={(e) => setCity(Number(e.target.value))}>{cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</div>
        <Table low cols={[['District', 28], ['Buy', 18], ['Rent / yr', 20], ['Full', 14], ['Shoppers', 20]]}>
          {v.districts.map((d) => <Row key={d.id} head={d.name} cells={[money(d.price), money(d.rentYear), { text: <span className={'full' + (d.full > 0.8 ? ' hot' : '')}>{pct(d.full, 0)}<u aria-hidden="true"><u style={{ width: `${Math.min(1, d.full) * 100}%` }} /></u></span> }, pct(d.shoppers, 0)]} />)}
        </Table>
        <div style={{ flex: 'none', height: 8 }} />
      </Screen>
      {ordering && <SurveyWindow s={s} act={act} start={city} onClose={() => setOrdering(false)} />}
    </>
  );
}
const EMPTY_RULE = (): string => (LAND.useIt ? `Empty land is taxed ${pct(LAND.holdingTax)} of its value a week and goes back to the city after ${LAND.idleWeeks} weeks. The city then pays ${pct(LAND.idleRefund, 0)} of what bought land cost or is worth, whichever is less.` : '');
function HeldPanel({ s, r, how, act, build, openSite, onClose }: { s: GameState; r: E.LandRow; how: string; act: Act; build: (p: Plot) => void; openSite: (id: number) => void; onClose: () => void }) {
  const plot = r.use.kind === 'empty' ? s.plots?.find((p) => p.id === r.use.id) : undefined, land = plot ?? (r.use.kind === 'building' ? s.facilities.find((f) => f.id === r.use.id)?.land : undefined);
  return (
    <Panel title={`${r.cityName}, ${r.districtName}`} cue={`${area(r.units)} units ${how}`} onClose={onClose} foot={
      plot ? <><button className="btn" onClick={() => doing(act, onClose)(E.sellPlot(s, plot.id))}>{r.bought > 0 ? `SELL · ${usd(E.saleProceeds(r.worth))}` : 'END LEASE'}</button><button className="btn go" onClick={() => build(plot)}>BUILD ON IT</button></>
        : r.use.kind === 'building' && <button className="btn" onClick={() => openSite(r.use.id)}>OPEN THE BUILDING</button>}>
      <Ln label="Used for">{r.use.kind === 'empty' ? 'nothing yet' : r.use.name}</Ln>
      {r.find && <Ln label="Found here" tone="good">{r.find.name}, grade {pct(r.find.grade, 0)}{plot?.find?.reserve === undefined ? '' : ` · deposit ${pct(plot.find.reserve / E.averageReserve(plot.find.recipe, 1), 0)}`}</Ln>}
      {r.bought > 0 && <Ln label={land ? 'Paid · worth today' : 'Worth today'}>{land ? `${usd(land.cost)} · ` : ''}{usd(r.worth)}</Ln>}
      {r.rent > 0 && <Ln label="Rent a week">{usd(r.rent)}</Ln>}{r.tax > 0 && <Ln label="Tax a week">{usd(r.tax)}</Ln>}
      {r.weeksLeft !== null && <Ln label="Goes back to the city in" tone={r.weeksLeft <= K.ticksPerQuarter ? 'bad' : 'amber'}>{many(r.weeksLeft, 'week')}</Ln>}
      {plot && <p className="sub" style={{ margin: '8px 0 0', fontSize: 12.5 }}>{EMPTY_RULE()}</p>}
      {r.use.kind === 'terminal' && <p className="sub" style={{ margin: '8px 0 0' }}>It is run under MKTS, FREIGHT.</p>}
    </Panel>
  );
}
function FindPanel({ s, f, act, onClose }: { s: GameState; f: E.FindRow; act: Act; onClose: () => void }) {
  const short = E.claimRefusal(s, f), done = doing(act, onClose);
  return (
    <Panel title={`${f.name}, ${f.cityName}`} cue={`${f.weeksLeft} wk to decide`} onClose={onClose} foot={<>
      <button className="btn" onClick={() => done(E.dropSurvey(s, f.id))}>LET GO</button>
      {LAND.allowRent && <button className="btn" onClick={() => done(E.claimSurvey(s, f.id, 'rent'))}>RENT IT</button>}
      {LAND.allowBuy && <button className="btn go" disabled={!!short} onClick={() => done(E.claimSurvey(s, f.id, 'buy'))}>BUY IT</button>}</>}>
      <Ln label="Grade" tone="good">{pct(f.grade, 0)}</Ln>{f.deposit !== null && <Ln label="Deposit, against an average one">{pct(f.deposit, 0)}</Ln>}
      <Ln label="Land it takes">{area(f.units)} units of {E.DISTRICT_NAMES[homeDistrict(f.product)]}</Ln>
      <Ln label="To buy it">{usd(f.claimCost)}</Ln><Ln label="Or to rent it">{usd(f.claimRent)} a week</Ln>
      {short && <p className="amber" style={{ margin: '8px 0 0' }}>{short}.</p>}
      <p className="sub" style={{ margin: '8px 0 0', fontSize: 12.5 }}>Claimed land waits empty until you build on it. The building then gets exactly this grade{f.deposit === null ? '' : ' and deposit'}. {EMPTY_RULE()}</p>
    </Panel>
  );
}
function SurveyWindow({ s, act, start, onClose }: { s: GameState; act: Act; start: number; onClose: () => void }) {
  const options = E.landView(s, start).survey.options, crops = options.filter((o) => E.isCrop(o.product)), rest = options.filter((o) => !E.isCrop(o.product));
  const [city, setCity] = useState(start), [id, setId] = useState<ProductId>((crops[0] ?? options[0]).product), q = E.surveyPreview(s, city, id), crop = E.isCrop(id), average = E.averageReserve(id, 1), cities = s.cities ?? [], here = cities[city]?.name ?? '';
  return (
    <Window title="Order a survey" cue={`company cash ${usd(s.ledger.cash)}`} onClose={onClose} strip={<Strip cells={[
      ['Costs', money(q.cost), 'paid now'], ['Takes', `${q.weeks} wk`, 'to finish'], ['Grade', `to ${pct(q.grade[1], 0)}`, `from ${pct(q.grade[0], 0)}`], ['Land', one(q.land.units), 'units needed'],
    ]} />} confirm={{ label: `SURVEY ${here.toUpperCase()} · ${usd(q.cost)}`, refusal: q.refusal, run: () => doing(act, onClose)(E.surveyLand(s, city, id)) }}>
      <div className="set"><label htmlFor="survey-for" style={{ flex: 1, fontWeight: 500 }}>Look for</label>
        <select id="survey-for" className="inp" style={{ width: 220 }} value={id} onChange={(e) => setId(e.target.value as ProductId)}>
          <optgroup label="Farmland">{crops.map((o) => <option key={o.product} value={o.product}>{o.name}</option>)}</optgroup>
          <optgroup label="Deposits, forests, fishing grounds">{rest.map((o) => <option key={o.product} value={o.product}>{o.name}</option>)}</optgroup>
        </select></div>
      <div style={{ margin: '4px -12px 0' }}><Table cols={[['City', 32], [crop ? 'Harvest' : 'Not dug', 20], [crop ? 'Climate' : 'Finds', 28], ['Best', 20]]}>
        {cities.map((c) => { const x = E.surveyQuote(s, c.id, id); return <Row key={c.id} sel={c.id === city} tap={() => setCity(c.id)} head={c.name} cells={[{ text: pct(crop ? x.climate : x.left, 0), tone: crop && x.climate < 1 ? 'bad' : '' }, crop ? { text: c.climate ? E.CLIMATE_NAMES[c.climate] : '–' } : pct(x.outlook, 0), pct(x.grade[1], 0)]} />; })}
      </Table></div>
      <p className="muted" style={{ margin: '6px 0', fontSize: 11.5 }}>{crop ? 'Harvest: share of a full harvest in this climate.' : 'Not dug: share of the mineral still in the ground. Finds: their size against those when the realm opened. Both fall as mines work.'}</p>
      <Ln label="Grade it can find">{pct(q.grade[0], 0)} to {pct(q.grade[1], 0)}</Ln>
      {q.reserve && <Ln label="Deposit, against an average one">{pct(q.reserve[0] / average, 0)} to {pct(q.reserve[1] / average, 0)}</Ln>}
      <Ln label={`Land a find takes, ${one(q.land.units)} units`}>{usd(q.land.cost)} to buy</Ln><Ln kind="s" label="or to rent it">{usd(q.land.weekly)} a week</Ln>
      <Ln label="Time to claim what it finds">{LAND.offerWeeks} weeks</Ln><Ln label="Company cash afterwards">{usd(q.companyCashAfter)}</Ln>
      <p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>The cost is not paid back, whatever is found. A building put up without a survey takes its chances.</p>
    </Window>
  );
}
