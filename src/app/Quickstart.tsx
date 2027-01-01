/** A founder's first days on OPS, SITES: construction timers with FINISH NOW, buying ahead of the tick with Source Now, and the first steps. */
import { useMemo, useState } from 'react';
import { K } from '../data/constants.ts';
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState } from '../engine/index.ts';
import { Chev, Ln, Window, many, money, pct, price, realTime, usd, usePay } from './kit.tsx';
import type { Act } from './kit.tsx';

const named = (n: number, one: string, more = one + 's'): string => `${n} ${n === 1 ? one : more}`;
/** Milli-units: 14.4, 1,250. */
const qty = (milli: number): string => (milli / 1000).toLocaleString('en-US', { maximumFractionDigits: milli < 100_000 ? 1 : 0 });
/** An amount with its unit; plain words get a plural. */
function amount(milli: number, id: ProductId): string {
  const n = milli > 0 && qty(milli) === '0' ? 'under 0.1' : qty(milli), unit = RECIPES[id].unitLabel;
  return `${n} ${unit}${n !== '1' && /^(ton|pallet|case|crate|carton|drum|bale|unit|set|pack|rack|tray|truck|vehicle|system|suite|machine|frame|bolt|lot|cassette|collection|satellite)$/.test(unit) ? 's' : ''}`;
}
/** A price that fits a narrow column: $9.40, $495, $12,870, $131.7k. */
const tight = (c: number): string => (Math.abs(c) < 20_00 ? price(c) : Math.abs(c) < 100_000_00 ? usd(c) : money(c));
const nameOf = (f: Facility): string => RECIPES[f.recipe].facilityName;

// --- construction -------------------------------------------------------------------------------------------
/** What is under way at a building: a new one opens, an expansion or automation reopens it. */
export const worksOf = (f: Facility): { word: string; total: number } => (f.level === 1 && E.automationOf(f) === 0 ? { word: 'Opens', total: K.buildTicks } : { word: 'Reopens', total: E.automationOf(f) > 0 && f.level === 1 ? K.automationTicks : K.upgradeTicks });
/** The normal time something being built still takes, in four steps. In a founder's first days a button beside it finishes it at once. */
export function BuildTimer({ s, act, target, left, word, total }: { s: GameState; act: Act; target: E.BuildTarget; left: number; word: string; total: number }) {
  const done = Math.round(4 * (1 - Math.min(1, left / Math.max(1, total))));
  return (
    <div className="timer">
      <span><b>{word} in {left} wk · {realTime(left)}</b><u role="img" aria-label={`${done} of 4 steps done`}>{[0, 1, 2, 3].map((n) => <i key={n} className={n < done ? 'on' : ''} />)}</u></span>
      {E.welcomeLeft(s) > 0 && <button className="btn go" onClick={(e) => { e.stopPropagation(); act(E.finishNow(s, target)); }}>FINISH NOW</button>}
    </div>
  );
}
/** Under the buildings: how long the first days last and what to do next, or that they are over while something is being built. */
export function BoostLines({ s }: { s: GameState }) {
  const left = E.welcomeLeft(s);
  if (left <= 0) return E.finishNowPreview(s).items.length ? <div className="boost">The welcome boost has ended. Building takes its normal time.</div> : null;
  const steps = E.startSteps(s), next = s.facilities.length ? steps.find((x) => !x.done)?.text : 'put up a building';
  return <div className="boost"><b>Welcome boost · {many(left, 'week')} left</b>Finish construction and your first round of land surveys at once, for nothing. Source Now costs nothing extra.<span style={{ display: 'block' }}>{steps.filter((x) => x.done).length} of {steps.length} done{next ? ` · next: ${next}` : ''}</span></div>;
}

