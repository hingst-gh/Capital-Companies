/** MKTS: prices, cities, the other companies, freight and the ranks (`Ranks.tsx`), with the lanes, ports and airfields a carrier can build. Laid out as in the sandbox (`src/app/App.tsx`, Markets; `Rivals.tsx`; `Freight.tsx`). */
import { Fragment, useState } from 'react';
import { buildingName, climateName, industryOf, isStore, laborTier, productIds, productName as product, productOf, rules, storable, unitOf, usedIn, userName } from '../catalog.ts';
import type { Client } from '../client.ts';
import { useDesktop, useRoom, useRoomy } from '../desktop.ts';
import { clean, money, one, pct, price, short } from '../format.ts';
import { Kv, Row, Screen, SubNav, Table, Title, goods, lastClose, many, monthYear, sum, unitPrice, usd } from '../figures.tsx';
import type { Cell } from '../figures.tsx';
import type { City, PlayerView } from '../types.ts';
import { Kpi, Panel, Sec } from '../ui.tsx';
import type { Prefs } from '../ui.tsx';
import { Grade, NONE, ROUGH, ROUGH_BEFORE, WithCompany, isRough, movedPart, notYet, partOf, shortIndustry, wasRough } from './Company.tsx';
import type { OpenCompany } from './Company.tsx';
import { BuildTimer, FinishWindow } from './Quickstart.tsx';
import type { Goal } from './Quickstart.tsx';
import { StoreList } from '../../stores/parts.tsx';
import { INDUSTRIES } from './look.ts';
import { Ranks } from './Ranks.tsx';
import { CloseLaneWindow, CloseTerminalWindow, LaneWindow, TerminalWindow, ownLane } from './freightWindows.tsx';

const TABS = ['PRICES', 'CITIES', 'RIVALS', 'FREIGHT', 'RANKS'] as const;
type Tab = (typeof TABS)[number];
/** An amount set smaller when it is too long for its column, as with exact numbers on a narrow phone. */
const fit = (text: string, most: number) => (text.length > most ? <span style={{ fontSize: 10.5 }}>{text}</span> : text);
const whole = (x: number): string => Math.round(x).toLocaleString('en-US');
/** A part from 0 to 1, or nothing to measure it by. */
const part = (a: number | null, b: number | null): number | null => (a === null || !b ? null : a / b);

export function Mkts({ v, prefs, setPrefs, client, start = 'PRICES', product: shown = null }: { v: PlayerView; prefs: Prefs; setPrefs: (p: Partial<Prefs>) => void; client: Client; start?: Tab; /** The product whose panel is open from the start. */ product?: string | null }) {
  const [tab, setTab] = useState<Tab>(start);
  return (
    <WithCompany v={v} prefs={prefs} setPrefs={setPrefs} client={client}>{(open) => <>
      {tab === 'PRICES' ? <Prices v={v} open={open} first={shown} /> : tab === 'CITIES' ? <Cities v={v} /> : tab === 'RIVALS' ? <Rivals v={v} open={open} /> : tab === 'FREIGHT' ? <Freight v={v} open={open} /> : <Ranks v={v} client={client} open={open} />}
      <SubNav label="Markets" tabs={TABS} value={tab} set={setTab} />
    </>}</WithCompany>
  );
}

