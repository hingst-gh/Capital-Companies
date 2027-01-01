/** OPS, LAND: every piece of land held, surveys and the review of what they found, the public list, and what land costs in each city. */
import { Fragment, useState } from 'react';
import { K } from '../data/constants.ts';
import { LAND, homeDistrict } from '../data/land.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { GameState, Plot, Tenure } from '../engine/index.ts';
import { GiveUpLand } from './Land.tsx';
import { BuildTimer } from './Quickstart.tsx';
import { Choice, Ln, Panel, Row, Screen, Sec, Setting, Stepper, Strip, Table, Window, many, money, one, pct, short, usd, usePay, useSpend } from './kit.tsx';
import type { Act, Cell } from './kit.tsx';

const doing = (act: Act, done: () => void) => (r: string | null): void => { act(r); if (r === null) done(); };
const area = (n: number): string => (n < 1 ? n.toFixed(2) : one(n));

export function LandOps({ s, act, build, openSite }: { s: GameState; act: Act; build: (p: Plot) => void; openSite: (id: number) => void }) {
  const [city, setCity] = useState(0), [sel, setSel] = useState<string | null>(null), [open, setOpen] = useState<'order' | 'review' | null>(null), v = E.landView(s, city), cities = s.cities ?? [];
  const pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null), idOf = (r: E.LandRow) => r.use.kind + r.use.id;
  const held = v.holdings.find((r) => idOf(r) === sel), listed = v.listed.find((r) => 'listed' + r.id === sel), offer = v.offers.find((r) => 'offer' + r.id === sel), search = v.searching.find((r) => 'search' + r.id === sel);
  const quick = new Set(E.finishNowPreview(s).items.flatMap((x) => (x.target.kind === 'survey' ? [x.target.id] : []))); // surveys that can be finished at once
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
      ]} />} dock={held ? <HeldPanel s={s} r={held} how={tenure(held)} act={act} build={build} openSite={openSite} onClose={close} /> : listed ? <ListedPanel s={s} f={listed} act={act} onClose={close} /> : offer ? <OfferPanel s={s} o={offer} act={act} onClose={close} /> : search && (
        <Panel title={`${search.name}, ${search.cityName}`} cue="under way" onClose={close}><Ln label="The answer comes in">{many(search.weeksLeft, 'week')}</Ln><Ln label="Paid for the search">{usd(search.paid)}</Ln><Ln label="After that">you review it, in your own time</Ln></Panel>
      )}>
        <Sec title="Land held" />
        <Table cols={[['City and district', 43], ['Units', 14], ['Worth', 22], ['A week', 21]]}>
          {v.holdings.map((r) => <Row key={idOf(r)} sel={sel === idOf(r)} tap={() => pick(idOf(r))} head={head(r)} cells={[area(r.units), r.bought > 0 ? { text: money(r.worth), sub: r.ask === undefined ? undefined : `asks ${short(r.ask)}`, subTone: 'amber' } : '–', { text: money(r.weekly), sub: r.rent > 0 ? (r.tax > 0 ? 'rent and tax' : 'rent') : 'tax' }]} />)}
        </Table>
        {!v.holdings.length && <div className="pad sub">No land yet. A building brings its own, or a survey finds some.</div>}
        <Sec title="Surveys" right={v.found.length ? `${many(v.found.length, 'find')} to review` : v.searching.length ? 'under way' : 'none open'} />
        <Table cols={[['Search', 43], ['Grade', 16], ['Deposit', 21], ['Weeks', 20]]}>
          {v.found.map((f) => <Row key={f.id} tap={() => setOpen('review')} head={{ text: `${f.name}, ${f.cityName}`, sub: 'found · only you see it', subTone: 'good' }} cells={[...ground(f), '–']} />)}
          {v.searching.map((f) => <Fragment key={f.id}><Row sel={sel === 'search' + f.id} tap={() => pick('search' + f.id)} head={{ text: `${f.name}, ${f.cityName}`, sub: `under way · paid ${money(f.paid)}` }} cells={['–', '–', { text: String(f.weeksLeft), sub: 'left' }]} />
            {quick.has(f.id) && <tr className="under"><td colSpan={4} style={{ paddingTop: 8 }}><BuildTimer s={s} act={act} target={{ kind: 'survey', id: f.id }} left={f.weeksLeft} word="Back" total={LAND.surveyWeeks} /></td></tr>}</Fragment>)}
          {!v.found.length && !v.searching.length && <Row head={{ text: 'None', sub: 'order one below' }} cells={['–', '–', '–']} />}
        </Table>
        <div style={{ padding: '6px 12px 0', flex: 'none', display: 'grid', gap: 6 }}>
          {v.found.length > 0 ? <button className="btn go" style={{ width: '100%', fontSize: 11 }} onClick={() => setOpen('review')}>REVIEW {many(v.found.length, 'find').toUpperCase()}</button>
            : <button className="btn" style={{ width: '100%', fontSize: 11 }} disabled={!!v.survey.blocked} onClick={() => setOpen('order')}>ORDER A SURVEY · {v.survey.weeks} WEEKS · FROM {money(v.survey.from).toUpperCase()}</button>}
          {v.survey.blocked && !v.found.length && <p className="amber" style={{ margin: 0, fontSize: 12.5 }}>{v.survey.blocked}.</p>}
        </div>
        <Sec title="Public list" right="open to every company" />
        <Table cols={[['Land', 43], ['Grade', 16], ['Deposit', 21], ['Price', 20]]}>
          {v.listed.map((f) => <Row key={'l' + f.id} sel={sel === 'listed' + f.id} tap={() => pick('listed' + f.id)} head={{ text: `${f.name}, ${f.cityName}`, sub: `listed for ${f.weeksLeft} more wk` }} cells={[...ground(f), money(f.claimCost)]} />)}
          {v.offers.map((o) => { const id = 'offer' + o.id; return <Row key={id} sel={sel === id} tap={() => pick(id)} head={{ text: `${o.find || o.districtName}, ${o.cityName}`, sub: o.grade === null ? 'by a company, not surveyed' : 'sold by a company' }} cells={[...ground(o), money(o.ask)]} />; })}
          {!v.listed.length && !v.offers.length && <Row head={{ text: 'Empty', sub: 'finds companies pass on' }} cells={['–', '–', '–']} />}
        </Table>
        <Sec title="District prices" right={`per unit · ${v.climateName.toLowerCase()}`} />
        <div style={{ padding: '2px 12px', flex: 'none' }}>{cities.length <= 4 ? <Choice label="City" value={city} set={setCity} options={cities.map((c) => [c.id, c.name.toUpperCase()])} />
          : <select className="inp" aria-label="City" value={city} onChange={(e) => setCity(Number(e.target.value))}>{cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}</div>
        <Table low cols={[['District', 28], ['Buy', 18], ['Rent / yr', 20], ['Full', 14], ['Shoppers', 20]]}>
          {v.districts.map((d) => <Row key={d.id} head={d.name} cells={[money(d.price), money(d.rentYear), { text: <span className={'full' + (d.full > 0.8 ? ' hot' : '')}>{pct(d.full, 0)}<u aria-hidden="true"><u style={{ width: `${Math.min(1, d.full) * 100}%` }} /></u></span> }, pct(d.shoppers, 0)]} />)}
        </Table>
        <div style={{ flex: 'none', height: 8 }} />
      </Screen>
      {open === 'order' && <SurveyWindow s={s} act={act} start={city} onClose={() => setOpen(null)} />}
      {open === 'review' && <ReviewWindow s={s} act={act} finds={v.found} onClose={() => setOpen(null)} />}
    </>
  );
}
/** Grade and deposit of a piece of ground, as two cells. */
const ground = (f: { grade: number | null; deposit: number | null }): Cell[] => [f.grade === null ? { text: '–' } : { text: pct(f.grade, 0), tone: 'good' }, f.deposit === null ? { text: '–', sub: f.grade === null ? undefined : 'farmland' } : { text: pct(f.deposit, 0), tone: f.deposit >= 1 ? 'good' : '', sub: 'of average' }];
/** What land costs that is bought and left empty. */
const Empty = ({ tax, weeks = LAND.idleWeeks }: { tax: number; weeks?: number }) => (LAND.useIt ? <><Ln label="Tax a week until you build on it">{usd(tax)}</Ln><Ln label="Left empty, it goes back to the city in" tone="amber">{many(weeks, 'week')}</Ln></> : null);
function HeldPanel({ s, r, how, act, build, openSite, onClose }: { s: GameState; r: E.LandRow; how: string; act: Act; build: (p: Plot) => void; openSite: (id: number) => void; onClose: () => void }) {
  const plot = r.use.kind === 'empty' ? s.plots?.find((p) => p.id === r.use.id) : undefined, land = plot ?? (r.use.kind === 'building' ? s.facilities.find((f) => f.id === r.use.id)?.land : undefined);
  const [asking, setAsking] = useState(false), [leaving, setLeaving] = useState(false), done = doing(act, onClose);
  if (asking && plot) return <AskWindow s={s} plot={plot} r={r} act={act} onClose={() => setAsking(false)} />;
  if (leaving && plot) return <GiveUpLand s={s} plot={plot} act={act} onClose={() => setLeaving(false)} done={onClose} />;
  return (
    <Panel title={`${r.cityName}, ${r.districtName}`} cue={`${area(r.units)} units ${how}`} onClose={onClose} foot={
      plot ? <><button className="btn" onClick={() => setLeaving(true)}>{r.bought > 0 ? 'SELL TO CITY' : 'END LEASE'}</button>
        {r.bought > 0 && r.rented === 0 && (r.ask === undefined ? <button className="btn" onClick={() => setAsking(true)}>SET A PRICE</button> : <button className="btn" onClick={() => done(E.askForPlot(s, plot.id, null))}>TAKE OFF LIST</button>)}
        <button className="btn go" onClick={() => build(plot)}>BUILD ON IT</button></>
        : r.use.kind === 'building' && <button className="btn" onClick={() => openSite(r.use.id)}>OPEN THE BUILDING</button>}>
      <Ln label="Used for">{r.use.kind === 'empty' ? 'nothing yet' : r.use.name}</Ln>
      {r.find && <Ln label="Found here" tone="good">{r.find.name}, grade {pct(r.find.grade, 0)}{plot?.find?.reserve === undefined ? '' : ` · deposit ${pct(plot.find.reserve / E.averageReserve(plot.find.recipe, 1), 0)}`}</Ln>}
      {r.bought > 0 && <Ln label={land ? 'Paid · worth today' : 'Worth today'}>{land ? `${usd(land.cost)} · ` : ''}{usd(r.worth)}</Ln>}
      {plot && r.bought > 0 && <Ln label="The city pays now">{usd(E.saleProceeds(r.worth))}</Ln>}{r.ask !== undefined && <Ln label="Asked of other companies" tone="amber">{usd(r.ask)}</Ln>}
      {r.rent > 0 && <Ln label="Rent a week">{usd(r.rent)}</Ln>}{r.tax > 0 && <Ln label="Tax a week">{usd(r.tax)}</Ln>}
      {r.weeksLeft !== null && <Ln label="Goes back to the city in" tone={r.weeksLeft <= K.ticksPerQuarter ? 'bad' : 'amber'}>{many(r.weeksLeft, 'week')}</Ln>}
      {r.weeksLeft !== null && r.bought > 0 && r.refund !== null && <Ln kind="s" label="the city then pays, at today's worth">{usd(r.refund)}</Ln>}
      {r.fee > 0 && <Ln label="Survey fee, lost if it goes to the city">{usd(r.fee)}</Ln>}
      {r.use.kind === 'terminal' && <p className="sub" style={{ margin: '8px 0 0' }}>It is run under MKTS, FREIGHT.</p>}
    </Panel>
  );
}
/** What empty land is offered to other companies for. */
function AskWindow({ s, plot, r, act, onClose }: { s: GameState; plot: Plot; r: E.LandRow; act: Act; onClose: () => void }) {
  const [dollars, setDollars] = useState(Math.round((plot.cost + (plot.find?.fee ?? 0)) / 100)), q = E.askPreview(s, plot.id, dollars * 100);
  return (
    <Window title="Sell to another company" cue={`${area(plot.owned)} units`} onClose={onClose} confirm={{ label: `ASK ${usd(dollars * 100)}`, refusal: q.refusal, run: () => doing(act, onClose)(E.askForPlot(s, plot.id, dollars * 100)) }}>
      <Stepper label="Price" value={dollars} set={setDollars} step={1000} width={110} show={(x) => usd(x * 100)} />
      <Ln label="Paid for the land">{usd(q.paid)}</Ln>{q.fee > 0 && <Ln label="Paid for the survey">{usd(q.fee)}</Ln>}
      <Ln label="Gain before tax, if it sells" kind="b" tone={q.gain < 0 ? 'bad' : 'good'}>{usd(q.gain, true)}</Ln>
      <Ln label="The city pays now">{usd(E.saleProceeds(r.worth))}</Ln>
      {r.weeksLeft !== null && <Ln label="Goes back to the city in, sold on or not" tone="amber">{many(r.weeksLeft, 'week')}</Ln>}
      <p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>Any company can buy it at this price until you take it off the list or build on it.</p>
    </Window>
  );
}
/** The round that came back: take any of the finds, and the rest go on the public list. */
function ReviewWindow({ s, act, finds, onClose }: { s: GameState; act: Act; finds: E.FindRow[]; onClose: () => void }) {
  const [picked, setPicked] = useState<Record<number, Tenure>>({}), takes = finds.flatMap((f) => (picked[f.id] ? [{ id: f.id, tenure: picked[f.id] }] : [])), bare = E.reviewPreview(s, takes), pay = usePay(s, E.reviewCost(s, takes), { funds: bare }), q = pay.need > 0 ? E.reviewPreview(s, takes, { credit: pay.need }) : bare, f = finds[0];
  if (!f) return null;
  // A round is one search of one city, but a save from before rounds can hold several.
  const mixed = finds.some((x) => x.product !== f.product || x.city !== f.city);
  const options: [Tenure | 'pass', string][] = [['pass', 'PASS'], ...(LAND.allowBuy ? [['buy', 'BUY'] as [Tenure, string]] : []), ...(LAND.allowRent ? [['rent', 'RENT'] as [Tenure, string]] : [])];
  return (
    <Window title={mixed ? 'Survey finds' : `${f.name}, ${f.cityName}`} cue={many(finds.length, 'find')} onClose={onClose} strip={<Strip cells={[
      ['Buy one', mixed ? '–' : money(f.claimCost), mixed ? 'see below' : 'land price'], ['Rent one', mixed ? '–' : money(f.claimRent), mixed ? 'see below' : 'a week'], ['You take', String(takes.length), `of ${finds.length}`], ['Paid now', money(q.cost), 'for land'],
    ]} />} confirm={{ label: takes.length ? `TAKE ${takes.length}, PASS ON ${q.passed}` : 'PASS ON ALL', refusal: q.refusal, pay, run: () => doing(act, onClose)(E.reviewSurvey(s, takes, { credit: pay.credit })) }}>
      {finds.map((x) => (
        <Setting key={x.id} label={<>{mixed && `${x.name}, ${x.cityName} · `}Grade <span className="good">{pct(x.grade, 0)}</span></>} note={`${x.deposit === null ? 'farmland' : `deposit ${pct(x.deposit, 0)} of average`}${mixed ? ` · ${money(x.claimCost)} or ${money(x.claimRent)} a week` : ''}`}>
          <Choice label={`Find of grade ${pct(x.grade, 0)}`} value={picked[x.id] ?? 'pass'} options={options} set={(v) => { const next = { ...picked }; if (v === 'pass') delete next[x.id]; else next[x.id] = v; setPicked(next); }} />
        </Setting>
      ))}
      {!mixed && <Ln label={`Land each takes, in ${E.DISTRICT_NAMES[homeDistrict(f.product)]}`}>{area(f.units)} units</Ln>}
      {q.weekly > 0 && <Ln label="Rent a week">{usd(q.weekly)}</Ln>}
      {q.tax > 0 && <Ln label="Tax a week until you build on it">{usd(q.tax)}</Ln>}
      {takes.length > 0 && LAND.useIt && <Ln label="Left empty, land goes back to the city in" tone="amber">{many(LAND.idleWeeks, 'week')}</Ln>}
      {!q.refusal && <><Ln label="Survey fee kept with the land">{usd(q.kept)}</Ln><Ln label="Survey fee written off">{usd(q.lost)}</Ln></>}
      <Ln label="Company cash afterwards">{usd(q.companyCashAfter)}</Ln>
      <p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>What you pass on goes on the public list for {LAND.listWeeks} weeks, where any company can take it. A building on land you take gets exactly this grade{f.deposit === null ? '' : ' and deposit'}.</p>
    </Window>
  );
}
/** Why something cannot be bought, other than for money: how to pay is asked when the button is pressed. */
function refusedFor(s: GameState, cost: number, why: (credit: number) => string | null): string | null {
  const f = E.payCheck(s, cost);
  return f.cashShort > f.creditAvailable ? null : why(f.cashShort);
}
function ListedPanel({ s, f, act, onClose }: { s: GameState; f: E.FindRow; act: Act; onClose: () => void }) {
  const spend = useSpend(s, act), short = refusedFor(s, f.claimCost, (credit) => E.listedRefusal(s, f.id, 'buy', { credit })), done = doing(act, onClose);
  const buy = () => spend({ title: `Buy land for ${f.name}`, label: 'BUY', cost: () => E.landView(s, f.city).listed.find((x) => x.id === f.id)?.claimCost ?? f.claimCost, run: (credit) => E.takeListed(s, f.id, 'buy', { credit }), done: onClose });
  return (
    <Panel title={`${f.name}, ${f.cityName}`} cue={`${f.weeksLeft} wk on the list`} onClose={onClose} foot={<>
      {LAND.allowRent && <button className="btn" onClick={() => done(E.takeListed(s, f.id, 'rent'))}>RENT IT</button>}
      {LAND.allowBuy && <button className="btn go" disabled={!!short} onClick={buy}>BUY IT</button>}</>}>
      <Ln label="Grade" tone="good">{pct(f.grade, 0)}</Ln>{f.deposit !== null && <Ln label="Deposit, against an average one">{pct(f.deposit, 0)}</Ln>}
      <Ln label="Land it takes">{area(f.units)} units of {E.DISTRICT_NAMES[homeDistrict(f.product)]}</Ln>
      <Ln label="To buy it">{usd(f.claimCost)}</Ln><Ln label="Or to rent it">{usd(f.claimRent)} a week</Ln><Empty tax={f.idleTax} />
      {LAND.allowBuy && short && <p className="amber" style={{ margin: '8px 0 0' }}>{short}.</p>}
    </Panel>
  );
}
function OfferPanel({ s, o, act, onClose }: { s: GameState; o: E.OfferRow; act: Act; onClose: () => void }) {
  const spend = useSpend(s, act), short = refusedFor(s, o.ask, (credit) => E.offerRefusal(s, o.id, { credit }));
  return (
    <Panel title={`${o.find || o.districtName}, ${o.cityName}`} cue="sold by a company" onClose={onClose} foot={<button className="btn go" disabled={!!short} onClick={() => spend({ title: `Buy land in ${o.cityName}`, label: 'BUY', cost: () => o.ask, run: (credit) => E.buyOffer(s, o.id, { credit }), done: onClose })}>BUY IT · {usd(o.ask)}</button>}>
      {o.grade !== null && <Ln label="Grade" tone="good">{pct(o.grade, 0)}</Ln>}{o.deposit !== null && <Ln label="Deposit, against an average one">{pct(o.deposit, 0)}</Ln>}
      <Ln label="Land">{area(o.units)} units of {o.districtName}</Ln><Ln label="Worth as plain land">{usd(o.worth)}</Ln>
      <Empty tax={o.idleTax} weeks={o.weeksLeft ?? undefined} />
      {short && <p className="amber" style={{ margin: '8px 0 0' }}>{short}.</p>}
    </Panel>
  );
}
function SurveyWindow({ s, act, start, onClose }: { s: GameState; act: Act; start: number; onClose: () => void }) {
  const options = E.landView(s, start).survey.options, crops = options.filter((o) => E.isCrop(o.product)), rest = options.filter((o) => !E.isCrop(o.product));
  const [city, setCity] = useState(start), [id, setId] = useState<ProductId>((crops[0] ?? options[0]).product), [plots, setPlots] = useState(1), limit = E.surveyLimitOf(s), bare = E.surveyPreview(s, city, id, plots), pay = usePay(s, bare.cost, { funds: bare }), q = pay.need > 0 ? E.surveyPreview(s, city, id, plots, { credit: pay.need }) : bare, crop = E.isCrop(id), average = E.averageReserve(id, 1), cities = s.cities ?? [], here = cities[city]?.name ?? '';
  return (
    <Window title="Order a survey" cue={`company cash ${usd(s.ledger.cash)}`} onClose={onClose} strip={<Strip cells={[
      ['Costs', money(q.cost), many(plots, 'plot')], ['Takes', `${q.weeks} wk`, 'to finish'], ['Grade', `to ${pct(q.grade[1], 0)}`, `from ${pct(q.grade[0], 0)}`], ['Land', one(q.land.units), 'units a find'],
    ]} />} confirm={{ label: `SURVEY ${here.toUpperCase()} · ${usd(q.cost)}`, refusal: q.refusal, pay, run: () => doing(act, onClose)(E.surveyLand(s, city, id, plots, { credit: pay.credit })) }}>
      <Stepper label="Plots in this round" note={q.next === undefined ? `${limit} at most` : `one more costs ${usd(q.next)}`} value={plots} set={setPlots} step={1} min={1} max={limit} typed={false} width={44} />
      <div className="set"><label htmlFor="survey-for" style={{ flex: 1, fontWeight: 500 }}>Look for</label>
        <select id="survey-for" className="inp" style={{ width: 220 }} value={id} onChange={(e) => setId(e.target.value as ProductId)}>
          <optgroup label="Farmland">{crops.map((o) => <option key={o.product} value={o.product}>{o.name}</option>)}</optgroup>
          <optgroup label="Deposits, forests, fishing grounds">{rest.map((o) => <option key={o.product} value={o.product}>{o.name}</option>)}</optgroup>
        </select></div>
      <div style={{ margin: '4px -12px 0' }}><Table cols={[['City', 29], [crop ? 'Harvest' : 'Units', 18], [crop ? 'Climate' : 'To buy', 32], [crop ? 'To buy' : 'Rent / wk', 21]]}>
        {cities.map((c) => { const x = E.surveyQuote(s, c.id, id); return <Row key={c.id} sel={c.id === city} tap={() => setCity(c.id)} head={c.name} cells={crop ? [{ text: pct(x.climate, 0), tone: x.climate < 1 ? 'bad' : '' }, c.climate ? E.CLIMATE_NAMES[c.climate] : '–', money(x.land.cost)] : [one(x.land.units), money(x.land.cost), money(x.land.weekly)]} />; })}
      </Table></div>
      <p className="muted" style={{ margin: '6px 0', fontSize: 11.5 }}>{crop ? 'Harvest: share of a full harvest in this climate.' : 'The ground is alike in every city. Finds get poorer while the realm digs and searches more than it needs.'}</p>
      <Ln label="Grade it can find">{pct(q.grade[0], 0)} to {pct(q.grade[1], 0)}, {pct(q.average, 0)} on average</Ln>
      {q.reserve && <Ln label="Deposit, against an average one">{pct(q.reserve[0] / average, 0)} to {pct(q.reserve[1] / average, 0)}</Ln>}{q.bigOdds > 0 && <Ln kind="s" label={`a very big one, ${LAND.bigFind[0]} to ${LAND.bigFind[1]} times average`}>{pct(q.bigOdds)} of searches</Ln>}
      <Ln label={`Land a find takes, ${one(q.land.units)} units`}>{usd(q.land.cost)} to buy</Ln><Ln kind="s" label="or to rent it">{usd(q.land.weekly)} a week</Ln>
      <Ln label="Company cash afterwards">{usd(q.companyCashAfter)}</Ln>
      <p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>The cost is not paid back, whatever is found. No other survey can be ordered until you have reviewed this one. A building put up without a survey takes its chances.</p>
    </Window>
  );
}
