/**
 * Research, as both apps draw it: the product a lab works on, how far the company has come with it, and the list of all it has researched. Like
 * `src/switching` this folder may import React and nothing else: the sandbox hands in what the engine says, the live app what the server sends.
 * It knows the player's own research, and of others only the licences they offer to everybody. Nothing here may say where others stand or who will lead.
 */
import type { ReactNode } from 'react';

/** A finished week: our research quality after it, and our part of all research done on the product that week. Both in points of 100. */
export interface PastWeek { tick: number; own: number; share: number }
/** Our research on one product, as of the last finished week. */
export interface Known { quality: number | null; share: number | null; history: readonly PastWeek[] }
export interface OptionGroup { name: string; products: readonly string[] }

/** Under the switch for a building's premium inputs: which they are, what they take for a unit now, and what they did last week where it used them. Money comes written out. */
export const premiumNotes = (names: readonly string[], perUnit: string, last: { points: number | null; cost: string; covered: number | null } | null): string[] => [
  `optional: ${names.join(' and ')} · they lift the quality`, `about ${perUnit} a unit at today's bids`,
  ...(last ? [`last week +${(last.points ?? 0).toFixed(1)} quality for ${last.cost} · ${(last.covered ?? 0) >= 0.995 ? 'all units' : `${Math.round((last.covered ?? 0) * 100)}% of what it takes`}`] : []),
];
/** What a lab adds in a week, in points: small steps keep two decimals. `part` is a part of 1. */
export const added = (part: number | null | undefined): string => { const n = (part ?? 0) * 100; return part == null ? '–' : `+${n.toFixed(n >= 9.95 ? 0 : n >= 0.995 ? 1 : 2)}`; };
/** What the company makes comes first, then everything else by building type. What the tree does not know, or all of it while it has not come, stands under one heading. */
export function optionGroups(all: readonly string[], makes: readonly string[], tree: readonly { name: string; specializations: readonly { products: readonly { product: string }[] }[] }[], name: (id: string) => string): OptionGroup[] {
  const left = new Set(all), take = (ids: readonly string[]): string[] => [...new Set(ids)].filter((id) => left.delete(id)).sort((a, b) => name(a).localeCompare(name(b), 'en'));
  const ours = take(makes), types = tree.map((t) => ({ name: t.name, products: take(t.specializations.flatMap((x) => x.products.map((p) => p.product))) })).sort((a, b) => a.name.localeCompare(b.name, 'en'));
  return [{ name: 'We make', products: ours }, ...types, { name: types.some((t) => t.products.length) ? 'Other' : 'All products', products: take(all) }].filter((g) => g.products.length > 0);
}

/** The product a lab works on. The phone's own list opens, which can hold many names. Beside each product we hold research on stands how much. */
export function ProductPicker({ groups, value, pick, name, quality, none, off, waits }: { groups: readonly OptionGroup[]; value: string | null; pick: (id: string | null) => void; name: (id: string) => string; quality: (id: string) => number; /** What it says while no product is chosen. */ none: string; off?: boolean; waits?: boolean }) {
  return (
    <select className={'inp' + (waits ? ' amber' : '')} aria-label="Product to research" value={value ?? ''} disabled={off} onChange={(e) => pick(e.target.value || null)}>
      <option value="">{none}</option>
      {groups.map((g) => <optgroup key={g.name} label={g.name}>{g.products.map((id) => <option key={id} value={id}>{name(id)}{quality(id) > 0 ? ` · ours ${quality(id)}` : ''}</option>)}</optgroup>)}
    </select>
  );
}

// --- how it went ----------------------------------------------------------------------------
/** One line of the past. The scale follows the figures, and is never so close that one point looks like a leap. */
function Trend({ label, said, data, color }: { label: string; said: string; data: readonly number[]; color: string }) {
  const min = Math.min(...data), max = Math.max(...data), room = Math.max(0, 10 - (max - min)) / 2, lo = Math.max(0, Math.min(90, min - room)), span = Math.max(10, max - lo);
  return (
    <div>
      <span className="lbl">{label}</span>
      <svg viewBox="0 0 100 28" preserveAspectRatio="none" role="img" aria-label={said}><polyline points={data.map((v, i) => `${((i / (data.length - 1)) * 100).toFixed(1)},${(26 - ((v - lo) / span) * 24).toFixed(1)}`).join(' ')} fill="none" stroke={color} strokeWidth="1.5" vectorEffect="non-scaling-stroke" /></svg>
      <span className="ends"><i>{data[0]}</i><i>{data[data.length - 1]}</i></span>
    </div>
  );
}
/** The weeks behind the two figures, oldest first. Nothing until there are two of them. */
export function ResearchPast({ weeks }: { weeks: readonly PastWeek[] }) {
  if (weeks.length < 2) return null;
  const own = weeks.map((w) => w.own), share = weeks.map((w) => w.share), last = weeks.length - 1, over = `last ${weeks.length} weeks`, short = `${weeks.length} wk`;
  return (
    <div className="rs-past" data-help="research-past">
      <Trend label={`Research · ${short}`} said={`Our research over the ${over}: from ${own[0]} to ${own[last]} of 100`} data={own} color={own[last] >= own[0] ? 'var(--good)' : 'var(--bad)'} />
      <Trend label={`Our share % · ${short}`} said={`Our share of all research on it over the ${over}: from ${share[0]}% to ${share[last]}%`} data={share} color="var(--sub)" />
    </div>
  );
}
/** What stands under "Research" on the page of a building that makes the product. `part`: the part of its quality that research is, in words. */
export const qualityNotes = (x: Known, part: string): string[] => [`our research on this product · ${part} of its quality`, (x.quality ?? 0) > 0 || (x.share ?? 0) > 0 ? `${x.share ?? 0}% of all research on it last week was ours` : 'we have none, so this part of its quality counts as zero'];

