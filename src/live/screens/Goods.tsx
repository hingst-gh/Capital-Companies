/** What OPS and the building page both show of goods: the price asked and how it sold, the stock held, and what is on offer of an input. */
import { rules } from '../catalog.ts';
import { SettingsNote, Step, Switch } from '../controls.tsx';
import { clean, count, pct, price, qty, usd } from '../format.ts';
import { SETTINGS, chosen } from '../setting.ts';
import type { PlayerView } from '../types.ts';
import { Badge, Sec } from '../ui.tsx';
import { Window } from '../window.tsx';
import { cityOf, goodsOf, graded, marketOf, productOf, sellerOf, storable } from './look.ts';
import type { Offer } from './look.ts';

/** One tap on a price: about a hundredth of it, as 1, 2 or 5 with zeros. */
export function priceStep(at: number | null): number {
  const part = Math.max(1, (at ?? 100) / 100), ten = 10 ** Math.floor(Math.log10(part));
  return (part / ten >= 5 ? 5 : part / ten >= 2 ? 2 : 1) * ten;
}
const over = (x: number): string => clean(pct(x, 1, true));
/** What we ask for a product, against the market. */
export function AskRow({ v, id }: { v: PlayerView; id: string }) {
  const g = goodsOf(v, id), m = marketOf(v, id);
  if (!g) return null;
  const p = g.settings, set = p.pendingAskOffset ?? p.askOffset, fixed = p.pendingAskPrice !== undefined ? p.pendingAskPrice : p.askPrice ?? null, going = m?.price ?? g.price;
  const made = v.me.facilities.find((f) => f.recipe === id && f.lastQuality)?.lastQuality, cost = g.sales.at(-1)?.cost, w = g.lastWeek;
  const cities = m?.cityPrices && g.priceByCity ? Object.entries(g.priceByCity) : [];
  return (
    <>
      <Step v={v} of={SETTINGS.ask(id)} name={productOf(id)} label={`${productOf(id)} ask against the market`} step={0.01} show={over} idle={fixed !== null} notes={[
        <>our price {price(g.price)} · mkt {price(m?.price ?? null)}</>,
        <>{made ? `Q${count(made)} · ` : ''}sold {qty(w?.sold ?? 0)} of {qty(w?.produced ?? 0)} made{cost ? ` · cost ${price(cost)}` : ''}</>,
      ]} />
      <Step v={v} of={SETTINGS.askFixed(id)} name="Fixed price" label={`${productOf(id)} fixed price`} step={priceStep(going)} none="off" start={g.price} clear="follow market" typed={100} show={price} notes={[fixed === null ? 'off: our price follows the going price by the percent above' : 'holds whatever the market does']} />
      {fixed === null && cities.map(([city, here]) => {
        const at = Number(city), waiting = p.pendingCityOffset[city], own = waiting !== undefined ? waiting : p.cityOffset[city] ?? null;
        return <Step key={city} v={v} of={SETTINGS.askInCity(id, at)} name={cityOf(v, at)} label={`${productOf(id)} ask in ${cityOf(v, at)}`} step={0.01} none={over(set)} start={set} clear="same as company" faint={own === null} show={over} notes={[<>our price there {price(here)} · going {price(m?.cityPrices?.[at] ?? null)}{own === null ? ' · same as company' : ''}</>]} />;
      })}
    </>
  );
}
/** Past weeks grouped by the ask we ran, so the player can see what a price change did to sales. */
export function SalesByPrice({ v, id }: { v: PlayerView; id: string }) {
  const g = goodsOf(v, id), log = g?.sales ?? [], groups = new Map<number, { weeks: number; price: number; made: number; sold: number; priced: number; cost: number }>();
  for (const w of log) {
    const key = Math.round(w.offset * 100), x = groups.get(key) ?? { weeks: 0, price: 0, made: 0, sold: 0, priced: 0, cost: 0 };
    if (w.cost) { x.priced += w.price; x.cost += w.cost; }
    x.weeks++; x.price += w.price; x.made += w.made; x.sold += w.sold;
    groups.set(key, x);
  }
  const rows = [...groups].sort((a, b) => a[0] - b[0]), now = Math.round((g?.settings.askOffset ?? 0) * 100);
  return (
    <>
      <Sec title="Past sales by price" right={`last ${log.length} wk`} />
      {rows.length === 0 ? <div className="pad sub">No sales weeks yet. Each week we sell is logged here against the ask we ran.</div> : (
        <div className="tw"><table className="t">
          <thead><tr><th scope="col">Ask</th><th scope="col">Wks</th><th scope="col">Price</th><th scope="col">Sold/w</th><th scope="col">Of made</th><th scope="col">Margin</th></tr></thead>
          <tbody>{rows.map(([key, x]) => (
            <tr key={key} className={key === now ? 'sel' : ''}><th scope="row">{key > 0 ? '+' : key < 0 ? '−' : ''}{Math.abs(key)}%{key === now ? ' · now' : ''}</th><td>{x.weeks}</td><td>{price(x.price / x.weeks)}</td><td>{qty(Math.round(x.sold / x.weeks))}</td><td>{x.made > 0 ? pct(Math.min(1, x.sold / x.made), 0) : 'n/a'}</td><td className={x.priced >= x.cost ? '' : 'bad'}>{x.priced > 0 ? pct((x.priced - x.cost) / x.priced, 0) : 'n/a'}</td></tr>
          ))}</tbody>
        </table></div>
      )}
      {rows.length === 1 && <div className="lbl" style={{ padding: '6px 12px' }}>Only one ask tried so far. Run another for a few weeks to compare.</div>}
    </>
  );
}
/** How many weeks of output we let pile up unsold. */
export function StockRow({ v, id, name = productOf(id) }: { v: PlayerView; id: string; name?: string }) {
  const g = goodsOf(v, id), weeks = g?.settings.stockWeeks ?? rules()?.selling.stockWeeks, room = v.me.facilities.filter((f) => f.recipe === id).reduce((a, f) => a + (f.ground?.capacity ?? 0), 0);
  return <Step v={v} of={SETTINGS.stockWeeks(id)} name={name} label={`Unsold ${productOf(id)} to hold`} step={1} show={(x) => `${x} wk`} notes={[`in stock ${qty(g?.stock?.qty ?? 0)}${weeks === undefined || room <= 0 ? '' : ` · stops at ${qty(weeks * room)} unsold`}`]} />;
}

