/** Changing what a building makes: the product first, then how. One window, as in the sandbox (`src/app/ChangeProduct.tsx`), with the server's figures. */
import { useState } from 'react';
import { list, moneyRows, row } from '../consequences.ts';
import { pct, usd } from '../format.ts';
import { preview } from '../preview.ts';
import type { OrderArgs, PlayerView, PreviewArgs } from '../types.ts';
import { ActionWindow, Items, Window, creditOf, following, useAsk, usePriced } from '../window.tsx';
import { CHOOSE, ChangeHead, Outcome, ProductList, Ways, cashNeeded, confirmLabel } from '../../switching/parts.tsx';
import type { Route } from '../../switching/parts.tsx';
import { productOf } from './look.ts';
import type { Site } from './look.ts';

type Product = PreviewArgs['switchPreview']['product'];
interface Props { v: PlayerView; f: Site; onClose: () => void }
const show = { usd: (c: number) => usd(c), pct: (x: number) => pct(x) }, TITLE = 'Change product';

export function ChangeProduct(p: Props) {
  const [to, setTo] = useState<Product | null>(null);
  return to ? <How key={to} {...p} to={to} back={() => setTo(null)} /> : <Which {...p} pick={setTo} />;
}
function Which({ f, onClose, pick }: Props & { pick: (to: Product) => void }) {
  const o = useAsk(preview('switchOptions', { id: f.id }));
  return (
    <Window title={TITLE} cue={`L${f.level}`} onClose={onClose}>
      {o.figures ? <ProductList type={o.figures.buildingType} now={productOf(f.recipe)} groups={o.figures.groups} pick={(id) => pick(id as Product)} />
        : o.error ? <p className="amber retry" role="alert">{o.error} <button className="btn" onClick={o.retry}>TRY AGAIN</button></p>
        : <p className={o.refusal ? 'amber' : 'sub'} role="status" style={{ margin: '10px 0' }}>{o.refusal ? `${o.refusal}.` : 'Working out what it could make…'}</p>}
    </Window>
  );
}
function How({ v, f, to, back, onClose }: Props & { to: Product; back: () => void }) {
  const [how, setHow] = useState<Route | null>(null), a = useAsk(preview('switchPreview', { id: f.id, product: to })), c = a.figures, way: Route | null = c?.sameSpecialization ? 'pay' : how;
  const args: OrderArgs['switchProduct'] = { id: f.id, product: to, ...(c && !c.sameSpecialization && how ? { route: how } : {}) }, p = usePriced('switchProduct', args, c && way ? cashNeeded(c, way) : null);
  return (
    <ActionWindow title={TITLE} cue={`L${f.level}`} onClose={onClose} answer={c && way ? following(a, p) : a} missing={c && !way ? CHOOSE : null} pay={{ ...p, rate: v.me.funding.rate }} label={confirmLabel(c, how, show)} order={{ name: 'switchProduct', args: { ...args, ...creditOf(p.pay) } }}>
      <ChangeHead from={productOf(f.recipe)} to={productOf(to)} back={back} />
      {c && <div className={a.current ? undefined : 'dim'}><Ways c={c} how={how} choose={setHow} show={show} /><Outcome c={c} to={productOf(to)} show={show} /></div>}
      {c && way && <Items items={list(row('Paid today', usd(cashNeeded(c, way)), { kind: 'b' }), ...moneyRows(p.figures, p.pay.need))} dim={p.figures !== null && !p.current} />}
    </ActionWindow>
  );
}
