/**
 * Changing what a building makes, as both apps draw it: the list of products, the two ways side by side, what comes of it, and the building while it is
 * closed. Like `src/help` this folder may import React and nothing else: the sandbox hands in what the engine says, the live app what the server sends.
 * Money is cents.
 */
import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';

export type Route = 'pay' | 'close';
export interface Option { product: string; name: string; ok: boolean; reason: string | null }
export interface Group { specialization: string; name: string; /** The one the building is in. */ current: boolean; products: readonly Option[] }
type Figure = number | null;
/** `lab`: what it costs a week. A lab sells nothing, so it has no return of its own. */
interface Week { afterTax: Figure; roic: Figure; lab?: { cost: Figure } }
export interface Change {
  sameSpecialization: boolean; level: { from: number; to: number }; topUp: Figure; land: { units: Figure; cost: Figure; rentPerWeek: Figure };
  pay: { charge: Figure; machineSet: Figure; cashNeeded: Figure }; close: { weeks: number; cost: Figure; cashNeeded: Figure };
  lost: { features: readonly { name: string }[]; notes: readonly string[] }; /** As it runs this week. */ before: Week;
  /** The present product and the new one, both judged at prices that last, so that only these two are set against each other. */ like: Week; after: Week;
}
export interface Show { usd: (cents: number) => string; /** A part of 1, with one decimal. */ pct: (x: number) => string }

const weeks = (n: number): string => `${n} week${n === 1 ? '' : 's'}`, units = (n: number): string => `${n.toLocaleString('en-US', { maximumFractionDigits: 1 })} unit${n === 1 ? '' : 's'}`;
const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : text + '.');
/** What is paid as the change is ordered. */
export const cashNeeded = (c: Change, route: Route): number => (route === 'pay' ? c.pay.cashNeeded : c.close.cashNeeded) ?? 0;
/** The words of the button. */
export function confirmLabel(c: Change | null, how: Route | null, { usd }: Show): string {
  if (!c || (!c.sameSpecialization && !how)) return 'CONFIRM';
  const cash = cashNeeded(c, how ?? 'pay'), price = cash > 0 ? ` · ${usd(cash)}` : '';
  return (c.sameSpecialization ? 'CHANGE PRODUCT' : how === 'pay' ? 'PAY TOOLING' : `CLOSE ${weeks(c.close.weeks).toUpperCase()}`) + price;
}
export const CHOOSE = 'Choose how to change it.';

// --- the first step -------------------------------------------------------------------------
/**
 * Every other product this building could make. A specialization that holds one product is called after it, so such a product is not listed twice
 * but stands with the others of its kind.
 */
export function ProductList({ type, now, groups, pick }: { /** The building type, and what the building makes now. */ type: string; now: string; groups: readonly Group[]; pick: (product: string) => void }) {
  const alone = (g: Group): boolean => !g.current && g.products.length === 1 && g.products[0].name === g.name, singles = groups.filter(alone).flatMap((g) => g.products);
  // What keeps the building out of every other specialization, such as a dedicated line, is said once above the list and not under each product.
  const others = groups.filter((g) => !g.current).flatMap((g) => g.products), shared = others.length > 1 && others.every((p) => p.reason === others[0].reason) ? others[0].reason : null;
  const rows = (products: readonly Option[]): ReactNode => products.map((p) => (
    <button type="button" key={p.product} className="sw-pick" disabled={!p.ok} onClick={() => pick(p.product)}><span>{p.name}{p.reason !== null && p.reason !== shared && <small>{sentence(p.reason)}</small>}</span>{p.ok && <i aria-hidden="true">›</i>}</button>
  ));
  return (
    <div data-help="switch-products">
      <p className="sub" style={{ margin: '8px 0 2px' }}>Building type: <b>{type}</b>. It makes {now} now.{groups.length > 0 && ' Choose what it should make instead.'}</p>
      {shared !== null && <p className="amber" role="status" style={{ margin: '8px 0' }}>{sentence(shared)}</p>}
      {groups.filter((g) => !alone(g)).map((g) => <div key={g.specialization}><div className="grp split">{g.current ? 'Same specialization' : 'Specialization'}: {g.name}<span>{g.current ? 'free, from next week' : 'pay or close'}</span></div>{rows(g.products)}</div>)}
      {singles.length > 0 && <div><div className="grp split">Other specializations<span>pay or close</span></div>{rows(singles)}</div>}
      <p className="muted" style={{ margin: '10px 0', fontSize: 12 }}>{groups.length ? 'A building can only change to products of its own building type. For any other product, sell it and build a new one.' : 'No other product is made in this building type. To make something else, sell the building and build a new one.'}</p>
    </div>
  );
}