// --- a lab ----------------------------------------------------------------------------------
/** What a lab's page says of its product: where we stand, what the lab adds and how it went. Nothing but a line while it has no product. */
export function LabResearch({ product, known, perWeek }: { /** Its name. */ product: string | null; known: Known | null; /** As a part of 1, at full work. */ perWeek: number | null }) {
  if (product === null) return <p className="pad amber" role="status" style={{ margin: 0, fontSize: 12.5 }}>This lab has no product to research yet. Its crew is paid all the same.</p>;
  return (
    <div data-help="research-figures">
      <div className="kpis rs-three">{[['Our research', `${known?.quality ?? 0}`, 'of 100'], ['It adds', added(perWeek), 'a week'], ['Our share', `${known?.share ?? 0}%`, 'last week']].map(([label, value, sub]) => <div className="kpi" key={label}><span className="lbl">{label}</span><b>{value}</b><i>{sub}</i></div>)}</div>
      {known && <ResearchPast weeks={known.history} />}
      <p className="pad muted" style={{ margin: 0, fontSize: 11.5 }}>100 is the most advanced active company. Each time it advances, all others slip back a little. What the lab adds is for a week of full work. Our share is our part of all research done on {product} in the realm.</p>
    </div>
  );
}

// --- the list of the company ----------------------------------------------------------------
export interface Held { product: string; name: string; quality: number; share: number; labs: readonly { id: number; name: string }[] }
/** Everything the company has researched or is researching, the most advanced first. A line opens the first lab that works on it. */
export function ResearchList({ rows, open }: { rows: readonly Held[]; open: (lab: number) => void }): ReactNode {
  if (!rows.length) return null;
  return (
    <div className="tw" data-help="research-list"><table className="t">
      <thead><tr><th scope="col">Product</th><th scope="col">Research</th><th scope="col">Share, wk</th><th scope="col">Labs</th></tr></thead>
      <tbody>{[...rows].sort((a, b) => b.quality - a.quality || b.share - a.share || (a.name < b.name ? -1 : 1)).map((r) => {
        const go = r.labs.length ? () => open(r.labs[0].id) : undefined;
        return <tr key={r.product} className={go && 'tap'} tabIndex={go && 0} onClick={go} onKeyDown={go && ((e) => { if (e.key === 'Enter') go(); })}>
          <th scope="row">{r.name}<span className="tag muted" style={{ display: 'block' }}>{r.labs.length ? r.labs.map((l) => l.name).join(', ') : 'no lab works on it'}</span></th><td>{r.quality}</td><td>{r.share}%</td><td>{r.labs.length}</td></tr>;
      })}</tbody>
    </table></div>
  );
}