// --- source now ------------------------------------------------------------------------------------------------
/** What is missing of a line, for the reason the engine gives. */
function whyShort(l: E.SourceLine): string[] {
  const lacks = l.wanted - l.got, unit = l.facility === undefined ? ` ${amount(lacks, l.product)} still to buy next week.` : '';
  // The engine leaves part of an order for the tick only when the coming week's need is met.
  const covered = l.leftForTick > 0 && lacks <= l.leftForTick + 1;
  return l.short.map((x, n) => {
    const text = x.reason === 'scarce' ? `Scarce: local stock waits for next week.${covered ? ' The coming week is covered.' : l.got > 0 ? ' Imports only.' : ''}`
      : x.reason === 'share' ? `Share limit: one company may take ${pct(K.sourceNowShare, 0)} of the spare stock in a week.${covered ? ' The coming week is covered.' : ''}`
      : `${x.text.replace('the tick', 'next week')}.`;
    return text + (n === l.short.length - 1 ? unit : '');
  });
}
/** Why the button would do nothing, in a sentence short enough for the screen. */
function whyNot(s: GameState, p: E.SourcePreview): string | null {
  if (p.refusal === null || p.cashShort > 0) return null;
  if (p.available && !p.lines.length && s.facilities.every((f) => f.buildTicksLeft > 0)) return 'Nothing to buy until a building is finished.';
  if (!p.available || !p.lines.length) return p.refusal + '.';
  if (p.lines.every((l) => l.leftForTick > 0 && l.wanted - l.got <= l.leftForTick + 1)) return 'The coming week is covered. The rest is scarce and waits for next week.';
  return `Nothing can be bought now. ${[...new Set(p.lines.flatMap((l) => l.short.map((x) => (x.reason === 'scarce' ? 'Local stock is scarce and waits for next week' : x.text.split('. ')[0].replace('the tick', 'next week')))))].join('. ')}.`;
}
/** Buildings that run on machines, hold none and are not told to buy any: they would make nothing, and nothing is bought for them. */
const withoutOrder = (s: GameState): Facility[] => s.facilities.filter((f) => E.usesMachines(f.recipe) && !!f.machines && E.machineCount(f) < 0.01 && !(f.machineWant ?? 0) && !f.paused);

/** The line above the buildings. `rev` changes whenever the game does. */
export function SourceBar({ s, act, rev, open }: { s: GameState; act: Act; rev: number; open: () => void }) {
  const p = useMemo(() => E.sourceNowPreview(s), [s, rev]), bare = withoutOrder(s);
  if (!s.facilities.length) return null;
  const inputs = new Set(p.lines.filter((l) => l.facility === undefined).map((l) => l.product)).size, machines = new Set(p.lines.flatMap((l) => (l.facility === undefined ? [] : [l.facility]))).size;
  const why = whyNot(s, p), lacking = [(inputs > 0 || !machines) && `${named(inputs, 'input')} short`, machines > 0 && `machines for ${named(machines, 'building')}`].filter(Boolean).join(' · ');
  return (
    <div className="srcbar">
      <div><span><b>Regular buying is next week</b><small>{lacking}</small></span><button className="btn go" disabled={why !== null} onClick={open}>SOURCE NOW</button></div>
      {p.welcome <= 0 && <small>{pct(K.sourceNowPremium, 0)} speed premium · 1 use a day · {p.available ? <span className="good">available now</span> : <span className="amber">next use in {p.wait} wk, {realTime(p.wait)}</span>}</small>}
      {why && p.available && <small className="sub">{why}</small>}
      {bare.map((f) => {
        const n = E.normalMachines(f.recipe, f.level) * E.countOf(f), quote = E.machineQuote(s, f);
        return <div className="ask" key={f.id}><span><span className="amber">{nameOf(f)} has no machines on order, so it makes nothing.</span><small>{quote ? `${n} for a normal crew, about ${money(quote.cost * n)}` : 'none on offer within its limits today'}</small></span><button className="btn" onClick={() => act(E.setMachineWant(s, f.id, n))}>ORDER {n}</button></div>;
      })}
    </div>
  );
}

const Head = ({ first }: { first: string }) => <div className="src head"><div className="g"><span>{first}</span><span>QTY</span><span>Q</span><span>PRICE</span><span>FRT</span><span>COST</span></div></div>;
/** One order: what was wanted, from whom it comes, and why it falls short. Machines are counted in machines. */
function Order({ s, line: l, twice }: { s: GameState; line: E.SourceLine; twice: boolean }) {
  const f = l.facility === undefined ? undefined : s.facilities.find((x) => x.id === l.facility), per = f ? E.unitsPerMachine(f.recipe, f.level) : 1, count = (milli: number): string => qty(Math.round(milli / per));
  return (
    <div className="src">
      <div className="h"><div>{f ? nameOf(f) : RECIPES[l.product].name}</div><span>want {f ? `${count(l.wanted)} machines` : amount(l.wanted, l.product)}{!f && twice ? ` · ${RECIPES[l.recipe].facilityName}` : ''}</span></div>
      {l.offers.map((o, n) => <div className="g" key={n}><span>{o.from}</span><span className={l.got < l.wanted ? 'amber' : ''}>{count(o.qty)}</span><span>{o.quality.toFixed(0)}</span><span>{tight(o.unit * per)}</span><span>{tight(o.freight * per).replace('$', '')}</span><b>{tight(o.cost)}</b></div>)}
      {whyShort(l).map((t) => <p key={t}>{t}</p>)}
    </div>
  );
}