/**
 * On the build window: the specialization of what the new building would make, what else belongs to it, and which of that the company makes.
 * Nothing for a product that stands alone, or while the tree has not come.
 */
export function SpecializationNote({ product, makes, tree }: { product: string; /** What the company's buildings make. */ makes: readonly string[]; tree: readonly TypeEntry[] }) {
  const all = tree.flatMap((t) => t.specializations), own = all.find((x) => x.products.some((p) => p.product === product));
  const kin = own ? all.filter((x) => x.specialization === own.specialization).flatMap((x) => x.products).filter((p) => p.product !== product) : [];
  if (!own || !kin.length) return null;
  const ours = makes.includes(product) ? [] : kin.filter((p) => makes.includes(p.product)).map((p) => p.name);
  return <p className="sub" data-help="build-specialization" style={{ margin: '0 0 8px' }}>Specialization: <b>{own.name}</b>, with {listed(kin.map((p) => p.name))}.{ours.length > 0 && ` We already make ${listed(ours)}, so this is less of a load to run than a product of another specialization in a new type of building.`}</p>;
}
const listed = (names: readonly string[]): string => (names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);

// --- the second step ------------------------------------------------------------------------
type CardLine = [label: string, value: string, note?: string];
function Card({ title, lines, on, tap }: { title: string; lines: CardLine[]; on: boolean; tap?: () => void }) {
  return (
    <button type="button" className={'sw-way' + (on ? ' on' : '')} role="radio" aria-checked={on} onClick={tap}>
      <b><i aria-hidden="true" />{title}</b>
      {lines.map(([label, value, note]) => <span key={label}><small>{label}</small><em>{value}</em>{note && <small>{note}</small>}</span>)}
    </button>
  );
}
/** From which product to which, with the way back to the list. */
export const ChangeHead = ({ from, to, back }: { from: string; to: string; back: () => void }) => <div className="sw-head"><b>{from} → <span className="amber">{to}</span></b><button type="button" className="btn" onClick={back}>OTHER PRODUCT</button></div>;
/** The two ways as equals, or the one there is inside a specialization. */
export function Ways({ c, how, choose, show: { usd, pct } }: { c: Change; how: Route | null; choose: (r: Route) => void; show: Show }) {
  const time = weeks(c.close.weeks), share = c.pay.charge && c.pay.machineSet ? `${pct(c.pay.charge / c.pay.machineSet).replace('.0', '')} of a new machine set` : undefined, cash = (r: Route): CardLine => ['Cash needed today', usd(cashNeeded(c, r))];
  return (
    <div className={'sw-ways' + (c.sameSpecialization ? ' one' : '')} role="radiogroup" aria-label="How to change it">
      {c.sameSpecialization ? <Card title="Free, from next week" on lines={[['Cost of the change', usd(0), 'same specialization'], ['Time closed', 'None'], cash('pay')]} />
        : <><Card title="Pay tooling" on={how === 'pay'} tap={() => choose('pay')} lines={[['Cost', usd(c.pay.charge ?? 0), share], ['Time closed', 'None'], cash('pay')]} />
          <Card title={`Close ${time}`} on={how === 'close'} tap={() => choose('close')} lines={[['Cost', usd(c.close.cost ?? 0), 'profit given up and wages paid while closed'], ['Time closed', time], cash('close')]} /></>}
    </div>
  );
}
const Line = ({ label, children }: { label: string; children: ReactNode }) => <div className="ln"><span>{label}</span><span>{children}</span></div>;
/** What holds for either way: its level, works and land to pay for, what is lost, and what it is expected to earn. */
export function Outcome({ c, to, show: { usd, pct } }: { c: Change; /** The new product. */ to: string; show: Show }) {
  const { level: l, land } = c, lost = [...c.lost.features.map((f) => `${f.name}, an upgrade that does not fit ${to}`), ...c.lost.notes], tone = (a: Figure, b: Figure): string => ((b ?? 0) < (a ?? 0) ? 'bad' : 'good');
  const ret = (w: Week): Figure => (w.lab ? null : w.roic), earns = (w: Week): string => (w.lab ? `costs ${say(w.lab.cost, usd)}` : say(w.afterTax, usd)), lab = !!(c.like.lab || c.after.lab);
  const say = (x: Figure, text: (n: number) => string): string => (x === null ? '–' : text(x));
  const week = (label: string, a: Figure, b: Figure, text: (n: number) => string): ReactNode => <Line label={label}>{say(a, text)} now, <b className={tone(a, b)}>{say(b, text)}</b> after</Line>;
  const season = !lab && c.before.roic !== null && c.like.roic !== null && Math.abs(c.before.roic - c.like.roic) >= 0.02 - 1e-9;
  return (
    <>
      {l.to < l.from ? <div className="note sw-level"><b>Comes out at level {l.to}, down from {l.from}.</b> The building keeps what it is worth, and a level costs more for {to}.</div>
        : <Line label="Level">{l.to > l.from ? `comes out at ${l.to}, up from ${l.from}` : `stays ${l.to}`}</Line>}
      {(c.topUp ?? 0) > 0 && <Line label="Building work"><b className="amber">{usd(c.topUp!)}</b></Line>}
      {(land.cost ?? 0) > 0 && <Line label={`More land, ${units(land.units ?? 0)}`}><b className="amber">{usd(land.cost!)}</b></Line>}
      {(land.rentPerWeek ?? 0) > 0 && <Line label={`Rent for more land, ${units(land.units ?? 0)}`}><b className="amber">{usd(land.rentPerWeek!)} a week</b></Line>}
      <div className={lost.length ? 'note sw-lost' : 'sw-lost'} data-help="switch-lost"><b>What changes and what is lost</b>{lost.length ? <ul>{lost.map((x) => <li key={x}>{sentence(x)}</li>)}</ul> : <span> Nothing. The machines stay.</span>}</div>
      {lab ? <div data-help="switch-return">
        <Line label="Expected return, a year">{say(ret(c.like), pct)} now, <b>{say(ret(c.after), pct)}</b> after</Line>
        <Line label="Profit after tax, a week">{earns(c.like)} now, <b>{earns(c.after)}</b> after</Line>
        <p className="muted" style={{ margin: '6px 0 10px', fontSize: 11.5 }}>At full use and with all its machines. A lab sells nothing. It adds to what the company knows of the product you choose on its page.</p></div>
      : <div data-help="switch-return">{week('Expected return, a year', c.like.roic, c.after.roic, pct)}
        {season && <p className="muted" style={{ margin: '4px 0', fontSize: 11.5 }}>This week it earns {pct(c.before.roic!)}, at this season's price.</p>}
        {week('Profit after tax, a week', c.like.afterTax, c.after.afterTax, usd)}
        <p className="muted" style={{ margin: '6px 0 10px', fontSize: 11.5 }}>At full use and with all its machines.</p></div>}
    </>
  );
}

// --- while it is closed ---------------------------------------------------------------------
export const retoolText = (to: string, left: number): string => `Retooling to ${to}, ${left} wk left`;
/** At the head of the building's page. */
export const RetoolBanner = ({ to, left, level }: { to: string; left: number; /** The level it reopens at, where that is another than now. */ level?: number }) => <div className="banner retool"><span><b className="amber">{retoolText(to, left)}.</b> It makes nothing until then. The crew stays on full pay and the building reopens by itself{level !== undefined && `, at level ${level}`}.</span></div>;
/** Beside controls that are off meanwhile. */
export const RetoolOff = ({ to, left }: { to: string; left: number }) => <p className="amber sw-off" role="status">{retoolText(to, left)}. Staffing, pay, automation, upgrades, expanding and changing the product are off until it reopens.</p>;

// --- the build list ---------------------------------------------------------------------------
/** A building type and the products made in it. */
export interface TypeEntry { type: string; name: string; specializations: readonly { specialization: string; name: string; products: readonly { product: string; name: string }[] }[] }
/**
 * The rows of a list by building type. Inside a type they keep the order they came in, and a type stands where its first row did, so a list that puts
 * the best return first still does. Products the tree does not know, or all of them while it has not come, stand without a heading.
 */
export function byType<R>(rows: readonly R[], product: (r: R) => string, tree: readonly TypeEntry[]): { type: string; name: string; rows: R[] }[] {
  const of = new Map(tree.flatMap((t) => t.specializations.flatMap((x) => x.products.map((p) => [p.product, t] as const)))), groups = new Map<string, { type: string; name: string; rows: R[] }>();
  for (const r of rows) {
    const t = of.get(product(r)), key = t?.type ?? '';
    if (!groups.has(key)) groups.set(key, { type: key, name: t?.name ?? '', rows: [] });
    groups.get(key)!.rows.push(r);
  }
  return [...groups.values()];
}
/**
 * What a search leaves of the list. Every word has to stand somewhere in the name of the building type or in what `names` gives for the row, so the name
 * of a type brings all of its products. Case and accents do not count.
 */
export function searched<G extends { name: string; rows: readonly unknown[] }>(groups: readonly G[], query: string, names: (r: G['rows'][number]) => readonly string[]): G[] {
  const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase(), words = plain(query).split(/\s+/).filter(Boolean);
  if (!words.length) return [...groups];
  return groups.map((g) => ({ ...g, rows: g.rows.filter((r) => { const text = plain([g.name, ...names(r)].join('\n')); return words.every((w) => text.includes(w)); }) })).filter((g) => g.rows.length > 0);
}
const flip = (all: readonly string[], one: string): string[] => (all.includes(one) ? all.filter((x) => x !== one) : [...all, one]);
/** Which building types show their products. `kept` are those the player opened, which the app remembers. A search opens all it finds and leaves `kept` alone. */
export function useTypes(kept: readonly string[], keep: (open: string[]) => void, first = '') {
  const [query, setQuery] = useState(first), [shut, setShut] = useState<readonly string[]>([]), seeking = query.trim() !== '';
  return {
    query, seeking, ask: (q: string): void => { setQuery(q); setShut([]); },
    isOpen: (type: string): boolean => type === '' || (seeking ? !shut.includes(type) : kept.includes(type)),
    toggle: (type: string): void => (seeking ? setShut(flip(shut, type)) : keep(flip(kept, type))),
  };
}
/** The lowest or the highest of the figures there are. */
export const lowest = (xs: readonly Figure[]): Figure => xs.reduce<Figure>((a, x) => (x === null || (a !== null && a <= x) ? a : x), null);
export const highest = (xs: readonly Figure[]): Figure => xs.reduce<Figure>((a, x) => (x === null || (a !== null && a >= x) ? a : x), null);
/** The line of a building type in a list of four columns, which opens and closes it. Nothing for rows without a type. */
export const TypeRow = ({ name, n, open, toggle, capex, roi, tone, faded }: { name: string; n: number; open: boolean; toggle: () => void; /** The lowest among its products. */ capex: string; /** The best among them. */ roi: string; tone?: string; /** None of them can be paid for. */ faded: boolean }) => (name ? (
  <tr className={'grp-row' + (open ? ' open' : '')} onClick={toggle}>
    <th scope="rowgroup" colSpan={2} style={faded ? { opacity: 0.5 } : undefined}><button type="button" aria-expanded={open}><svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={open ? 'M6 9l6 6 6-6' : 'M9 6l6 6-6 6'} /></svg><span>{name}<i>{n} product{n === 1 ? '' : 's'}</i></span></button></th>
    <td style={faded ? { opacity: 0.5 } : undefined}>{capex}<i>lowest</i></td><td className={tone} style={faded ? { opacity: 0.5 } : undefined}>{roi}<i>best</i></td>
  </tr>
) : null);

/** Said in place of the list when a search finds nothing. */
export const NothingFound = ({ query, narrowed }: { query: string; /** Only one industry is shown. */ narrowed: boolean }) => <p className="sub pad" role="status" style={{ overflowWrap: 'anywhere' }}>Nothing matches “{query.trim()}”.{narrowed && ' Only one industry is shown. ALL searches every one.'}</p>;
/**
 * The search, held at the lower edge of the page while the list moves behind it. It has to be the last thing in `.body`, where it takes room of its own, so
 * it never hides the last row. Most phones lay their keyboard over the page: the app is then made as high as what is left, so that the search and what
 * it finds stand above the keys.
 */
export function ListSearch({ query, ask }: { query: string; ask: (q: string) => void }) {
  const box = useRef<HTMLDivElement>(null), field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const seen = window.visualViewport, app = box.current?.closest<HTMLElement>('.app');
    if (!seen || !app) return;
    let small = false;
    const free = (): void => { small = false; app.style.height = ''; app.style.top = ''; };
    // It goes back once the keys are gone, not when the field is left: a tap on a row leaves it, and the row may not move from under the finger.
    const fit = (): void => {
      const keys = seen.scale < 1.05 && window.innerHeight - seen.height > 120;
      if (keys && (small || document.activeElement === field.current)) { small = true; app.style.height = `${seen.height}px`; app.style.top = `${seen.offsetTop}px`; } else if (small) free();
    };
    seen.addEventListener('resize', fit); seen.addEventListener('scroll', fit);
    return () => { seen.removeEventListener('resize', fit); seen.removeEventListener('scroll', fit); free(); };
  }, []);
  // What is found starts at the top of the page, or as near to it as the page is long.
  useEffect(() => {
    const body = box.current?.closest('.body'), list = body?.querySelector('.tw');
    if (query.trim() && body && list) body.scrollTop += list.getBoundingClientRect().top - body.getBoundingClientRect().top;
  }, [query]);
  return (
    <div className="find" role="search" data-help="build-search" ref={box}>
      <input ref={field} className="inp" type="text" inputMode="search" enterKeyHint="search" autoComplete="off" autoCapitalize="off" autoCorrect="off" spellCheck={false} maxLength={40} aria-label="Find a product or building" placeholder="Find a product or building" value={query}
        onChange={(e) => ask(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); else if (e.key === 'Escape' && query) ask(''); }} />
      {query !== '' && <button type="button" className="icon-btn" aria-label="Clear the search" onClick={() => { ask(''); field.current?.focus(); }}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg></button>}
    </div>
  );
}