// --- prices ---------------------------------------------------------------------------------
type Product = PlayerView['market']['products'][string];
const known = (p: Product): number[] => p.history.filter((x) => x !== null);
function Spark({ data }: { data: number[] }) {
  if (data.length < 2) return <svg width="48" height="16" aria-hidden="true" />;
  const lo = Math.min(...data), span = Math.max(...data) - lo || 1, points = data.map((y, i) => `${(i / (data.length - 1)) * 48},${15 - ((y - lo) / span) * 14}`).join(' ');
  return <svg width="48" height="16" aria-hidden="true"><polyline points={points} fill="none" stroke={data[data.length - 1] >= data[0] ? 'var(--good)' : 'var(--bad)'} strokeWidth="1.5" /></svg>;
}
/** What we ask for a product or bid for it, and our part of what was sold in the last closed month. */
function ourPart(v: PlayerView, id: string): (Cell | string)[] {
  const g = v.me.products[id], makes = v.me.facilities.some((f) => f.recipe === id), buys = v.me.buying.some((b) => b.inputs.some((i) => i.product === id)), share = v.me.about.unitShare?.[id]?.share;
  return [!g || (!makes && !buys) ? { text: '–', tone: 'muted' } : `${makes ? 'ask' : 'bid'} ${unitPrice(makes ? g.price : g.bid)}`, share !== undefined ? `${partOf(share, isRough(v, id, true))} sold` : { text: '–', tone: 'muted' }];
}
/** Why some parts in the list are not exact. */
const ROUGH_SHARES = '~ means about. Too few private companies sell those products to show exact shares.';
/** The lowest and the highest price of a city. Nothing where there is one price everywhere. */
const rangeText = (r: Product['cityRange']): string | null => (r ? `${unitPrice(r.low)}–${unitPrice(r.high)}` : null);
/** What we bought of a product in the last closed month, as a part of all that changed hands of it, and how that moved. */
const boughtOf = (v: PlayerView, id: string) => v.me.products[id]?.boughtShare ?? null;
/** One buyer took all of it. What `partText` would round up to 100.0% counts as all. */
const isAll = (share: number): boolean => share >= 0.9995, boughtText = (x: { share: number; rough: boolean }): string => (!x.rough && isAll(x.share) ? 'only buyer' : partOf(x.share, x.rough));
export function Prices({ v, open, first = null }: { v: PlayerView; open: OpenCompany; first?: string | null }) {
  const [industry, setIndustry] = useState(''), [sel, setSel] = useState(first), rows = Object.entries(v.market.products).filter(([id]) => !industry || industryOf(id) === industry), weeks = Math.max(1, ...rows.map(([, p]) => p.history.length)), wide = useDesktop(), roomy = useRoomy(), bought = useRoom() > 900 && Object.keys(v.me.products).some((id) => boughtOf(v, id));
  return (
    <Screen chosen={sel} dock={sel && v.market.products[sel] && <ProductPanel v={v} id={sel} open={open} onClose={() => setSel(null)} />}>
      <Sec title="The OpsX · commodities" right={`${v.market.phase.toLowerCase()} · last ${many(weeks, 'week')}`} />
      <div className="pad" style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 0 }}>
        {[['', 'ALL'], ...INDUSTRIES].map(([key, label]) => <button key={key} className={'btn' + (industry === key ? ' on' : '')} style={{ padding: '0 8px', minWidth: 44, fontSize: 11 }} aria-pressed={industry === key} onClick={() => setIndustry(key)}>{label}</button>)}
      </div>
      {roomy && rows.some(([id]) => (v.me.about.unitShare?.[id] && isRough(v, id, true)) || boughtOf(v, id)?.rough) && <p className="sub pad" style={{ margin: 0 }}>{ROUGH_SHARES}</p>}
      <Table cols={bought ? [['Item', 23], [`${weeks}w`, 6.5], ['Price', 7.5], ['Week', 6.5], [`${weeks} wk`, 7], ['Vol/w', 7], ['Our price', 10.5], ['Our share', 10], ['We bought', 8.5], ['City low–high', 13.5]] : roomy ? [['Item', 26], [`${weeks}w`, 7.5], ['Price', 8], ['Week', 7], [`${weeks} wk`, 7.5], ['Vol/w', 7.5], ['Our price', 11.5], ['Our share', 10.3], ['City low–high', 14.7]] : wide ? [['Item', 38], [`${weeks}w`, 12], ['Price', 15], ['Week', 11], [`${weeks} wk`, 12], ['Vol/w', 12]] : [['Item', 43], [`${weeks}w`, 17], ['Price', 22], ['Change', 18]]}>
        {rows.map(([id, p]) => {
          const past = known(p), since = (old: number | undefined): number | null => (past.length > 1 && p.price !== null && old! > 0 ? p.price / old! - 1 : null);
          const moved = (by: number | null) => (by === null ? NONE : { text: pct(by, 1, true), tone: Math.abs(by) < 0.0005 ? 'muted' : by > 0 ? 'good' : 'bad' });
          return <Row key={id} sel={sel === id} tap={() => setSel(id)} head={{ text: <>{product(id)} <span className="tag muted">{id}</span></> }} cells={[{ text: <span style={{ display: 'flex', justifyContent: 'flex-end' }}><Spark data={past} /></span> }, unitPrice(p.price), ...(wide ? [moved(since(past.at(-2)))] : []), moved(since(past[0])), ...(wide ? [goods(p.volume)] : []), ...(roomy ? [...ourPart(v, id), ...(bought ? [boughtOf(v, id) ? boughtText(boughtOf(v, id)!) : { text: '–', tone: 'muted' }] : []), rangeText(p.cityRange) ?? { text: '–', tone: 'muted' }] : [])]} />;
        })}
      </Table>
    </Screen>
  );
}
function ProductPanel({ v, id, open, onClose }: { v: PlayerView; id: string; open: OpenCompany; onClose: () => void }) {
  const wide = useDesktop(), p = v.market.products[id], range = wide ? rangeText(p.cityRange) : null, ours = wide ? boughtOf(v, id) : null, moved = ours ? movedPart(ours, ours.rough, ours.roughBefore) : NONE, toHomes = p.shelfPrice !== null, rivals = v.companies.some((c) => c.kind === 'computer'), entry = productOf(id);
  const local = !!p.cityPrices || isStore(id) || (!!entry?.consumer && !storable(id));
  const demand = (c: City): number | null => (c.economy?.demand as Record<string, number | null> | undefined)?.[id] ?? null;
  return (
    <Panel tall title={product(id)} onClose={onClose}>
      <Kv label={`Market price per ${unitOf(id)}`}>{unitPrice(p.price)}</Kv>
      {range && <Kv label="City low–high">{range}</Kv>}
      <Kv label={toHomes ? 'Households buy, a week' : 'Weekly market volume'}>{goods(p.volume)}</Kv>
      {ours && <Kv label={`We bought, of all sold in ${monthYear(lastClose(v))}`}>{boughtText(ours)}{moved !== NONE && !(isAll(ours.share) && isAll(ours.was ?? 0)) && <> · {moved.text}</>}</Kv>}
      {ours?.rough && !toHomes && <p className="sub">{ROUGH}</p>}
      {local && <Kv label="Sold only in the city it is made in">{v.cities.map((c) => `${c.name} ${goods(demand(c) ?? 0)}`).join(' · ')}</Kv>}
      {p.cityPrices && <Kv label="Price by city">{v.cities.map((c, n) => `${c.name} ${unitPrice(p.cityPrices![n] ?? null)}`).join(' · ')}</Kv>}
      {toHomes && <WhoSold v={v} id={id} open={open} />}
      {rivals && !p.computerMakers.made && <Kv label="Rivals">No computer-run company makes it yet</Kv>}
      <Kv label="Made in">{buildingName(id)}</Kv>
      {entry && <><Kv label="Made from">{entry.inputs.map((i) => product(i.product)).join(', ') || 'no inputs'}</Kv><Kv label="Used in">{usedIn(id).map(userName).join(', ') || 'end customers'}</Kv></>}
    </Panel>
  );
}
/** Who sold a product in the last closed month: their part of the units, how it moved, and the average price they got. A row opens the company's page; the one for all private companies together opens nothing. Our own part is the one only we see. */
function WhoSold({ v, id, open }: { v: PlayerView; id: string; open: OpenCompany }) {
  const m = v.market.products[id].lastMonth, at = m && monthYear(m.toTick), us = v.me.company.id, mine = v.me.about.unitShare?.[id], alone = !!mine && !m?.rows.some((x) => x.company?.id === us), rough = isRough(v, id, false), ownRough = isRough(v, id, true), before = wasRough(v, id, false);
  return (
    <div className="who-sold">
      <div className="lbl">Who sold it{at && ` in ${at}`}</div>
      {!m?.rows.length ? <p className="sub">{at ? `No company sold any in ${at}.` : notYet(v)}</p>
        : <><Table cols={[['Company', 32], ['Share', 18], ['vs last month', 28], ['Avg price', 22]]}>
          {alone && <Row tap={() => open(us, 'PRICES')} head="Us" cells={[partOf(mine.share, ownRough), movedPart(mine, ownRough, wasRough(v, id, true)), NONE]} />}
          {m.rows.map((x) => { const who = x.company, ours = who?.id === us && !!mine, part = ours ? mine : x, tenths = ours ? ownRough : rough; return <Row key={who?.id ?? 'private'} tap={who ? () => open(who.id, 'PRICES') : undefined} head={!who ? { text: 'Private companies', sub: alone ? 'with us among them' : undefined } : who.id === us ? 'Us' : who.name} cells={[partOf(part.share, tenths), movedPart(part, tenths, wasRough(v, id, ours)), x.avgPrice === null ? NONE : unitPrice(x.avgPrice)]} />; })}
        </Table>{(rough || before) && <p className="sub">{rough ? ROUGH : ROUGH_BEFORE}</p>}</>}
      <div className="lbl">About</div>
    </div>
  );
}