/** Everything Source Now would buy and start, and once confirmed what came of it. */
export function SourceWindow({ s, act, rev, setPrice, onClose }: { s: GameState; act: Act; rev: number; /** Opens the price control of a product. */ setPrice: (id: ProductId) => void; onClose: () => void }) {
  const [result, setResult] = useState<E.SourcePreview | null>(null);
  const cash = useMemo(() => E.sourceNowPreview(s), [s, rev]), some = cash.refusal === null && cash.total > 0;
  const pay = usePay(s, cash.fullCost, { funds: { cashShort: cash.cashShort, creditAvailable: cash.creditAvailable, canIssueBond: E.canIssueBond(s) }, cashOnly: some ? `${usd(cash.total)} now, the rest waits for next week` : undefined });
  // Until the player has chosen, the whole order is shown.
  const credit = pay.picked === 'cash' ? 0 : pay.need, p = useMemo(() => (credit > 0 ? E.sourceNowPreview(s, { credit }) : cash), [s, rev, credit, cash]);
  if (result) return <Sourced s={s} p={result} setPrice={setPrice} onClose={onClose} />;
  const inputs = p.lines.filter((l) => l.facility === undefined), machines = p.lines.filter((l) => l.facility !== undefined), full = p.lines.filter((l) => l.got >= l.wanted).length;
  const covered = p.lines.every((l) => l.got >= l.wanted || (l.leftForTick > 0 && l.wanted - l.got <= l.leftForTick + 1)), starts = p.batches.filter((b) => b.units > b.already);
  const boost = p.welcome > 0, usual = Math.round(p.goods * K.sourceNowPremium);
  return (
    <Window title="Source Now · all buildings" cue={boost ? `${many(p.welcome, 'week')} of boost left` : '1 use a day'} onClose={onClose} confirm={{
      label: p.total > 0 ? `BUY NOW · ${usd(p.total)}` : 'START PRODUCTION', refusal: pay.short > 0 && !pay.covers ? null : p.refusal, pay,
      run: () => { const r = E.sourceNow(s, { credit: pay.credit }); if (r === null) setResult(p); act(r); },
    }}>
      <p style={{ margin: '8px 0 6px' }}>{!p.lines.length ? 'Nothing has to be bought.' : full === p.lines.length ? <>Found <b>everything your buildings ask for</b>, inside your buying rules.</> : covered ? <>Found enough for <b>the coming week</b>, inside your buying rules.</> : <>Found <b>{full} of {p.lines.length} orders in full</b>, inside your buying rules.</>} Nothing is bought until you confirm.</p>
      {(inputs.length > 0 || p.atTick.length > 0) && <Head first="SELLER" />}
      {inputs.map((l) => <Order key={l.product + l.recipe} s={s} line={l} twice={inputs.filter((x) => x.product === l.product).length > 1} />)}
      {p.atTick.map((x) => <div className="src" key={x.product}><div className="h"><div>{RECIPES[x.product].name}</div><span style={{ fontFamily: 'var(--sans)', fontSize: 12 }}>Bought as it is used, next week</span></div></div>)}
      {machines.length > 0 && <><div className="grp split">Machines<span>each, delivered</span></div><Head first="SELLER" />{machines.map((l) => <Order key={l.facility} s={s} line={l} twice={false} />)}</>}
      {starts.length > 0 && <>
        <div className="grp split">Starts at once<span>unit cost: inputs only</span></div>
        {starts.map((b) => { const f = s.facilities.find((x) => x.id === b.facility); return <Ln key={b.facility} label={<>{f ? nameOf(f) : RECIPES[b.recipe].facilityName}<small className="muted" style={{ display: 'block', fontSize: 11.5 }}>{RECIPES[b.recipe].name}</small></>}>{amount(b.units, b.recipe)} · Q{b.quality.toFixed(0)}<br />{tight(b.unitCost)} a unit</Ln>; })}
        <p className="sub" style={{ margin: '6px 0', fontSize: 12.5 }}>Counts toward next week's output. Nothing extra is made.</p>
      </>}
      <div className="grp split">To pay<span>at last week's prices</span></div>
      <Ln label="Goods">{usd(p.goods)}</Ln><Ln label="Freight">{usd(p.freight)}</Ln>
      <Ln label={`Speed premium, ${pct(K.sourceNowPremium, 0)}`}>{boost ? <><s className="muted">{usd(usual)}</s> <span className="good">$0 during welcome boost</span></> : usd(p.premium)}</Ln>
      <Ln kind="b" label="Total">{usd(p.total)}</Ln>
      {pay.picked === 'cash' && <Ln kind="s" label="the whole order would cost">{usd(p.fullCost)}</Ln>}
      {p.creditUsed > 0 && <Ln label="From the credit line" tone="amber">{usd(p.creditUsed)}</Ln>}
      <Ln label="Cash now">{usd(p.cash)}</Ln><Ln label="Cash after" tone={p.cashAfter > 0 ? 'good' : 'amber'}>{usd(p.cashAfter)}</Ln>
      {p.debtAfter !== p.debt && <Ln label="Owed to lenders after" tone="amber">{usd(p.debtAfter)}</Ln>}
    </Window>
  );
}
function Sourced({ s, p, setPrice, onClose }: { s: GameState; p: E.SourcePreview; setPrice: (id: ProductId) => void; onClose: () => void }) {
  const bought = new Map<ProductId, { qty: number; cost: number; q: number }>(), fitted = new Set<number>();
  for (const l of p.lines) {
    if (l.got <= 0) continue;
    if (l.facility !== undefined) { fitted.add(l.facility); continue; }
    const b = bought.get(l.product) ?? { qty: 0, cost: 0, q: 0 };
    for (const o of l.offers) { b.qty += o.qty; b.cost += o.cost; b.q += o.qty * o.quality; }
    bought.set(l.product, b);
  }
  const made = p.batches.filter((b) => b.units > 0), things = [bought.size > 0 && <span key="i">{named(bought.size, 'input')}</span>, fitted.size > 0 && <span key="m">{bought.size > 0 && ' and '}machines for {named(fitted.size, 'building')}</span>];
  return (
    <Window title="Source Now · all buildings" cue="done" onClose={onClose} foot={<button className="btn" style={{ width: '100%' }} onClick={onClose}>DONE</button>}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 0' }}>
        <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="var(--good)" strokeWidth="2.2"><path d="M4 12l6 6L20 6" /></svg>
        <div><b style={{ fontWeight: 600, display: 'block' }}>{p.total > 0 ? <>Bought {things} for {usd(p.total)}</> : 'Production started'}</b><span className="mono muted" style={{ fontSize: 12 }}>cash now {usd(s.ledger.cash)}{p.creditUsed > 0 ? ` · ${usd(p.creditUsed)} from the credit line` : ''}</span></div>
      </div>
      {bought.size > 0 && <div className="tw" style={{ padding: 0, margin: '0 -6px' }}><table className="t low">
        <thead><tr><th scope="col">Bought</th><th scope="col">Qty</th><th scope="col">Q</th><th scope="col">Unit cost</th><th scope="col">Left</th></tr></thead>
        <tbody>{[...bought].map(([id, b]) => <tr key={id}><th scope="row">{RECIPES[id].name}</th><td>{amount(b.qty, id)}</td><td>{(b.q / b.qty).toFixed(0)}</td><td>{tight((b.cost * 1000) / b.qty)}</td><td>{qty(s.inv[id]?.qty ?? 0)}</td></tr>)}</tbody>
      </table></div>}
      {made.length > 0 && <>
        <div className="grp split" style={{ borderBottom: 0 }}>Production started<span>{named(made.length, 'building')}</span></div>
        <div className="tw" style={{ padding: 0, margin: '0 -6px' }}><table className="t">
          <thead><tr><th scope="col">In stock</th><th scope="col">Qty</th><th scope="col">Q</th><th scope="col">Inputs only</th></tr></thead>
          <tbody>{made.map((b) => <tr className="b" key={b.facility}><th scope="row">{RECIPES[b.recipe].name}</th><td>{amount(b.units, b.recipe)}</td><td>{b.quality.toFixed(0)}</td><td>{tight(b.unitCost)}</td></tr>)}</tbody>
        </table></div>
        <p className="sub" style={{ margin: '8px 0', fontSize: 12.5 }}>Made as soon as the stock arrived. It counts toward next week's output, so nothing extra is made.</p>
        {made.some((b) => b.unitCost > E.priceOf(s, b.recipe)) && <p className="amber" style={{ margin: '8px 0', fontSize: 12.5 }}>Inputs cost more than the going price. Imports are poorer and dearer than local stock; check the price before selling.</p>}
        {[...new Map(made.map((b) => [b.recipe, b])).values()].map((b) => (
          <button key={b.recipe} className="more" style={{ padding: '4px 0', borderTop: '1px solid var(--line)', textAlign: 'left', letterSpacing: 0 }} onClick={() => setPrice(b.recipe)}>
            <span><span className="amber" style={{ display: 'block', fontFamily: 'var(--sans)', fontSize: 13 }}>Set the selling price{made.length > 1 ? ` · ${RECIPES[b.recipe].name}` : ''}</span><span style={{ fontWeight: 400 }}>inputs {tight(b.unitCost)} a unit · going price {tight(E.priceOf(s, b.recipe))}</span></span><span className="amber"><Chev /></span>
          </button>
        ))}
      </>}
    </Window>
  );
}
