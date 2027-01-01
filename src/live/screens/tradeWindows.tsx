/** The founder's own trades in shares and bonds, which the server carries out at once. Controls and words as in the sandbox (`src/app/MeScreens.tsx`). */
import { useState } from 'react';
import { rules } from '../catalog.ts';
import { bondTradeLines, bondTradeStrip, shareLines, shareStrip } from '../consequences.ts';
import { clean, manyShares, pct, shares, usd } from '../format.ts';
import { emptyRefusal, mostDollars, niceStep, preview, sharesOf } from '../preview.ts';
import type { Side } from '../preview.ts';
import type { PlayerView } from '../types.ts';
import { Choice, Ln, Strip } from '../ui.tsx';
import { ActionWindow, Items, ShareStepper, Stepper, dollarText as dollars, following, useAsk, useFunded } from '../window.tsx';

const SIDES: [Side, string][] = [['buy', 'BUY'], ['sell', 'SELL']];
interface Base { v: PlayerView; start: Side; onClose: () => void }
/** An order for a company's shares. When the server says it goes past half, the takeover is listed with it. */
export function ShareOrder({ v, company: key, start, onClose }: Base & { company: string }) {
  const [side, setSide] = useState<Side>(start), [typed, setTyped] = useState<number | null>(null), [by, setBy] = useState<'shares' | 'money'>('shares'), [amount, setAmount] = useState(1000);
  const row = v.securities.shares.find((x) => x.company?.id === key), buy = side === 'buy', f = v.me.funding, cap = rules()?.shares.ownershipCap ?? v.me.founder.investing.ownershipCap, perWeek = rules()?.shares.buyPerWeek;
  const base = useAsk(preview('shareOrder', { key, n: 1, side })), b = base.figures, money = by === 'money', topDollars = b && mostDollars(b, side), whole = side === 'sell' && amount === topDollars;
  const found = useAsk(money && amount > 0 && !whole ? preview('sharesFor', { key, cents: amount * 100, side }) : null), n = sharesOf(by, side, b, typed, amount, found.current ? found.figures?.shares ?? null : null), step = niceStep(Math.max(b?.most ?? 0, 1));
  // A takeover is paid by the company: from cash, then the credit line, then a loan of its own.
  const p = useFunded((credit) => (n === null ? 'soon' : n > 0 ? preview('shareOrder', { key, n, side, credit }) : null), (x) => ({ funds: x.takeover, loan: x.takeover?.loan }), money), x = p.figures, t = x?.takeover ?? null;
  // An order that would stop at half is sent for the shares it does buy.
  const sent = x?.stopped && x.trades > 0 ? x.trades : n;
  const first = money && !whole && amount > 0 ? following(base, found) : base;
  if (!row) return null;
  const runBy = key === v.me.company.id ? 'you' : v.companies.find((c) => c.id === key)?.kind === 'computer' ? 'computer' : 'a player';
  return (
    <ActionWindow title={`${row.company?.name ?? 'A company'} · shares`} cue="trades at once" atOnce onClose={onClose} answer={following(first, p)} pay={{ ...p, rate: f.rate }} strip={<Strip cells={shareStrip(x, row, runBy)} />}
      missing={base.current && n !== null ? emptyRefusal(n, b?.most ?? 0, money ? 'Enter a larger amount.' : 'Enter a number of shares.', base.refusal && `${base.refusal}.`) : null} label={t ? 'BUY AND TAKE OVER' : `${buy ? 'BUY' : 'SELL'} ${sent === null ? 'SHARES' : manyShares(sent).toUpperCase()}`}
      order={buy ? { name: 'buyShares', args: { key, n: sent ?? 0, ...(x?.crossesControl ? { confirmTakeover: true } : {}), ...(p.pay.credit > 0 ? { credit: p.pay.credit } : {}) } } : { name: 'sellShares', args: { key, n: n ?? 0 } }}>
      <Choice label="Side" value={side} set={(to) => { setSide(to); setTyped(null); }} options={SIDES} />
      <Choice label="Order by" value={by} set={setBy} options={[['shares', 'BY SHARES'], ['money', 'BY AMOUNT']]} />
      {money ? <Stepper label={buy ? 'Spend, at most' : 'Raise, at most'} note={n === null ? '…' : `that ${buy ? 'buys' : 'sells'} ${manyShares(n)}`} value={amount} set={setAmount} step={niceStep(Math.max(amount, 1000))} most={topDollars} show={dollars} />
        : <ShareStepper label={buy ? 'Shares to buy' : 'Shares to sell'} note={!b ? '–' : buy ? `${shares(b.weekLeft)} left this week${perWeek === undefined ? '' : ` (${clean(pct(perWeek))})`}` : `you hold ${shares(b.held)}`} off={!b} value={n ?? 0} set={setTyped} step={step} max={b ? (buy ? b.weekLeft : b.held) : 0} most={b?.most ?? null} />}
      {buy && b && b.capRoom !== null && <Ln label={`Left for you under the ${pct(cap, 0)} limit`}>{b.capRoom > 0 ? manyShares(b.capRoom) : 'none'}</Ln>}
      <Items items={shareLines(x, side, { name: v.me.company.name, funding: f })} dim={x !== null && !p.current} />
    </ActionWindow>
  );
}
export function BondOrder({ v, id, start, onClose }: Base & { id: number }) {
  const [side, setSide] = useState<Side>(start), [typed, setTyped] = useState<number | null>(null), b = v.securities.bonds.find((x) => x.id === id), buy = side === 'buy', mine = v.me.founder.investing.bonds.find((x) => x.id === id)?.mine ?? 0;
  const base = useAsk(preview('bondOrder', { id, face: rules()?.bonds.lot ?? 1000_00, side })), q = base.figures, lot = (q?.lot ?? 1000_00) / 100, n = typed ?? (q ? Math.min(q.most / 100, 10 * lot) : 0), face = n * 100, p = useAsk(!q ? 'soon' : n > 0 ? preview('bondOrder', { id, face, side }) : null), x = p.figures;
  if (!b) return null;
  return (
    <ActionWindow title={`${b.issuer?.name ?? 'A company'} · bond`} cue="trades at once" atOnce onClose={onClose} answer={following(base, p)} missing={base.current ? emptyRefusal(n, q?.most ?? 0, 'Enter an amount.', base.refusal && `${base.refusal}.`) : null} strip={<Strip cells={bondTradeStrip(x, b)} />}
      label={`${buy ? 'BUY' : 'SELL'} ${usd(face)} BOND`} order={{ name: buy ? 'buyBond' : 'sellBond', args: { id, face } }}>
      <Choice label="Side" value={side} set={(to) => { setSide(to); setTyped(null); }} options={SIDES} />
      <Stepper label="Amount of the loan" note={`steps of ${dollars(lot)}`} off={!q} value={n} set={setTyped} step={lot} max={((buy ? b.onOffer : mine) ?? 0) / 100} most={q ? q.most / 100 : null} show={dollars} />
      <Items items={bondTradeLines(x, side, b)} dim={x !== null && !p.current} />
    </ActionWindow>
  );
}
