/** On a desktop, beside the P&L of the Brief: our buildings, and the goods we sell and buy at the prices of now. Everything is in the player's view. */
import { bare, pct } from './format.ts';
import { unitPrice } from './figures.tsx';
import { condition, failing, isStore, loses, marketOf, periodLabel, productOf, running, siteName } from './screens/look.ts';
import type { PlayerView } from './types.ts';
import { Sec, opens } from './ui.tsx';

/** How many rows of each there is room for. */
const SITES = 12, GOODS = 8;
export interface Good { id: string; market: number | null; /** Against the week before. */ week: number | null; ours: string }
/** What we make, then what our buildings buy, the dearest purchases of last week first. A store has no price of its own. */
export function ourGoods(v: PlayerView): Good[] {
  const { facilities, buying, products } = v.me, made = [...new Set(facilities.map((f) => f.recipe))].filter((id) => !isStore(id) && products[id]), limits = new Map<string, number>();
  // Two kinds of building may buy the same thing within limits of their own. The higher one is the most we pay, and without a limit there is none.
  for (const { inputs } of buying) for (const { product: id, maxPrice } of inputs) if (!made.includes(id) && products[id]) limits.set(id, Math.max(limits.get(id) ?? 0, maxPrice ?? Infinity));
  const spent = (id: string): number => { const g = products[id], w = g.lastWeek; return w ? (w.bought + w.imported) * (g.bid ?? 0) : 0; };
  const row = (id: string, ours: string): Good => { const m = marketOf(v, id), before = (m?.history ?? []).filter((x) => x !== null).at(-2); return { id, market: m?.price ?? null, week: m?.price != null && before ? m.price / before - 1 : null, ours }; };
  return [
    ...made.map((id) => row(id, products[id].settings.sell ? `ask ${unitPrice(products[id].price)}` : 'not sold')),
    ...[...limits].sort(([a], [b]) => spent(b) - spent(a)).map(([id, max]) => row(id, max < Infinity ? `max ${unitPrice(max)}` : `bid ${unitPrice(products[id].bid)}`)),
  ];
}
const More = ({ n, where }: { n: number; where: string }) => (n > 0 ? <p className="pad muted" style={{ margin: 0, fontSize: 11.5 }}>and {n} more under {where}</p> : null);

export function BriefTables({ v, openSite }: { v: PlayerView; openSite: (id: number) => void }) {
  const { facilities } = v.me, goods = ourGoods(v), label = periodLabel(v, 'month'), all = facilities.reduce((a, f) => a + f.results.month.contribution, 0);
  return (
    <div>
      <Sec title="Our buildings" right={label === 'to date' ? 'contribution to date' : `contribution in ${label}`} />
      <div className="tw"><table className="t">
        <thead><tr><th scope="col" style={{ width: '46%' }}>Building</th><th scope="col">Util</th><th scope="col">Cond</th><th scope="col">Contrib</th></tr></thead>
        <tbody>
          {facilities.slice(0, SITES).map((f) => {
            const building = f.buildTicksLeft > 0, run = running(f), r = f.results.month;
            return (
              <tr key={f.id} className="tap" {...opens(() => openSite(f.id))}>
                <th scope="row" title={siteName(f)}>{siteName(f)}</th>
                <td className={run && f.lastUtil < 0.85 ? 'bad' : ''}>{building ? `${f.buildTicksLeft}w` : run ? pct(f.lastUtil, 0) : '—'}</td>
                <td className={failing(f) ? 'bad' : ''}>{building ? '—' : condition(f)}</td>
                <td className={loses(f, r.contribution) ? 'bad' : ''}>{!building && r.ticks ? bare(r.contribution) : '—'}</td>
              </tr>
            );
          })}
          <tr className="b"><th scope="row">{facilities.length} building{facilities.length === 1 ? '' : 's'}</th><td /><td /><td className={all < 0 ? 'bad' : ''}>{bare(all)}</td></tr>
        </tbody>
      </table></div>
      <More n={facilities.length - SITES} where="OPS" />
      {goods.length > 0 && <><Sec title="Our goods" right="on the OpsX now" />
        <div className="tw"><table className="t">
          <thead><tr><th scope="col" style={{ width: '40%' }}>Good</th><th scope="col">Market</th><th scope="col">Week</th><th scope="col">Our price</th></tr></thead>
          <tbody>{goods.slice(0, GOODS).map((g) => (
            <tr key={g.id}><th scope="row" title={productOf(g.id)}>{productOf(g.id)}</th><td>{unitPrice(g.market)}</td>
              <td className={g.week === null || Math.abs(g.week) < 0.0005 ? 'muted' : g.week > 0 ? 'good' : 'bad'}>{g.week === null ? '–' : pct(g.week, 1, true)}</td><td>{g.ours}</td></tr>
          ))}</tbody>
        </table></div>
        <More n={goods.length - GOODS} where="MKTS" /></>}
    </div>
  );
}
