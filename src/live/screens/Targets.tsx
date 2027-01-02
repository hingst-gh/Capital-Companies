/** What our stores and services hold of each good, and how much they sell: OPS > STOCK, and on the page of such a building its own part of it. */
import { useState } from 'react';
import { unitOf } from '../catalog.ts';
import { SettingsNote, Switch } from '../controls.tsx';
import { useTap } from '../desktop.ts';
import { money } from '../format.ts';
import { preview } from '../preview.ts';
import { SETTINGS, chosen } from '../setting.ts';
import type { PlayerView } from '../types.ts';
import { RiskTable, SalesBars, Suggested, TargetTable, WORDS, exactly, mostText, stepFor, targetText } from '../../stock/parts.tsx';
import type { Row, Target } from '../../stock/parts.tsx';
import { Ln, Sec } from '../ui.tsx';
import { ActionWindow, ShareStepper, Window, useAsk } from '../window.tsx';
import { onClearance, productOf, userName } from './look.ts';

type Held = PlayerView['me']['stock']['rows'][number];
const NAMES = { user: userName, good: productOf };
/** Whether the next week begins by setting every target, with the change that waits. */
const byItself = (v: PlayerView): boolean => v.me.stock.autoAllowed && chosen(v, SETTINGS.stockAuto()) === true;
const targetOf = (v: PlayerView, r: Row): Target => chosen(v, SETTINGS.stockTarget(r.user, r.good)) ?? r.target;
export const toTargets = (): void => document.getElementById('stock-targets')?.scrollIntoView({ block: 'start' });

export const hasTargets = (v: PlayerView, only?: string): boolean => v.me.buying.some((b) => b.stockBy === 'targets' && (!only || b.building === only));

/** `only`: the part of one building type, for its own page. `first`: a store and its good, C3:F15, whose window is open. */
export function StockTargets({ v, only, chosen: first }: { v: PlayerView; only?: string; chosen?: string }) {
  const tap = useTap(), [open, setOpen] = useState(first ?? null), { stock } = v.me, auto = byItself(v), rows = only ? stock.rows.filter((r) => r.user === only) : stock.rows, row = rows.find((r) => `${r.user}:${r.good}` === open);
  if (!hasTargets(v, only)) return null;
  return (
    <>
      <div id="stock-targets"><Sec title="Stock targets" right={auto ? 'set automatically' : only ? 'for all of this kind' : 'what stores and services hold'} /></div>
      {!only && <><SettingsNote /><div className="rows"><Switch v={v} of={SETTINGS.stockAuto()} name={WORDS.auto} idle={!stock.autoAllowed} get={(x) => x && stock.autoAllowed} notes={[stock.autoAllowed ? WORDS.does : WORDS.closed]} /></div></>}
      {rows.length === 0 ? <p className="sub pad">{WORDS.none}</p> : <TargetTable rows={rows} names={NAMES} to={(r) => targetOf(v, r)} auto={auto} mark={(r) => onClearance(v, r.good, r.user)} open={(r) => setOpen(`${r.user}:${r.good}`)} alone={!!only} />}
      {!only && rows.length > 0 && <p className="sub pad">{auto ? WORDS.on : WORDS.hint.replace('Tap', tap)}</p>}
      {row && <TargetWindow key={open} v={v} row={row} auto={auto} onClose={() => setOpen(null)} />}
    </>
  );
}
/** One target: the two numbers, what was sold, and what the numbers being typed would lead to. */
function TargetWindow({ v, row: r, auto, onClose }: { v: PlayerView; row: Held; auto: boolean; onClose: () => void }) {
  const waiting = targetOf(v, r), [typed, setTyped] = useState(waiting), t = auto ? r.suggestion : typed, set = (x: Partial<Target>) => setTyped({ ...typed, ...x });
  const p = useAsk(preview('stockTarget', { user: r.user, good: r.good, ...t })), same = t.min === r.target.min && t.max === r.target.max;
  // Until the server answers, the figures of the target in force stand for it, and for no other.
  const risk = (p.figures as { risk?: Row['risk'] } | null)?.risk ?? (same && p.refusal === null ? r.risk : null), step = stepFor(r), unit = unitOf(r.good);
  const head = { title: `Stock target · ${productOf(r.good)}`, onClose };
  const rest = <>
    <SalesBars row={r} />
    {risk && <RiskTable risk={risk} money={money} verb={r.kind === 'shelf' ? 'sales' : 'use'} dim={!p.current && !same} />}
  </>;
  const place = <p className="sub" style={{ fontSize: 12, margin: '8px 0 6px' }}>{userName(r.user)} · counted by the {unit} · on hand {exactly(r.onHand)}</p>;
  if (auto) return <Window {...head}>{place}<Ln kind="b" label="Target">{targetText(t, exactly)}</Ln><p className="sub" style={{ fontSize: 12.5, margin: '8px 0 0' }}>{WORDS.by}</p>{rest}</Window>;
  return (
    <ActionWindow {...head} label="SET TARGET" answer={p} order={{ name: 'setStockTarget', args: { user: r.user, good: r.good, ...t } }}>
      {place}
      <ShareStepper label={WORDS.min} value={t.min} set={(min) => set({ min })} step={step} max={r.most} />
      <ShareStepper label={WORDS.max} note={mostText(r)} value={t.max} set={(max) => set({ max })} step={step} max={r.most} />
      {(waiting.min !== r.target.min || waiting.max !== r.target.max) && <Ln label="In force this week">{targetText(r.target, exactly)}</Ln>}
      <Suggested row={r} value={t} use={setTyped} />
      {rest}
    </ActionWindow>
  );
}
