/** Changing what a building makes: the product first, then how. One window, opened from the building's page. */
import { useMemo, useState } from 'react';
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { buildingTypeOf } from '../data/shells.ts';
import * as E from '../engine/index.ts';
import type { Facility, GameState } from '../engine/index.ts';
import { CHOOSE, ChangeHead, Outcome, ProductList, Ways, cashNeeded, confirmLabel } from '../switching/parts.tsx';
import type { Route } from '../switching/parts.tsx';
import { Ln, Note, To, Window, pct, usd, usePay } from './kit.tsx';
import type { Act } from './kit.tsx';

const show = { usd: (c: number) => usd(c), pct: (x: number) => pct(x) };
export function ChangeProduct({ s, f, act, onClose }: { s: GameState; f: Facility; act: Act; onClose: () => void }) {
  const [to, setTo] = useState<ProductId | null>(null), [how, setHow] = useState<Route | null>(null);
  // Worked out again when a week passes or cash moves while the window is open.
  const groups = useMemo(() => E.switchOptions(s, f.id), [s, s.tick, s.ledger.cash, f.recipe, f.retool]);
  const look = useMemo(() => (to ? E.switchPreview(s, f.id, to) : null), [s, s.tick, s.ledger.cash, f.recipe, f.retool, to]);
  const c = look?.ok ? look : null, way: Route | null = c?.sameSpecialization ? 'pay' : how, cost = c && way ? cashNeeded(c, way) : 0, pay = usePay(s, cost);
  const title = 'Change product', now = RECIPES[f.recipe].name, type = E.productTree().find((t) => t.type === buildingTypeOf(f.recipe))?.name ?? '';
  if (!to) return <Window title={title} cue={`L${f.level}`} onClose={onClose}><ProductList type={type} now={now} groups={groups} pick={(id) => { setTo(id as ProductId); setHow(null); }} /></Window>;
  const run = () => { const r = E.switchProduct(s, f.id, to, c?.sameSpecialization ? undefined : way ?? undefined, { credit: pay.credit }); act(r); if (r === null) onClose(); };
  return (
    <Window title={title} cue={`L${f.level}`} onClose={onClose} confirm={{ label: confirmLabel(c, how, show), refusal: !c ? '' : way ? null : CHOOSE, run, pay }}>
      <ChangeHead from={now} to={RECIPES[to].name} back={() => setTo(null)} />
      {look && !look.ok && <Note bad head="Not possible.">{look.reason}.</Note>}
      {c && <>
        <Ways c={c} how={how} choose={setHow} show={show} />
        <Outcome c={c} to={RECIPES[to].name} show={show} />
        <Ln label="Company cash"><To from={usd(s.ledger.cash)} to={usd(Math.max(0, s.ledger.cash - cost))} tone="amber" /></Ln>
      </>}
    </Window>
  );
}