const landed = (o: Offer): number => o.unit + o.freight;
/** The dearest price on offer, where a limit starts: it then shuts nobody out yet. */
export const topOffer = (offers: Offer[]): number | null => { const top = offers.length ? Math.max(...offers.map(landed)) : null, step = priceStep(top); return top === null ? null : Math.ceil(top / step) * step; };
/** One input of one kind of building: what we need, who offers it, and the limits set against them. */
export function BuyWindow({ v, building, input, onClose }: { v: PlayerView; building: string; input: string; onClose: () => void }) {
  const mine = v.me.buying.find((b) => b.building === building), i = mine?.inputs.find((x) => x.product === input);
  if (!mine || !i) return null;
  const ok = i.offers.filter((o) => o.inReach), q = graded(input), need = i.need ?? 0, name = productOf(building), good = productOf(input), best = ok.length ? Math.min(...ok.map(landed)) : 0, dearest = topOffer(i.offers), most = chosen(v, SETTINGS.maxPrice(building, input)) ?? null;
  const read = need === 0 ? 'This building is not running yet, so nothing is being bought.' : ok.length === 0 ? `Nothing on offer passes these limits. ${name} will run short of ${good}.`
    : `${ok.length} of ${i.offers.length} offers ${ok.length === 1 ? 'is' : 'are'} in reach, from ${price(best)} delivered. We need ${qty(need)} a week.`;
  return (
    <Window title={`Buying · ${good}`} onClose={onClose}>
      <SettingsNote inset />
      <p className="sub" style={{ fontSize: 12, margin: '8px 0' }}>for {name} · need {qty(need)} a week{i.needOfAll !== null && i.needOfAll > need ? ` · ${qty(i.needOfAll)} for all our buildings` : ''}</p>
      <div style={{ display: 'flex', gap: 8, alignItems: 'flex-start', marginBottom: 6 }}><Badge role="CPO" /><span style={{ fontSize: 13, fontWeight: 600 }} className={need > 0 && ok.length === 0 ? 'amber' : ''}>{read}</span></div>
      <p className="sub" style={{ fontSize: 12.5, margin: '0 0 10px' }}>{i.maxPrice === undefined && i.minQ === undefined ? 'No limits are set, so we take the best value for the quality.' : 'We buy the best value for the quality first.'}</p>
      <p className="sub" style={{ fontSize: 12, margin: '0 0 6px' }}>Delivered to {cityOf(v, mine.deliveredTo)}. We pay the freight from where each seller makes it, so a nearer seller can beat a cheaper one. Limits apply to the delivered price.</p>
      <div style={{ margin: '0 -12px' }}><OfferTable v={v} offers={i.offers} maxPrice={i.maxPrice} q={q} /></div>
      <div className="rows" style={{ margin: '0 -12px' }}>
        <Step v={v} of={SETTINGS.maxPrice(building, input)} name="Max price" notes={['skip any offer above this']} step={priceStep(dearest)} none="any" start={dearest} clear="no limit" typed={100} show={price} />
        {q && <Step v={v} of={SETTINGS.minQuality(building, input)} name="Min Q" notes={['skip any offer below this']} step={5} none="any" start={5} offAt={0} show={(x) => `Q${count(x)}`} />}
        {goodsOf(v, input) && <Switch v={v} of={SETTINGS.allowImport(input)} name="Import desk" label={`Imports of ${good}`} notes={['off, we buy only from makers in this realm']} />}
      </div>
      {most !== null && need > 0 && <p className="sub" style={{ fontSize: 12.5, margin: '8px 0' }}>Maximum cost for {qty(need)} at {price(most)}: <b>{usd((need / 1000) * most)}</b> a week</p>}
    </Window>
  );
}
/** Offers, best value first. With `each`, units in one machine, the last column is the price of a whole machine. */
export function OfferTable({ v, offers, maxPrice, q, each }: { v: PlayerView; offers: Offer[]; maxPrice?: number; q: boolean; each?: number }) {
  const first = offers.find((o) => o.inReach), ok = offers.filter((o) => o.inReach);
  return (
    <div className="tw"><table className="t">
      <thead><tr><th scope="col">Offer</th><th scope="col">{each ? 'Avail' : 'Qty'}</th>{q && <th scope="col">Q</th>}<th scope="col">{each ? 'Each' : 'Delivered'}</th></tr></thead>
      <tbody>
        {offers.length === 0 && <tr><th scope="row" className="muted">nothing on offer this week</th><td />{q && <td />}<td /></tr>}
        {offers.map((o, n) => {
          const out = o.inReach ? '' : maxPrice !== undefined && landed(o) > maxPrice ? 'over max' : 'under min Q', left = o.left === null ? null : each ? o.left / each : o.left;
          return (
            <tr key={n} className={each ? (o === first ? 'sel' : '') : out ? '' : 'sel'} style={out ? { opacity: 0.5 } : undefined}>
              <th scope="row">{sellerOf(o)}{o.city !== undefined && <span className="muted"> · {cityOf(v, o.city)}</span>}{each && o === first && <span className="good"> · buys this first</span>}{out && <span className="bad"> · {out}</span>}</th>
              <td>{o.kind === 'import' ? 'open' : left === null ? '–' : qty(left)}</td>{q && <td>{count(o.quality)}</td>}
              <td>{each ? usd(landed(o) * each) : price(landed(o))}{each ? <span className="muted" style={{ display: 'block', fontSize: 10 }}>{price(landed(o))} a unit</span> : o.freight > 0 && <span className="muted" style={{ display: 'block', fontSize: 10 }}>{price(o.unit)} + {price(o.freight)} frt</span>}</td>
            </tr>
          );
        })}
        {!each && offers.length > 0 && <tr className="b"><th scope="row">In reach at {maxPrice === undefined ? 'any price' : price(maxPrice)}</th><td>{ok.length} of {offers.length}</td>{q && <td>{ok.length ? `≥${count(Math.min(...ok.map((o) => o.quality)))}` : '–'}</td>}<td>{ok.length ? `from ${price(Math.min(...ok.map(landed)))}` : '–'}</td></tr>}
      </tbody>
    </table></div>
  );
}
export const inStock = (v: PlayerView, id: string): string => (storable(id) ? qty(goodsOf(v, id)?.stock?.qty ?? 0) : 'n/a');
