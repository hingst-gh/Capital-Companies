/**
 * The executives, as both apps draw them: the six seats, what one of them brings, and what one level more or less would change. Like `src/stock`
 * this folder may import React and nothing else: the sandbox hands in what the engine says, the live app what the server sends. Money is cents.
 */
import type { ReactNode } from 'react';

export type Role = 'COO' | 'CHRO' | 'CPO' | 'CMO' | 'CFO' | 'CTO';
export type EffectId = 'machineWear' | 'soilWear' | 'searchCost' | 'crewSkill' | 'freight' | 'advertising' | 'customerGrowth' | 'borrowSpread' | 'buyback' | 'shareDiscount' | 'buyoutPremium' | 'labResearch' | 'labCoverage';
type Span = 'workforce' | 'footprint' | 'vertical';
export interface Seat {
  role: Role; title: string; level: number; pay: number; nextPay: number; lessPay: number; fee: number; severance: number; wait: number;
  lift: { span: Span; now: number; next: number; less: number } | null;
  effects: readonly { id: EffectId; now: number; soon: number; next: number; less: number }[];
}
/** What one level more or less changes. */
export interface Plan { cost: number; cash: number; cashAfter: number; payBefore: number; payAfter: number; load: number; capBefore: number; capAfter: number; adminBefore: number | null; adminAfter: number | null }
/** How the app around it writes money and parts of 1. */
export interface Show { usd: (cents: number) => string; money: (cents: number) => string; pct: (part: number, digits?: number, sign?: boolean) => string }

// --- words ----------------------------------------------------------------------------------
/** What each executive looks after, in a few words. The things that run by themselves are theirs. */
export const LOOKS_AFTER: Record<Role, string> = {
  COO: 'buildings, upkeep, soil and deposits', CHRO: 'crews and their pay', CPO: 'buying, stock and freight', CMO: 'prices, marketing and customers', CFO: 'tax, debt and shares', CTO: 'labs and licenses',
};
/** What an effect does, and whether its figure goes up or down with it. */
export const EFFECT: Record<EffectId, { text: string; sign: 1 | -1; note?: string }> = {
  machineWear: { text: 'Wear of machines', sign: -1 }, soilWear: { text: 'Wear of farm soil', sign: -1 }, searchCost: { text: 'Cost of looking for deposits', sign: -1, note: 'not how much is found' },
  crewSkill: { text: 'Work that crews get done', sign: 1 }, freight: { text: 'Freight on what you buy and move', sign: -1, note: 'not which offer is picked' },
  advertising: { text: 'Effect of marketing money', sign: 1 }, customerGrowth: { text: 'Pace of new customers at services', sign: 1, note: 'until a place is full' },
  borrowSpread: { text: 'Interest above the base rate', sign: -1 }, buyback: { text: 'Pull of a buyback premium', sign: 1 }, shareDiscount: { text: 'Discount on new shares', sign: -1 },
  buyoutPremium: { text: 'Premium paid in a takeover', sign: -1, note: 'less if their CFO is better' }, labResearch: { text: 'Research of your labs', sign: 1 }, labCoverage: { text: 'Output your licenses cover', sign: 1 },
};
const SPAN: Record<Span, string> = { workforce: 'Cap for people', footprint: 'Cap for buildings', vertical: 'Cap for different products' };
export const WORDS = {
  hint: 'Each executive can be raised one level a day, on its own. A level costs more than the one before it, and so does its pay. All of them leave when the company closes.',
  clerk: 'A clerk fills this seat for nothing. Everything that runs by itself runs as well with a clerk.',
  raise: 'A higher cap counts as soon as the level does. All else begins with the week after.',
  lower: 'Severance is owed for the pay that ends. What cash does not cover becomes an overdraft. All that the level brought ends at once.',
  reset: 'Lost for good when the company is closed or taken over.',
} as const;
export const levelText = (level: number): string => (level === 0 ? 'clerk' : `level ${level}`);
const weeks = (n: number): string => `${n} week${n === 1 ? '' : 's'}`;