// --- licences -------------------------------------------------------------------------------
/** How each app writes money, a price and a number of units, which come in cents and thousandths. */
export interface Writes { money: (cents: number) => string; price: (cents: number) => string; units: (milli: number) => string }
type N = number | null;
/** Why nobody used a license of ours last week (`whyNoTaker` in the engine), and why we used none (`whyNoLicence`), in words. */
const NO_TAKER = {
  noWork: 'nobody could license it last week: no lab of ours worked on it', notOffered: 'nobody could license it last week: no offer of ours was in force', noResearch: 'nobody could license it last week: our research on it still stands at 0',
  notTaken: 'no maker used our offer last week: it may be over what they pay, or no better than what they have',
} as const;
const NO_LICENSE = {
  noLimit: 'no highest royalty of ours was in force, and without one we use our own', noOffer: 'no other company offers a license on it', ended: 'no company offers a license on it any more', noBetter: 'no offer is better than our own research',
  tooLow: 'no offer reaches our lowest research quality', tooDear: 'every offer that is good enough is over our highest royalty', notMade: 'we made none of it last week', ready: 'an offer is within our limits now, and is used as far as it reaches and our money lasts',
} as const;
/** What we offer of our research on one product, or could. Money in cents, units in thousandths. */
export interface Offered { /** Null when somebody used it last week. */ why: keyof typeof NO_TAKER | null; coverage: N; /** Whether a lab worked on it last week. */ ready: boolean; lastWeek: { coverage: N; used: N; units: N; income: N } | null; total: { units: N; income: N } }
/** The small text under the royalty we ask. */
export const offeredNotes = (x: Offered, quality: number, w: Writes): string[] => [
  `a unit, from anyone who makes it with our research of ${quality}`,
  ...(x.ready ? [] : ['no lab of ours worked on it last week, so there is nothing to offer']),
  ...(x.lastWeek ? [`last week ${w.units(x.lastWeek.units ?? 0)} licensed for ${w.money(x.lastWeek.income ?? 0)}`] : []),
];
/** On a lab's page: what the licences on its product brought, and how much of what our labs can cover was used. */
export function LicenceFigures({ x, write: w }: { x: Offered; write: Writes }) {
  const l = x.lastWeek;
  return (
    <div data-help="licence-figures">
      <div className="kpis rs-three">{[['Covered', w.money(l?.used ?? 0), `of ${w.money((l ? l.coverage : x.coverage) ?? 0)}`], ['Licensed', w.units(l?.units ?? 0), 'units last week'], ['Royalties', w.money(l?.income ?? 0), 'last week']].map(([label, value, sub]) => <div className="kpi" key={label}><span className="lbl">{label}</span><b>{value}</b><i>{sub}</i></div>)}</div>
      {x.why && <p className="pad muted" role="status" data-help="licence-why" style={{ margin: 0, fontSize: 11.5 }}>{NO_TAKER[x.why][0].toUpperCase() + NO_TAKER[x.why].slice(1)}.</p>}
      <p className="pad muted" style={{ margin: 0, fontSize: 11.5 }}>{(x.total.units ?? 0) > 0 && `In all, ${w.units(x.total.units ?? 0)} units and ${w.money(x.total.income ?? 0)}. `}What we can cover is counted in the value of what others make with our research, and grows with the work of our labs on it. A license changes nobody's research.</p>
    </div>
  );
}
/** An offer as everybody sees it. `name` is null once the company is gone. */
export interface OpenOffer { name: string | null; quality: N; royalty: N }
/** What a maker did about licences on a product. `quality`: the research that went into last week's goods. */
export interface Taken { /** Null when a license was used last week. */ why: keyof typeof NO_LICENSE | null; /** The last week in which one was used, and everything since the company began. */ last: { tick: number; units: N; paid: N } | null; total: { units: N; paid: N }; quality: N; made: N; units: N; paid: N; from: readonly (OpenOffer & { units: N; paid: N })[] }
const who = (x: OpenOffer): string => x.name ?? 'a company that is gone';
/** The small text beside the research quality that was used. */
export function usedNotes(x: Taken, w: Writes): string[] {
  const all = x.last ? [`in all ${w.units(x.total.units ?? 0)} units made under licenses, for ${w.money(x.total.paid ?? 0)}`] : [];
  if (!x.units) return [`owned · no license was used last week${x.why ? `: ${NO_LICENSE[x.why]}` : ''}`, ...(x.last ? [`last used in week ${x.last.tick}: ${w.units(x.last.units ?? 0)} units for ${w.money(x.last.paid ?? 0)}`] : []), ...all];
  return [x.units >= (x.made ?? 0) ? `licensed · all ${w.units(x.units)} made last week` : `licensed in part · ${w.units(x.units)} of ${w.units(x.made ?? 0)} made last week, the rest with our own`,
    `royalties ${w.money(x.paid ?? 0)}: ${x.from.map((f) => `${w.units(f.units ?? 0)} from ${who(f)} at ${w.price(f.royalty ?? 0)}`).join(', ')}`, ...all];
}
/** The licences others offer on the product, the best first, and how each stands to our limits. */
export function LicenceOffers({ offers, own, most, least, write: w }: { offers: readonly OpenOffer[]; /** Our own research quality. */ own: number; /** Our highest royalty and lowest quality, with what waits. */ most: N; least: N; write: Writes }) {
  const stands = (o: OpenOffer): [string, boolean] => ((o.quality ?? 0) <= own ? ['no better than ours', false] : most === null ? ['we have set no highest royalty', false] : (o.royalty ?? 0) > most ? ['over our highest royalty', false] : (o.quality ?? 0) < (least ?? 0) ? ['under our lowest quality', false] : ['within our limits', true]);
  if (!offers.length) return <p className="pad muted" data-help="licence-offers" style={{ margin: 0, fontSize: 12 }}>No other company offers a license on this product now.</p>;
  return (
    <div className="tw" data-help="licence-offers"><table className="t">
      <thead><tr><th scope="col">License from</th><th scope="col">Research</th><th scope="col">Royalty</th></tr></thead>
      <tbody>{offers.map((o, n) => { const [text, ok] = stands(o); return <tr key={n}><th scope="row">{who(o)}<span className={'tag ' + (ok ? 'good' : 'muted')} style={{ display: 'block' }}>{text}</span></th><td>{o.quality}</td><td>{w.price(o.royalty ?? 0)}</td></tr>; })}</tbody>
    </table></div>
  );
}
