/** What our stores and services hold of each good, and how much they sell: OPS > STOCK, and on the page of such a building its own part of it. */
import { useState } from 'react';
import { RECIPES, isLab } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { GameState, StockRow } from '../engine/index.ts';
import { RiskTable, SalesBars, Suggested, TargetTable, WORDS, exactly, mostText, stepFor, targetText } from '../stock/parts.tsx';
import type { Target } from '../stock/parts.tsx';
import { Choice, Ln, ShareStepper, Window, money } from './kit.tsx';
import type { Act } from './kit.tsx';
import { onClearance } from './Stores.tsx';

const nameOf = (id: string): string => RECIPES[id as ProductId].name, NAMES = { user: (id: string): string => (isLab(id as ProductId) ? RECIPES[id as ProductId].facilityName : nameOf(id)), good: nameOf };
export const toTargets = (): void => document.getElementById('stock-targets')?.scrollIntoView({ block: 'start' });

/** `only`: the part of one building type, for its own page. `first`: a store and its good, C3:F15, whose window is open. */
export function StockTargets({ s, act, only, first }: { s: GameState; act: Act; only?: ProductId; first?: string }) {
  const [open, setOpen] = useState(first ?? null);
  if (!s.facilities.some((f) => E.holdsByTarget(f.recipe) && (!only || f.recipe === only))) return null;
  const view = E.stockView(s), auto = view.auto && view.autoAllowed, rows = only ? view.rows.filter((r) => r.user === only) : view.rows, row = rows.find((r) => `${r.user}:${r.good}` === open);
  return (
    <>
      <div className="sec" id="stock-targets"><h2>Stock targets</h2><span>{auto ? 'set automatically' : only ? 'for all of this kind' : 'what stores and services hold'}</span></div>
      {!only && <div className="rows"><div className="ctl switch-row"><span><span className="t1">{WORDS.auto}</span><span className="t2">{view.autoAllowed ? WORDS.does : WORDS.closed}</span></span>
        <Choice label={WORDS.auto} value={auto ? 'on' : 'off'} set={(x) => act(E.setStockAuto(s, x === 'on'))} options={[['off', 'OFF', !view.autoAllowed], ['on', 'ON', !view.autoAllowed]]} /></div></div>}
      {rows.length === 0 ? <p className="sub pad">{WORDS.none}</p> : <TargetTable rows={rows} names={NAMES} auto={auto} mark={(r) => onClearance(s, r.good as ProductId, r.user)} open={(r) => setOpen(`${r.user}:${r.good}`)} alone={!!only} />}
      {!only && rows.length > 0 && <p className="sub pad">{auto ? WORDS.on : WORDS.hint}</p>}
      {row && <TargetWindow key={open} s={s} act={act} row={row} auto={auto} onClose={() => setOpen(null)} />}
    </>
  );
}
/** One target: the two numbers, what was sold, and what the numbers being typed would lead to. */
function TargetWindow({ s, act, row: r, auto, onClose }: { s: GameState; act: Act; row: StockRow; auto: boolean; onClose: () => void }) {
  const [typed, setTyped] = useState<Target>(r.target), t = auto ? r.suggestion : typed, set = (x: Partial<Target>) => setTyped({ ...typed, ...x }), def = RECIPES[r.good], step = stepFor(r);
  // Tried on the targets alone, which is all that the order changes.
  const refusal = auto ? null : E.setStockTarget({ ...s, stockTargets: { ...s.stockTargets } }, r.user, r.good, t);
  return (
    <Window title={`Stock target · ${def.name}`} onClose={onClose} confirm={auto ? undefined : { label: 'SET TARGET', refusal, run: () => { const no = E.setStockTarget(s, r.user, r.good, t); act(no); if (no === null) onClose(); } }}>
      <p className="sub" style={{ fontSize: 12, margin: '8px 0 6px' }}>{nameOf(r.user)} · counted by the {def.unitLabel} · on hand {exactly(r.onHand)}</p>
      {auto ? <><Ln kind="b" label="Target">{targetText(t, exactly)}</Ln><p className="sub" style={{ fontSize: 12.5, margin: '8px 0 0' }}>{WORDS.by}</p></> : <>
        <ShareStepper label={WORDS.min} value={t.min} set={(min) => set({ min })} step={step} max={r.most} />
        <ShareStepper label={WORDS.max} note={mostText(r)} value={t.max} set={(max) => set({ max })} step={step} max={r.most} />
        <Suggested row={r} value={t} use={setTyped} />
      </>}
      <SalesBars row={r} />
      {refusal === null && <RiskTable risk={E.stockRisk(s, r.user, r.good, t.min, t.max)} money={money} verb={r.kind === 'shelf' ? 'sales' : 'use'} />}
    </Window>
  );
}
