/** Standard, prestige and clearance in the sandbox: a building that sells to households, the marks on our goods, and the stores of a city. What it draws is in `src/stores`. */
import { K } from '../data/constants.ts';
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { isStore, merchOf, priceRoom } from '../data/retail.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState } from '../engine/index.ts';
import { ClearanceGoods, EmptyShelves, PrestigeFigures, StoreList, belowLine, clearanceNotes } from '../stores/parts.tsx';
import type { Beside } from '../stores/parts.tsx';
import { price } from './kit.tsx';
import { units } from '../stock/parts.tsx';
import type { Act } from './kit.tsx';

const nameOf = (id: string): string => RECIPES[id as ProductId].name;
/** What is said of a good that a store of ours sells off. `store`: in stores of that kind. */
export const onClearance = (s: GameState, good: ProductId, store?: string): string | null =>
  belowLine(s.facilities.flatMap((f) => (f.clearBelow !== undefined && isStore(f.recipe) && merchOf(f.recipe).includes(good) && (!store || f.recipe === store) ? [{ store: f.recipe, below: f.clearBelow, goods: E.clearsNow(s, f) }] : [])), good);

/** Our other stores of this kind and their lines. The level tells two in one city apart. */
const besides = (s: GameState, f: Facility): Beside[] => E.storesBeside(s, f).map((x, _, all) => ({
  at: `${RECIPES[x.recipe].facilityName}${[f, ...all].some((y) => y.id !== x.id && (y.city ?? 0) === (x.city ?? 0)) ? ` L${x.level}` : ''}, ${s.cities?.find((c) => c.id === (x.city ?? 0))?.name ?? ''}`, line: x.clearBelow ?? null,
}));

/** On the page of a building that sells to households. */
export function StorePart({ s, f, act, off }: { s: GameState; f: Facility; act: Act; off: boolean }) {
  const kind = f.buildTicksLeft > 0 ? null : E.homeSeller(f), p = f.prestige, now = E.prestigeOf(f), line = f.clearBelow ?? 0, beside = besides(s, f);
  if (!kind) return null;
  const sold = p?.cleared ?? {}, selling = new Set(E.clearsNow(s, f)), goods = merchOf(f.recipe).filter((id) => sold[id] || selling.has(id));
  return (
    <>
      <div className="sec"><h2>{kind === 'store' ? 'Store standard and prestige' : 'Standard and prestige'}</h2><span>as of last week</span></div>
      <PrestigeFigures name={nameOf} x={{ kind, now, standard: p?.std ?? null, lowest: p?.low ?? null, room: priceRoom(now) - 1, history: (p?.log ?? []).map((w) => ({ tick: w.tick, now: w.now, standard: w.std })) }} />
      {kind === 'store' && <>
        <div className="sec"><h2>Clearance</h2><span>applies next week</span></div>
        <div className="rows"><div className="ctl"><span><span className="t1">Clear goods under</span><span className="t2">{clearanceNotes.join(' · ')}</span>{(line > 0 || beside.some((x) => x.line)) && <EmptyShelves line={line} goods={E.shelfSupply(s, f.recipe)} beside={beside} />}</span>
          <button className="step" aria-label="Lower: Clearance quality" disabled={off || line <= 0} onClick={() => act(E.setClearance(s, f.id, line - 5))}>−</button><span className="v">{line > 0 ? `Q${line}` : 'off'}</span>
          <button className="step" aria-label="Raise: Clearance quality" disabled={off || line >= 100} onClick={() => act(E.setClearance(s, f.id, line > 0 ? line + 5 : K.marketQuality))}>+</button></div></div>
        <ClearanceGoods name={nameOf} write={{ price, units }} goods={goods.map((id) => { const x = sold[id]; return { product: id, quality: selling.has(id) ? s.inv[id]!.quality : null, units: x?.units ?? 0, revenue: x?.revenue ?? 0, price: x && x.units > 0 ? (x.revenue * 1000) / x.units : null }; })} />
      </>}
    </>
  );
}
/** The stores of a city, with their standard and prestige. */
export const StoresIn = ({ s, city }: { s: GameState; city: number }) => (
  <StoreList name={nameOf} rows={E.storeFronts(s, city).map((x) => ({ store: x.store, company: E.nameOf(x.company), ours: x.company === s, standard: x.standard, prestige: x.prestige }))} />
);