// --- the six seats --------------------------------------------------------------------------
/** `waiting`: the level ordered for a seat that waits for the week, where orders wait. */
export function TeamTable({ seats, show, cash, open, waiting = () => null }: { seats: readonly Seat[]; show: Show; cash: number; open: (role: Role) => void; waiting?: (role: Role) => number | null }) {
  return (
    <div className="tw"><table className="t targets team">
      <thead><tr><th scope="col">Executive</th><th scope="col">Level</th><th scope="col">Pay a wk</th><th scope="col">Next level</th></tr></thead>
      <tbody>{seats.map((r) => {
        const next = waiting(r.role), go = () => open(r.role), ready = next === null && r.wait === 0;
        return (
          <tr key={r.role} className="tap" tabIndex={0} aria-label={`${r.title}, ${levelText(r.level)}`} onClick={go} onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } }}>
            <th scope="row">{r.role}<span className="tag muted">{LOOKS_AFTER[r.role]}</span></th>
            <td className={next !== null ? 'amber' : r.level === 0 ? 'muted' : ''}>{next ?? (r.level || 'clerk')}{next !== null && <small>now {r.level}</small>}</td>
            <td className={r.pay ? '' : 'muted'}>{r.pay ? show.money(r.pay) : '–'}</td>
            <td className={ready && r.fee <= cash ? 'amber' : 'muted'}>{show.money(r.fee)}<small>{next !== null ? 'ordered' : r.wait > 0 ? `in ${weeks(r.wait)}` : r.fee > cash ? 'short of cash' : 'open'}</small></td>
          </tr>
        );
      })}</tbody>
    </table></div>
  );
}

// --- one of them ----------------------------------------------------------------------------
/** What the seat brings this week, and with one level more (`up`) or less. */
export function SeatTable({ seat: r, up, show }: { seat: Seat; up: boolean; show: Show }) {
  const tone = up ? 'good' : 'bad', then = up ? 'next' : 'less';
  const signed = (id: EffectId, x: number): string => (x === 0 ? '–' : show.pct(EFFECT[id].sign * x, 1, true));
  return (
    <div className="tw"><table className="t team-one">
      <thead><tr><th scope="col">What it changes</th><th scope="col">Now</th><th scope="col">{up ? `Level ${r.level + 1}` : r.level === 1 ? 'Clerk' : `Level ${r.level - 1}`}</th></tr></thead>
      <tbody>
        {r.lift && <tr><th scope="row">{SPAN[r.lift.span]}</th><td>{r.lift.now ? show.pct(r.lift.now, 1, true) : '–'}</td><td className={tone}>{r.lift[then] ? show.pct(r.lift[then], 1, true) : '–'}</td></tr>}
        {r.effects.map((x) => (
          <tr key={x.id}><th scope="row">{EFFECT[x.id].text}{EFFECT[x.id].note && <span className="tag muted">{EFFECT[x.id].note}</span>}</th>
            <td>{signed(x.id, x.now)}{x.soon !== x.now && <small>{signed(x.id, x.soon)} next week</small>}</td><td className={tone}>{signed(x.id, x[then])}</td></tr>
        ))}
        <tr><th scope="row">Pay a week<span className="tag muted">follows the wages of the company</span></th><td>{r.pay ? show.usd(r.pay) : '–'}</td><td>{up ? show.usd(r.nextPay) : r.lessPay ? show.usd(r.lessPay) : '–'}</td></tr>
      </tbody>
    </table></div>
  );
}
/** What the company looks like before and after. `line` draws one row in the way of the app. */
export function PlanLines({ plan: p, up, show, line }: { plan: Plan; up: boolean; show: Show; line: (label: string, value: ReactNode, tone?: string) => ReactNode }) {
  const to = (a: string, b: string): string => (a === b ? a : `${a} → ${b}`), one = (x: number): string => x.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }), part = (cap: number): string => (cap > 0 ? show.pct(p.load / cap) : '–');
  const less = (p.adminAfter ?? 0) < (p.adminBefore ?? 0) ? 'good' : (p.adminAfter ?? 0) > (p.adminBefore ?? 0) ? 'bad' : undefined;
  return (
    <div className="team-plan">
      {line(up ? 'Recruiting fee' : 'Severance', show.usd(p.cost))}
      {line('Company cash', to(show.usd(p.cash), show.usd(p.cashAfter)), p.cashAfter < 0 ? 'bad' : undefined)}
      {line('Pay of all executives, a week', to(show.usd(p.payBefore), show.usd(p.payAfter)))}
      {line('Complexity cap', to(one(p.capBefore), one(p.capAfter)), p.capAfter > p.capBefore ? 'good' : p.capAfter < p.capBefore ? 'bad' : undefined)}
      {line('Load, of the cap', to(part(p.capBefore), part(p.capAfter)), p.load > p.capAfter ? 'bad' : undefined)}
      {p.adminBefore !== null && p.adminAfter !== null && line('Overhead a week', to(show.usd(p.adminBefore), show.usd(p.adminAfter)), less)}
    </div>
  );
}