// --- cities ---------------------------------------------------------------------------------
export function Cities({ v, first = null }: { v: PlayerView; first?: number | null }) {
  const [sel, setSel] = useState(first), at = v.cities.find((c) => c.id === sel), all = v.cities.reduce((n, c) => n + sum(c.people), 0);
  return (
    <Screen chosen={sel} dock={at && <CityPanel key={at.id} v={v} c={at} onClose={() => setSel(null)} />}>
      <Sec title="Cities" right="people · jobs · pay" />
      <Table cols={[['City', 43], ['People', 18], ['To hire', 17], ['Income/wk', 22]]}>
        {v.cities.map((c) => <Row key={c.id} sel={sel === c.id} tap={() => setSel(c.id)}
          head={{ text: <><b style={{ fontWeight: 600 }}>{c.name}</b> <span className="tag muted">{c.kind}</span></>, sub: `${c.climate ? `${climateName(c.climate)} · ` : ''}our sites ${v.me.facilities.filter((f) => f.city === c.id).length}` }}
          cells={[whole(sum(c.people)), c.economy ? pct(part(sum(c.economy.unemployed), sum(c.people)), 0) : NONE, c.economy ? { text: fit(money(c.economy.income), 9) } : NONE]} />)}
      </Table>
      <p className="sub pad" style={{ margin: 0 }}>Every person works for us, for other employers, for the government, or is available to hire and draws a benefit. Company owners come on top: they take no job and live off what investors are paid. Wages, benefits and that income are what households have to spend.</p>
      <Sec title="Realm population" right={`${whole(all)} people`} />
      <p className="sub pad" style={{ margin: 0 }}>People arrive as companies grow toward their Complexity cap and leave when they shrink or freeze. Newcomers spread over every city and are households too, so they bring demand with them.</p>
    </Screen>
  );
}
const SPENT = [['Groceries', 'groceries'], ['Eating out', 'eatingOut'], ['Rent', 'rent'], ['Utilities', 'utilities'], ['Transport', 'transport'], ['Goods', 'goods'], ['Services', 'services']] as const;
const Lbl = ({ children }: { children: string }) => <div className="lbl" style={{ marginTop: 10 }}>{children}</div>;
function CityPanel({ v, c, onClose }: { v: PlayerView; c: City; onClose: () => void }) {
  const e = c.economy, prices = v.market.products, ours = sum(v.me.facilities.filter((f) => f.city === c.id).map((f) => f.employees)) + sum(v.me.freight.terminals.filter((t) => t.city === c.id).map((t) => t.staff));
  const bought = Object.entries((e?.governmentBought ?? {}) as Record<string, number | null>).sort((a, b) => (b[1] ?? 0) - (a[1] ?? 0)), spent = e ? e.income - e.spending.saved : 0;
  const markets = Object.entries((e?.demand ?? {}) as Record<string, number | null>).map(([id, n]) => ({ id, worth: ((n ?? 0) * (prices[id]?.price ?? 0)) / 1000 })).sort((a, b) => b.worth - a.worth).slice(0, 8);
  return (
    <Panel tall title={c.name} onClose={onClose}>
      {!e ? <p className="sub" style={{ margin: 0 }}>The first week has not been resolved yet, so there are no figures for its people.</p> : <>
        <div className="lbl">Jobs · weekly pay</div>
        {c.people.map((_, n) => <Kv key={n} label={`${laborTier(n)}: ${whole(c.people[n])} people, ${whole(e.unemployed[n])} available to hire${e.basketGap ? ` · ${pct(e.basketGap[n], 0)} of their shopping unmet` : ''}`}>{money(e.wage[n])}</Kv>)}
        <Kv label="Working for us">{one(ours)}</Kv>
        <Kv label="Working for all companies, us included">{whole(sum(e.companyJobs))}</Kv>
        <Kv label="Other employers · government">{whole(sum(e.otherJobs))} · {whole(sum(e.governmentJobs))}</Kv>
        <Kv label="Benefit while available to hire, a week">{money(e.benefit)}</Kv>
        <Kv label={`Government bought here this week${bought.length ? `: ${bought.slice(0, 4).map(([id]) => product(id)).join(', ')}` : ''}`}>{money(sum(bought.map(([, x]) => x)))}</Kv>
        <Kv label="Company owners · their income a week">{whole(e.owners ?? 0)} · {money(e.ownerIncome ?? 0)}</Kv>
      </>}
      <CityLand v={v} c={c} />
      <StoreList rows={c.stores.map((x) => ({ ...x, company: x.company?.name ?? null, ours: x.company?.id === v.me.company.id }))} name={product} hidden={c.stores.some((x) => !x.company)} />
      {e && <>
        <Lbl>Where households spend · share of spending</Lbl>
        {SPENT.map(([label, k]) => <Kv key={k} label={label}>{money(e.spending[k])} · {pct(part(e.spending[k], spent), 0)}</Kv>)}
        <Kv label="Saved">{money(e.spending.saved)} · {pct(part(e.spending.saved, e.income), 0)} of income</Kv>
        <Lbl>Biggest household markets · a week</Lbl>
        {markets.map(({ id, worth }) => <Kv key={id} label={product(id)}>{money(worth)}</Kv>)}
      </>}
    </Panel>
  );
}
/** Why some parts of what was paid for freight are not exact. */
const ROUGH_FREIGHT = '~ means about. Where too few companies were paid for a part of it, one of them private, what it took is not public.';
/** Why companies' ports and airfields have no figures, and the city's own only rough ones. */
const ROUGH_PORTS = '~ means about. Where a private company runs the only one, or one of two, its size is not public.';
/** How finds of a mineral stand against normal, in plain words. */
const findWord = (size: number): string => (size > 0.985 ? 'normal' : size > 0.9 ? 'a little poorer' : size > 0.75 ? 'poorer' : 'much poorer');
function CityLand({ v, c }: { v: PlayerView; c: City }) {
  const ours = (district: string): number => sum(v.me.land.holdings.filter((h) => h.city === c.id && h.district === district).map((h) => h.units)), cityUse = rules()?.land.cityUse;
  return (
    <>
      <Kv label="Climate">{c.climate ? climateName(c.climate) : 'n/a'}</Kv>
      {c.climate && productIds().length > 0 && <Kv label="Grows">{productIds().filter((id) => productOf(id)?.building.crop?.climates.some((x) => x === c.climate)).map(product).join(', ') || 'no crop is suited to it'}</Kv>}
      <section aria-label="Districts">
        <Lbl>Districts · price of a land unit</Lbl>
        <Table low cols={[['District', 28], ['Price', 20], ['Rent/yr', 20], ['In use', 17], ['Ours', 15]]}>{c.districts.map((d) => {
          const full = d.full ?? 0, mine = ours(d.id);
          return <Row key={d.id} head={d.name} cells={[money(d.price), money(d.rentYear), { text: pct(d.full, 0), tone: full > 1 ? 'bad' : full > 0.8 ? 'amber' : '' }, mine > 0 ? (mine < 100 ? one(mine).replace('.0', '') : whole(mine)) : '–']} />;
        })}</Table>
        <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>In use counts homes and city services {cityUse === undefined ? 'too' : `as ${clean(pct(cityUse))}`}. Prices climb as a district fills, and it can go past 100%: building there is never refused, only dearer.</p>
      </section>
      <Lbl>Minerals · whole realm</Lbl>
      <Table low cols={[['Mineral', 34], ['Finds are', 28], ['Avg find', 19], ['Avg grade', 19]]}>{Object.entries(v.market.finds).map(([id, { size, grade }]) => <Row key={id} head={product(id)} cells={[size === null ? NONE : { text: findWord(size), tone: size < 0.75 ? 'bad' : size < 0.9 ? 'amber' : '' }, pct(size, 0), pct(grade, 0)]} />)}</Table>
      <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>Average find: its size against a usual deposit. The more the realm has dug and searched for a mineral over the last year and a half, the poorer the finds, in every city alike.</p>
      <Lbl>Port and airfield · last week</Lbl>
      {KINDS.map(([kind, name]) => {
        const u = c.terminals[kind];
        return <Kv key={kind} label={name}>{!u?.cityRoom ? 'none, the city is inland' : <>city's own {u.rough ? '~' : ''}{pct(part(u.cityUsed, u.cityRoom), 0)} full of {money(u.cityRoom)}/wk<br />{u.rough ? v.me.freight.terminals.some((t) => t.kind === kind && t.city === c.id) ? 'companies run some too, ours among them' : 'privately owned ones too' : u.companyRoom ? `companies' ${pct(part(u.companyUsed, u.companyRoom), 0)} full of ${money(u.companyRoom)}/wk` : 'no company runs one'}</>}</Kv>;
      })}
      {KINDS.some(([kind]) => c.terminals[kind]?.rough) && <p className="muted" style={{ margin: '4px 0 0', fontSize: 11.5 }}>{ROUGH_PORTS}</p>}
    </>
  );
}

// --- rivals ---------------------------------------------------------------------------------
function Rivals({ v, open }: { v: PlayerView; open: OpenCompany }) {
  const rows = v.companies.filter((c) => c.id !== v.me.company.id), closed = rows.find((c) => c.summary?.current)?.summary?.current;
  // Whole dollars, when the player asked for them, take room from the names.
  const long = rows.some((c) => c.summary?.current && Math.max(money(c.summary.current.revenue).length, money(c.summary.current.netIncome).length) > 10), width = long ? [33, 23, 25, 19] : [40, 20, 23, 17];
  return (
    <Screen>
      <Title text="Companies" right={closed ? `${closed.monthsCovered < 12 ? 'closed' : '12'} months to ${monthYear(closed.toTick)} close` : 'no month closed yet'} />
      <Table cols={[['Company', width[0]], ['Sales', width[1]], ['Net profit', width[2]], ['Price', width[3]]]}>
        {rows.map((c) => {
          const s = c.summary, b = s?.current, young = b && b.monthsCovered < 12 ? `in ${b.monthsCovered} mo` : undefined, now = s?.worthless ? null : s?.priceNow ?? null;
          const last: Cell = !c.listed ? { text: 'private', tone: 'muted' } : now === null ? { text: 'none' } : { text: fit(now < 1000_00 ? price(now) : money(now), 7) };
          return <Row key={c.id} tap={() => open(c.id, 'RIVALS')}
            head={{ text: <>{c.name ?? c.id}{c.rating && <> <Grade name={c.rating.grade} /></>}</>, sub: [c.industry && shortIndustry(c.industry), c.kind === 'computer' ? 'computer-run' : 'another player'].filter(Boolean).join(' · ') }}
            cells={[b ? { text: fit(money(b.revenue), 8), sub: young } : NONE, b ? { text: fit(money(b.netIncome), 9), sub: young, tone: (b.netIncome ?? 0) >= 0 ? 'good' : 'bad' } : NONE, last]} />;
        })}
      </Table>
      {!rows.length && <div className="pad sub">There are no other companies in this realm.</div>}
      <p className="sub pad" style={{ margin: 0 }}>Listed companies publish their books when a month closes; private ones publish nothing. Share prices are live. Computer-run companies follow the same rules as yours: they build, hire, pay wages and tax, and sell to the same households.</p>
    </Screen>
  );
}

// --- freight --------------------------------------------------------------------------------
type Route = PlayerView['freight']['routes'][number];
const KINDS = [['port', 'Port'], ['airport', 'Airfield']] as const, MODE = { sea: 'Sea', air: 'Air' } as const;
type Work = { on: 'lane'; mode: 'sea' | 'air'; a: number; b: number } | { on: 'closeLane'; id: number } | { on: 'terminal' | 'closeTerminal'; kind: 'port' | 'airport'; city: number };
export function Freight({ v, open, first = null, work = null }: { v: PlayerView; open: OpenCompany; first?: string | null; /** The window that is open. */ work?: Work | null }) {
  const [doing, setDoing] = useState(work), [finishing, finish] = useState<Goal | null>(null), shut = () => setDoing(null), lane = doing?.on === 'closeLane' ? v.me.freight.lanes.find((l) => l.id === doing.id) : undefined, place = doing?.on === 'closeTerminal' ? v.me.freight.terminals.find((t) => t.kind === doing.kind && t.city === doing.city) : undefined;
  const [sel, setSel] = useState(first), { index, publicPrice, lastWeek: w, routes, lanes } = v.freight, { carrier, lanes: ours, terminals } = v.me.freight;
  const name = (id: number): string => v.cities.find((c) => c.id === id)?.name ?? `city ${id}`, coast = (id: number): boolean => !!v.cities.find((c) => c.id === id)?.coastal, key = (r: { a: number; b: number }): string => `${r.a}:${r.b}`;
  const depots = v.me.facilities.filter((f) => f.recipe === 'M28' && f.buildTicksLeft === 0 && !f.paused).length, cityFees = w?.cityTerminals ?? 0, took = (n: number, what: string, k: NonNullable<typeof w>['rough'][number]) => { const about = w!.rough.includes(k); return about && n === 0 ? { value: 'little', sub: 'not exact' } : { value: `${about ? '~' : ''}${pct(part(n, w!.paid) ?? 0, 0)}`, sub: `${about ? '~' : ''}$${short(n)}${what}` }; }, premium = rules()?.freight.publicPremium, chosen = routes.find((r) => key(r) === sel);
  const cell = (r: Route, mode: 'sea' | 'air'): Cell => {
    const q = r[mode];
    if ('refusal' in q) return { text: mode === 'sea' && !(coast(r.a) && coast(r.b)) ? 'inland' : fit('too short', 8), tone: 'muted' };
    return q.room > 0 ? { text: pct(Math.min(1, q.room / Math.max(1, q.traffic)), 0), sub: 'served' } : { text: 'none' };
  };
  return (<>
    <Screen chosen={sel} dock={chosen && <RoutePanel v={v} r={chosen} title={`${name(chosen.a)} – ${name(chosen.b)}`} onClose={() => setSel(null)} act={setDoing} />}>
      <Sec title="Freight" right={w ? `price level ${index === null ? 'n/a' : index.toFixed(2)} × base` : 'starts next week'} />
      {w && (
        <div className="kpis" style={{ gridTemplateColumns: 'repeat(3, minmax(0, 1fr))' }}>
          <Kpi label="Paid last week" value={money(w.paid)} sub="all shippers" />
          <Kpi label="Company trucks" {...took(w.carriers ?? 0, '', 'carriers')} />
          <Kpi label="Public carrier" {...took(Math.max(0, (w.public ?? 0) - cityFees), ' by truck', 'public')} />
          <Kpi label="Sea, air lanes" {...took(w.lanes ?? 0, '', 'lanes')} />
          <Kpi label="Company ports" {...took(w.terminals ?? 0, ' handling', 'terminals')} />
          <Kpi label="City ports" {...took(cityFees, ' handling', 'cityTerminals')} />
        </div>
      )}
      {w && w.rough.length > 0 && <p className="sub pad" style={{ margin: 0 }}>{ROUGH_FREIGHT}</p>}
      <p className="sub pad" style={{ margin: 0 }}>Goods moving between cities pay freight to whoever carries them. Carriers are companies with a {buildingName('M28')}; the cheapest for its quality gets the work first. What they cannot carry goes with the public carrier, {premium === undefined ? 'which asks more than the base rate' : `at ${clean(pct(premium))} over the base rate`}. Loading at ports and airfields is paid on its own, and both count as ports above. Each week's price level is what carriers really charged the week before. Nothing arrives later by any mode: sea, air and truck differ only in cost and in the cities they link.</p>

      <Sec title="Our carrier" right={depots ? many(depots, 'depot') : 'no depot'} />
      {carrier ? (
        <div className="pad">
          <Kv label="Our price for a unit of capacity">{usd(carrier.ask)}</Kv>
          <Kv label="Public carrier's price">{publicPrice === null ? 'n/a' : usd(publicPrice)}</Kv>
          <Kv label="Land freight we can expect this week">{goods(carrier.expected)} units</Kv>
          <Kv label="Land freight we carried last week">{goods(carrier.hauled)} units</Kv>
          {publicPrice !== null && carrier.score > publicPrice && <p className="bad" style={{ margin: '6px 0 0' }}>We ask more than the public carrier, so shippers do not use us.</p>}
        </div>
      ) : <p className="sub pad" style={{ margin: 0 }}>A company needs a {buildingName('M28')} to carry freight. A depot in a city also lets it open sea and air lanes from there.</p>}

      <Sec title="Routes between cities" right="last week, at base rate" />
      <Table cols={[['Cities', 37], ['Truck', 23], ['Sea', 20], ['Air', 20]]}>
        {routes.map((r) => <Row key={key(r)} sel={sel === key(r)} tap={() => setSel(key(r))} head={{ text: `${name(r.a)} – ${name(r.b)}`, sub: [r.km !== null && `${whole(r.km)} km`, ...[r.a, r.b].filter((id) => !coast(id)).map((id) => `${name(id)} inland`)].filter(Boolean).join(' · ') }} cells={[{ text: fit(money(r.traffic), 9) }, cell(r, 'sea'), cell(r, 'air')]} />)}
      </Table>

      <Sec title="Our ports and airfields" right={terminals.length ? String(terminals.length) : 'none'} />
      {terminals.length > 0 && <Table cols={[['Terminal', 42], ['Crew', 22], ['Use', 14], ['Week', 22]]}>
        {terminals.map((t) => {
          const label = `${t.kind === 'port' ? 'Port' : 'Airfield'}, ${name(t.city)}`, x = t.lastWeek, net = x ? x.fee - x.upkeep - x.wages - x.depreciation - x.propertyTax - x.rent : 0;
          return <Fragment key={t.id}><Row tap={() => setDoing({ on: 'terminal', kind: t.kind, city: t.city })} head={{ text: label, sub: `level ${t.level}${t.adding ? ` · +${t.adding.levels} in ${t.adding.ticksLeft} wk` : ''}` }}
            cells={[`${one(t.staff)} of ${t.crew ?? 'n/a'}`, t.level > 0 ? pct((x?.fee ?? 0) / Math.max(1, (t.room ?? 0) * (index ?? 1)), 0) : '–', x ? { text: money(net), tone: net < 0 ? 'bad' : 'good' } : NONE]} />
            {t.adding && t.adding.ticksLeft > 0 && <tr className="under"><td colSpan={4} style={{ paddingTop: 8 }}><BuildTimer v={v} goal={{ kind: 'terminal', id: t.id, feature: null, name: label }} left={t.adding.ticksLeft} word="Opens" total={rules()?.buildings.buildWeeks} finish={finish} /></td></tr>}</Fragment>;
        })}
      </Table>}
      <p className="sub pad" style={{ margin: 0 }}>Ports load sea freight and airfields load air freight, for a fee. Companies' own work first; the city's takes what is left, up to its room. When all are full, the rest goes by truck.{v.cities.some((c) => KINDS.some(([kind]) => c.terminals[kind]?.rough)) && ` ${ROUGH_PORTS}`}</p>
      <Table cols={[['City', 27], ["City's room", 26], ["Companies'", 26], ['', 21]]}>
        {v.cities.flatMap((c) => KINDS.flatMap(([kind, label]) => {
          const u = c.terminals[kind];
          if (!u?.cityRoom) return [];
          const full = part(u.cityUsed, u.cityRoom), ours = terminals.some((t) => t.kind === kind && t.city === c.id);
          return [<Row key={`${kind}:${c.id}`} head={{ text: c.name, sub: label.toLowerCase() }} cells={[{ text: `${money(u.cityRoom)}/wk`, sub: `${u.rough ? '~' : ''}${pct(full, 0)} full`, subTone: (full ?? 0) > 0.9 ? 'bad' : '' }, u.rough ? { text: 'some', sub: ours ? 'ours included' : 'private' } : u.companyRoom ? { text: `${money(u.companyRoom)}/wk`, sub: `${pct(part(u.companyUsed, u.companyRoom), 0)} full` } : { text: 'none', tone: 'muted' }, { text: <button className="btn" style={{ padding: '0 4px', width: '100%', fontSize: 11 }} aria-label={`${ours ? 'Our' : 'What it takes to build a'} ${label.toLowerCase()} in ${c.name}`} onClick={() => setDoing({ on: 'terminal', kind, city: c.id })}>{ours ? 'OURS' : 'QUOTE'}</button> }]} />];
        }))}
      </Table>

      <Sec title="Sea and air lanes" right={`${lanes.length} in the realm`} />
      {lanes.length ? <Table cols={[['Lane', 52], ['Room/wk', 22], ['Fees last wk', 26]]}>
        {lanes.map((l) => {
          const own = ours.find((x) => x.id === l.id), mine = !!own, fees = own?.fees ?? 0;
          return <Row key={l.id} tap={mine ? () => setSel(key(l)) : l.owner ? () => open(l.owner!.id, 'FREIGHT') : undefined} head={{ text: `${MODE[l.mode]} · ${name(l.a)} – ${name(l.b)}`, sub: `${mine ? 'ours' : l.owner?.name ?? 'privately owned'} · level ${l.level}` }} cells={[money(l.room), mine ? money(fees) : { text: 'not public', tone: 'muted' }]} />;
        })}
      </Table> : <p className="sub pad" style={{ margin: 0 }}>No carrier has opened a sea or air lane yet, so everything moves by truck.</p>}
    </Screen>
    {doing?.on === 'lane' && <LaneWindow v={v} mode={doing.mode} a={doing.a} b={doing.b} onClose={shut} />}
    {lane && <CloseLaneWindow v={v} lane={lane} onClose={shut} />}
    {doing?.on === 'terminal' && <TerminalWindow v={v} kind={doing.kind} city={doing.city} onClose={shut} close={() => setDoing({ on: 'closeTerminal', kind: doing.kind, city: doing.city })} />}
    {place && <CloseTerminalWindow v={v} terminal={place} onClose={shut} />}
    {finishing && <FinishWindow goal={finishing} onClose={() => finish(null)} />}
  </>);
}
/** The part of a lane's fees that goes on running it. */
const running = (mode: 'sea' | 'air'): string => { const part = rules()?.freight.lanes.find((l) => l.mode === mode)?.runningShare; return part === undefined ? '' : ` ${clean(pct(part))} of a lane's fees go on running it.`; };
function RoutePanel({ v, r, title, onClose, act }: { v: PlayerView; r: Route; title: string; onClose: () => void; act: (w: Work) => void }) {
  // A lane needs a working depot of ours at one of its ends.
  const depot = v.me.facilities.some((f) => f.recipe === 'M28' && f.buildTicksLeft === 0 && !f.paused && (f.city === r.a || f.city === r.b));
  return (
    <Panel tall title={title} onClose={onClose}>
      {(['sea', 'air'] as const).map((mode) => {
        const q = r[mode], own = ownLane(v, mode, r.a, r.b);
        return (
          <section key={mode} aria-label={`${MODE[mode]} lane`}>
            <Kv label={<b>{MODE[mode]} lane</b>}>{r.km === null ? '' : `${whole(r.km)} km`}</Kv>
            {'refusal' in q ? <p className="sub" style={{ margin: '6px 0 10px' }}>{/[.!?]$/.test(q.refusal) ? q.refusal : `${q.refusal}.`}</p> : <>
              <Kv label="Price against a truck over the same distance">{pct(q.priceRatio, 0)}</Kv>
              <Kv label="Fees this lane's traffic would pay a week">{usd(q.traffic)}</Kv>
              <Kv label="Room all carriers have on it">{usd(q.room)} a week</Kv>
              <Kv label="One level carries">{usd(q.capacity)} a week</Kv>
              <Kv label="One level costs">{usd(q.cost)}</Kv>
              <p className="sub" style={{ margin: '6px 0 10px' }}>{mode === 'sea' ? 'Sea is cheap per km with heavy port handling, so it pays on long hauls and for bulk goods.' : 'Air charges by size alone, so it pays for small goods and not for bulk.'}{running(mode)}</p>
              {!depot && !own && <p className="amber" style={{ margin: '0 0 8px' }}>It takes a working {buildingName('M28')} of ours in one of the two cities.</p>}
              <div style={{ display: 'flex', gap: 6, marginBottom: 10 }}><button className="btn pri" style={{ flex: 1 }} disabled={!depot} onClick={() => act({ on: 'lane', mode, a: r.a, b: r.b })}>{own ? '+ ADD A LEVEL' : `OPEN ${mode.toUpperCase()} LANE`} · {usd(q.cost)}</button>{own && <button className="btn" onClick={() => act({ on: 'closeLane', id: own.id })}>CLOSE</button>}</div>
            </>}
          </section>
        );
      })}
    </Panel>
  );
}
