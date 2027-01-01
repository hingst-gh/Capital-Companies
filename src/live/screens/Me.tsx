/** The ME tab: what the founder owns, investing, skills and courses, and closing the company. Laid out as in the sandbox (`src/app/MeScreens.tsx`); nothing here can be done yet. */
import { useState } from 'react';
import type { ReactNode } from 'react';
import { briefName, fewShares, gradeTone, many, manyShares, money, one, partText, pct, price, rate, shares, short, timeLeft, usd } from '../format.ts';
import type { PlayerView } from '../types.ts';
import { Chev, Choice, Dock, ExecRead, Ln, Row, Screen, Setting, Strip, SubNav, Table, TightSec, To, useKept } from '../ui.tsx';
import type { Cell } from '../ui.tsx';
import type { OpenCompany as OpenFrom } from './Company.tsx';

/** Opens the page of a company. The sub-tab that it was opened from stands on the way back. */
type OpenCompany = (id: string) => void;
const TABS = ['WEALTH', 'INVEST', 'SKILLS', 'RESET'] as const;
export type MeTab = (typeof TABS)[number];
/** `start` and `chosen` are the sub-tab and the row that are open first. */
export function Me({ v, notes, start, chosen, openCompany: openFrom }: { v: PlayerView; notes: boolean; start?: MeTab; chosen?: string; openCompany?: OpenFrom }) {
  const [kept, keep] = useKept<MeTab>('me', 'WEALTH'), [first, setFirst] = useState(start), tab = first ?? kept, go = (t: MeTab) => { setFirst(undefined); keep(t); };
  const openCompany = openFrom && ((id: string) => openFrom(id, tab));
  return (
    <>
      {tab === 'WEALTH' && <Wealth v={v} chosen={chosen} notes={notes} openInvest={() => go('INVEST')} openCompany={openCompany} />}
      {tab === 'INVEST' && <Invest v={v} chosen={chosen} openCompany={openCompany} />}
      {tab === 'SKILLS' && <Skills v={v} chosen={chosen} />}
      {tab === 'RESET' && <Reset v={v} />}
      <SubNav tabs={TABS} value={tab} set={go} />
    </>
  );
}
const gainTone = (x: number | null): string => (x === null || x === 0 ? '' : x > 0 ? 'good' : 'bad');
const Grade = ({ name }: { name: string }) => <span className={'mono ' + gradeTone(name)} style={{ fontSize: 11 }}>{name}</span>;
/** The way in to a company's own page. Off where the screen was given no way to open it. */
const CompanyButton = ({ id, open }: { id: string; open?: OpenCompany }) => <button className="more way-in" disabled={!open} onClick={() => open?.(id)}>COMPANY FIGURES<Chev /></button>;
const Later = ({ children }: { children: ReactNode }) => <p className="muted" style={{ margin: '8px 0 0', fontSize: 12 }}>{children}</p>;

// --- wealth ---------------------------------------------------------------------------------
type WealthRow = PlayerView['me']['founder']['wealth']['rows'][number];
function Wealth({ v, notes, chosen, openInvest, openCompany }: { v: PlayerView; chosen?: string; notes: boolean; openInvest: () => void; openCompany?: OpenCompany }) {
  const w = v.me.founder.wealth, [sel, setSel] = useState(chosen ?? null), name = briefName(v.me.company.name), listed = w.ownStakeAt === 'market', idOf = (r: WealthRow): string => r.kind + r.id, row = w.rows.find((r) => idOf(r) === sel);
  const move = (id: string) => w.moves.find((m) => m.id === id), inject = move('inject'), dividend = move('dividend'), sell = move('sell'), own = w.rows.find((r) => r.kind === 'own');
  const sub = (r: WealthRow): string => r.kind === 'cash' ? 'ready to spend' : r.kind === 'own' ? (listed ? `${pct(r.part)} · book ${money(r.book ?? 0)}` : `${pct(r.part)} · at book value`)
    : r.kind === 'share' ? `${fewShares(r.units)} shares, ${partText(r.part)}` : `${usd(r.units)}, ${timeLeft(r.weeksLeft ?? null)} left`;
  const moved = (m: { most: number; ownCash: number }): Cell => (m.most <= 0 ? { text: '–' } : { text: money(m.ownCash, true), tone: gainTone(m.ownCash) });
  const read = `${w.cashShare > 0.5 ? 'Most of what you own is cash, which earns nothing.' : `${pct(own?.share ?? 0, 0)} of what you own is ${name}, so your wealth moves with it.`} ${w.income > 0 ? `Your holdings brought in ${money(w.income)} over the last year.` : 'Nothing you own has paid you in the last year.'}`;
  return (
    <Screen chosen={sel} strip={<Strip cells={[
      ['Net worth', money(w.total), listed ? 'at market' : 'at book'], ['Own cash', money(w.ownCash), w.total > 0 ? `${pct(w.cashShare)} of it` : 'to spend'],
      ['Income', money(w.income), 'a year'], ['Gain', money(w.gain, true), w.gainPct === null ? 'no holdings' : pct(w.gainPct, 1, true), gainTone(w.gainPct)],
    ]} />} dock={row && <HoldingPanel v={v} row={row} name={name} listed={listed} onClose={() => setSel(null)} openInvest={openInvest} openCompany={openCompany} />}>
      <TightSec title="What you own" right="at today's price" />
      <Table cols={[['Item', 39], ['Worth', 23], ['Share', 15], ['A year', 23]]}>
        {w.rows.map((r) => <Row key={idOf(r)} sel={sel === idOf(r)} tap={() => setSel(sel === idOf(r) ? null : idOf(r))} head={{ text: r.kind === 'own' ? `${name} stake` : r.name, sub: sub(r) }}
          cells={[money(r.worth), pct(r.share), r.kind === 'cash' ? '–' : { text: money(r.income), sub: r.yield === null ? undefined : pct(r.yield) }]} />)}
      </Table>
      <div className="low-rows"><Table low cols={[['', 39], ['', 23], ['', 15], ['', 23]]}>
        <Row bold head="Total" cells={[money(w.total), w.total > 0 ? '100.0%' : '–', money(w.income)]} />
        <Row head={{ text: 'Restart grant owed', tone: 'muted' }} cells={[w.grantOwed > 0 ? { text: money(w.grantOwed), tone: 'amber' } : 'none', '', '']} />
      </Table></div>
      <TightSec title="Move money across" right={`company cash ${money(w.companyCash)}`} />
      <Table cols={[['Action', 31], ['Most now', 23], ['Your cash', 27], ['You hold', 19]]}>
        {inject && <Row head={{ text: 'Put cash in', sub: w.entry.left > 0 ? `$${short(w.entry.left)} tax-free` : 'taxed on the way in' }} cells={[{ text: money(inject.most), sub: (inject.tax ?? 0) > 0 ? `tax $${short(inject.tax)}` : undefined, subTone: 'amber' }, moved(inject), pct(inject.partAfter)]} />}
        {dividend && <Row head={{ text: 'Pay a dividend', sub: dividend.outsidePart > 0 ? `${pct(dividend.outsidePart)} goes outside` : 'all of it is yours' }} cells={[money(dividend.most), moved(dividend), pct(dividend.partAfter)]} />}
        {sell && <Row head={{ text: 'Sell your shares', sub: listed ? 'and still keep control' : 'once it is public' }} cells={[fewShares(sell.most), moved(sell), pct(sell.partAfter)]} />}
      </Table>
      <p className="muted" style={{ margin: 0, padding: '6px 12px 8px', fontSize: 11.5 }}>Moving money comes with a later update.</p>
      {notes && <ExecRead role="CFO" text={read} />}
    </Screen>
  );
}
function HoldingPanel({ v, row, name, listed, onClose, openInvest, openCompany }: { v: PlayerView; row: WealthRow; name: string; listed: boolean; onClose: () => void; openInvest: () => void; openCompany?: OpenCompany }) {
  const s = v.me.funding.shares, mine = s.holders.find((h) => h.id === 'founder'), { wealth: w, investing: { held } } = v.me.founder;
  const lot = row.kind === 'share' ? held.shares.find((x) => x.key === row.id) : row.kind === 'bond' ? held.bonds.find((x) => String(x.id) === row.id) : undefined;
  return (
    <Dock title={row.kind === 'own' ? `${name} stake` : row.name} cue={`${pct(row.share)} of your wealth`} onClose={onClose} foot={row.kind !== 'own' && <button className="btn" onClick={openInvest}>OPEN INVEST</button>}>
      {(row.kind === 'share' || (row.kind === 'own' && listed)) && <CompanyButton id={row.id} open={openCompany} />}
      {row.kind === 'cash' && <><Ln label="Your own money, apart from the company's">{usd(row.worth)}</Ln><Ln label="Put into this company so far">{usd(w.entry.putIn)}</Ln><Ln kind="s" label="of that, tax on the way in">{usd(w.entry.paid)}</Ln><Ln label="May still go in tax-free">{usd(w.entry.left)}</Ln><Ln label="Dividends it paid you so far">{usd(w.dividendsHere)}</Ln></>}
      {row.kind === 'own' && <>
        <Ln label="You hold">{listed && mine ? `${shares(mine.shares)} of ${shares(s.total)} shares` : 'all of it'}</Ln>
        {listed && mine && <Ln label={`Worth at ${price(s.price)} a share`}>{usd(mine.worth)}</Ln>}
        <Ln label="Your part of its book value">{usd(row.book ?? null)}</Ln><Ln label="Dividends to you, last year">{usd(row.income)}</Ln>
      </>}
      {row.kind === 'share' && <><Ln label="You hold">{manyShares(row.units)}</Ln><Sale lot={lot} worth={row.worth} /><Ln label="Dividends to you, last year">{usd(row.income)}</Ln></>}
      {row.kind === 'bond' && <><Ln label="Lent">{usd(row.units)}</Ln><Sale lot={lot} worth={row.worth} /><Ln label={`Interest a year, paid back in ${timeLeft(row.weeksLeft ?? null)}`}>{usd(row.income)}</Ln></>}
    </Dock>
  );
}

/** What a holding cost, what it would sell for, and the gain. */
function Sale({ lot, worth }: { lot?: { cost: number; worth: number }; worth: number }) {
  if (!lot) return <Ln label="Would sell for">{usd(worth)}</Ln>;
  const gain = lot.worth - lot.cost;
  return <><Ln label="Cost you">{usd(lot.cost)}</Ln><Ln label="Would sell for">{usd(lot.worth)}</Ln><Ln label="Gain" tone={gainTone(gain)}>{usd(gain, true)}{lot.cost > 0 && ` · ${pct(gain / lot.cost, 1, true)}`}</Ln></>;
}

// --- investing ------------------------------------------------------------------------------
const FIRST = 7;
type Listed = PlayerView['securities']['shares'][number] & PlayerView['me']['founder']['investing']['companies'][number];
type Bond = PlayerView['securities']['bonds'][number] & { mine: number };
function Invest({ v, chosen, openCompany }: { v: PlayerView; chosen?: string; openCompany?: OpenCompany }) {
  const i = v.me.founder.investing, [list, setList] = useState<'all' | 'shares' | 'bonds'>('all'), [all, setAll] = useState(false), [allBonds, setAllBonds] = useState(false), [sel, setSel] = useState(chosen ?? null);
  // What everybody sees of a company or a bond, next to what this founder holds of it. Held first, and not the founder's own company.
  const companies = i.companies.flatMap((m): Listed[] => { const c = v.securities.shares.find((x) => x.company?.id === m.key); return c && m.key !== v.me.company.id ? [{ ...c, ...m }] : []; }).sort((a, b) => b.part - a.part);
  const bonds = i.bonds.flatMap((m): Bond[] => { const b = v.securities.bonds.find((x) => x.id === m.id); return b ? [{ ...b, mine: m.mine }] : []; }).sort((a, b) => b.mine - a.mine);
  const shown = list === 'all' && !all ? companies.slice(0, Math.max(FIRST, companies.filter((c) => c.mine > 0).length)) : companies, offers = list === 'all' && !allBonds ? bonds.slice(0, Math.max(FIRST, bonds.filter((b) => b.mine > 0).length)) : bonds, hidden = companies.length - shown.length, more = bonds.length - offers.length;
  const company = companies.find((c) => 's' + c.key === sel), bond = bonds.find((b) => 'b' + b.id === sel), pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null);
  return (
    <Screen chosen={sel} strip={<><Strip cells={[
      ['Own cash', money(i.ownCash), 'to invest'], ['Cost you', money(i.cost), many(i.holdings, 'holding')],
      ['Sells for', money(i.sellsFor), i.gainPct === null ? 'nothing yet' : pct(i.gainPct, 1, true), gainTone(i.gainPct)], ['Received', money(i.received), 'in all'],
    ]} /><div style={{ flex: 'none', padding: '6px 12px', borderBottom: '1px solid var(--line)' }}><Choice label="Show" value={list} set={(x) => { setList(x); close(); }} options={[['all', 'ALL'], ['shares', `SHARES ${companies.length}`], ['bonds', `BONDS ${bonds.length}`]]} /></div></>}
      dock={company ? <CompanyPanel v={v} c={company} onClose={close} openCompany={openCompany} /> : bond && <BondPanel v={v} b={bond} onClose={close} openCompany={openCompany} />}>
      {list !== 'bonds' && <>
        <TightSec title="OpsX · shares" right={`computer-run: own up to ${pct(i.ownershipCap, 0)}`} />
        {companies.length > 0 ? <Table cols={[['Company', 37], ['Price', 19], ['Year', 17], ['Pays', 12], ['Yours', 15]]}>
          {shown.map((c) => <Row key={c.key} sel={sel === 's' + c.key} tap={() => pick('s' + c.key)} head={{ text: <>{c.company?.name} <Grade name={c.rating} /></>, sub: c.mine > 0 ? `${fewShares(c.mine)} shares` : undefined }}
            cells={[c.worthless ? 'none' : price(c.price), c.yearChange === null ? '–' : { text: pct(c.yearChange, 1, true), tone: gainTone(c.yearChange) }, c.dividendYield === null ? '–' : pct(c.dividendYield), c.mine > 0 ? { text: partText(c.part), tone: 'amber' } : '–']} />)}
        </Table> : <div className="pad sub">No company has its shares on the market.</div>}
        {hidden > 0 && <button className="more" aria-expanded={false} onClick={() => setAll(true)}>{hidden} MORE COMPAN{hidden === 1 ? 'Y' : 'IES'}<Chev dir="d" /></button>}
        {list === 'all' && all && companies.length > FIRST && <button className="more" aria-expanded onClick={() => { setAll(false); close(); }}>SHOW FEWER COMPANIES<Chev dir="u" /></button>}
      </>}
      {list !== 'shares' && <>
        <TightSec title="OpsX · bonds on offer" right="price per $100" />
        {bonds.length > 0 ? <Table cols={[['Issuer', 39], ['Pays', 13], ['Left', 16], ['Price', 16], ['Yours', 16]]}>
          {offers.map((b) => <Row key={b.id} sel={sel === 'b' + b.id} tap={() => pick('b' + b.id)} head={{ text: <>{b.issuer?.name ?? 'A company'} <Grade name={b.rating} /></>, sub: `${money(b.onOffer)} on offer` }}
            cells={[pct(b.coupon), timeLeft(b.weeksLeft), '$' + one(b.price === null ? null : b.price / 100), b.mine > 0 ? { text: money(b.mine), tone: 'amber' } : '–']} />)}
        </Table> : <div className="pad sub">No company has bonds out right now. They sell them at the end of a quarter.</div>}
        {more > 0 && <button className="more" aria-expanded={false} onClick={() => setAllBonds(true)}>{more} MORE BOND{more === 1 ? '' : 'S'}<Chev dir="d" /></button>}
      </>}
    </Screen>
  );
}
const TRADES = <><button className="btn" disabled>BUY</button><button className="btn" disabled>SELL</button></>;
function CompanyPanel({ v, c, onClose, openCompany }: { v: PlayerView; c: Listed; onClose: () => void; openCompany?: OpenCompany }) {
  const mine = v.me.founder.investing.held.shares.find((x) => x.key === c.key), cap = v.me.founder.investing.ownershipCap;
  return (
    <Dock title={c.company?.name ?? 'A company'} cue={<>rated <Grade name={c.rating} /></>} onClose={onClose} foot={TRADES}>
      <CompanyButton id={c.key} open={openCompany} />
      <Ln label="Run by">{v.companies.find((x) => x.id === c.key)?.kind === 'human' ? 'another player' : 'the computer, no takeovers'}</Ln>
      {c.worthless && <Ln label="The whole company is worth">less than it owes</Ln>}
      <Ln label="You could buy, this week">{manyShares(c.canBuy)}</Ln>
      {c.capRoom !== null && <Ln label={`Left for you under the ${pct(cap, 0)} limit`}>{c.capRoom > 0 ? manyShares(c.capRoom) : 'none'}</Ln>}
      {mine ? <><Ln label={`Your ${manyShares(c.mine)} cost`}>{usd(mine.cost)}</Ln><Ln label="They would sell for" tone={gainTone(mine.worth - mine.cost)}>{usd(mine.worth)}</Ln></> : <Ln label="You hold">none</Ln>}
      <Later>Trading comes with the next update.</Later>
    </Dock>
  );
}
function BondPanel({ v, b, onClose, openCompany }: { v: PlayerView; b: Bond; onClose: () => void; openCompany?: OpenCompany }) {
  const mine = v.me.founder.investing.held.bonds.find((x) => x.id === b.id);
  return (
    <Dock title={`${b.issuer?.name ?? 'A company'} bond`} cue={<>rated <Grade name={b.rating} /></>} onClose={onClose} foot={TRADES}>
      {b.issuer && <CompanyButton id={b.issuer.id} open={openCompany} />}
      <Ln label="Yearly interest on each $100">{rate(b.coupon)}</Ln><Ln label="Earns a year, bought now and held to the end">{rate(b.yield)}</Ln>
      <Ln label="Paid back in">{timeLeft(b.weeksLeft)}</Ln><Ln label="On offer">{usd(b.onOffer)}</Ln>
      {mine ? <Ln label={`Your ${usd(b.mine)} cost · would sell for`}>{usd(mine.cost)} · <span className={gainTone(mine.worth - mine.cost)}>{usd(mine.worth)}</span></Ln> : <Ln label="You hold">none</Ln>}
      <Later>Trading comes with the next update.</Later>
    </Dock>
  );
}

// --- skills ---------------------------------------------------------------------------------
type SkillsView = PlayerView['me']['founder']['skills'];
type Industry = SkillsView['industries'][number];
type Course = Industry['offered'][number];
const SPAN_IDS = ['workforce', 'footprint', 'vertical'] as const;
const SPAN_LOAD = { workforce: 'Employees', footprint: 'buildings', vertical: 'different products' }, SPAN_SHORT = { workforce: 'Workforce', footprint: 'Footprint', vertical: 'Vertical' };
/** A bonus to learning speed, with a second decimal while it is too small for one. */
const bonus = (x: number | null): string => pct(x, x !== null && x > 0 && x < 0.001 ? 2 : 1, true);
function Skills({ v, chosen }: { v: PlayerView; chosen?: string }) {
  const k = v.me.founder.skills, [sel, setSel] = useState(chosen ?? null), pick = (id: string) => setSel(sel === id ? null : id), close = () => setSel(null);
  const over = k.ratio > 1, span = k.spans.find((x) => x.id === sel), industry = k.industries.find((x) => x.domain === sel);
  return (
    <Screen chosen={sel} strip={<><Strip cells={[
      ['Load', one(k.load), `of cap ${one(k.cap)}`], ['Load / cap', pct(k.ratio), over ? 'over the cap' : 'within cap', over ? 'amber' : ''],
      ['Learning', pct(k.learning), k.load > 0 ? 'of full rate' : 'nothing runs', k.learning >= 1 ? 'good' : ''], k.weeksHeld >= k.weeksNeeded ? ['Bonus', bonus(k.bonusNow), 'if closed', k.bonusNow > 0 ? 'good' : ''] : ['Bonus', `${k.weeksHeld} of ${k.weeksNeeded}`, 'weeks held'],
    ]} /><div style={{ flex: 'none', padding: '6px 12px 2px', borderBottom: '1px solid var(--line)' }}>
      <div role="img" aria-label={`Load ${one(k.load)} of cap ${one(k.cap)}; learning is fastest from ${pct(k.fullAt, 0)} of the cap`} style={{ position: 'relative', height: 6, borderRadius: 1, background: 'var(--line)' }}>
        <span style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: `${Math.min(1, k.ratio) * 100}%`, background: over ? 'var(--bad)' : 'var(--amber)' }} /><span style={{ position: 'absolute', left: `${Math.min(1, k.fullAt) * 100}%`, top: -3, bottom: -3, width: 2, background: 'var(--text)' }} /></div>
      <div className="mono muted" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, paddingTop: 3 }}><span>load {one(k.load)}</span><span>fastest from {pct(k.fullAt, 0)}, the mark</span><span>cap {one(k.cap)}</span></div>
    </div></>} dock={industry ? <CoursePanel v={v} x={industry} onClose={close} /> : span && (
      <Dock title={`${SPAN_SHORT[span.id]} · level ${one(span.level)}`} cue="kept across companies" onClose={close}>
        <Ln label={`Carries the load of ${SPAN_LOAD[span.id]}`}>{one(span.load)} · {pct(span.loadShare)}</Ln>
        <Ln label="Level when this company started">{one(span.level - span.growth)}</Ln><Ln label="Gained since" tone="good">+{one(span.growth)}</Ln>
        <Ln label="Learning speed, raised by closing a company">{pct(span.speed)}</Ln>
        <Ln label="Pace, slowed by its growth, now and if closed"><To from={pct(span.rest.paceNow, 0)} to={pct(span.rest.paceAfter, 0)} tone="good" /></Ln>
        <p className="sub" style={{ margin: '8px 0 0' }}>The higher the level, the more load your people can carry before work slows down. It grows fastest when this kind of load is a large part of the whole.</p>
      </Dock>
    )}>
      <TightSec title="Three spans" right={`level ${one(k.startLevel)} at the start`} />
      <Table cols={[['Span', 34], ['Level', 17], ['This run', 18], ['Speed', 14], ['Load', 17]]}>
        {k.spans.map((x) => <Row key={x.id} sel={sel === x.id} tap={() => pick(x.id)} head={{ text: SPAN_SHORT[x.id], sub: SPAN_LOAD[x.id] }} cells={[one(x.level), { text: `+${one(x.growth)}`, tone: x.growth >= 0.05 ? 'good' : '' }, pct(x.speed, 0), { text: one(x.load), sub: k.load > 0 ? pct(x.loadShare) : undefined }]} />)}
      </Table>
      <TightSec title="Studying now" right="one course at a time" />
      <Table cols={[['Course', 40], ['Done', 19], ['Left', 18], ['Levels', 23]]}>
        {k.study ? <Row tap={() => setSel(k.study!.domain)} head={{ text: k.study.name, sub: `in ${k.study.industry}` }} cells={[`${k.study.weeksDone} wk`, `${k.study.weeksLeft} wk`, k.study.levels > 0 ? { text: `+${one(k.study.levels)}`, tone: 'good' } : '–']} />
          : <Row head={{ text: 'Nothing', sub: 'courses are listed by industry' }} cells={['–', '–', '–']} />}
      </Table>
      <TightSec title="Industry experience" right="best known counts in full" />
      <Table cols={[['Industry', 37], ['Level', 16], ['Workforce', 22], ['Off load', 25]]}>
        {k.industries.map((x) => <Row key={x.domain} sel={sel === x.domain} tap={() => pick(x.domain)} head={{ text: x.name, sub: x.status, subTone: k.study?.domain === x.domain ? 'amber' : undefined }}
          cells={[one(x.level), pct(x.skill), x.relief > 0 ? { text: pct(-x.relief), tone: 'good' } : '–']} />)}
      </Table>
    </Screen>
  );
}
function CoursePanel({ v, x, onClose }: { v: PlayerView; x: Industry; onClose: () => void }) {
  const study = v.me.founder.skills.study, free = study?.weeksLeft ?? 0, licence = x.domain === 'FINANCIAL_SERVICES' ? x.offered.find((c) => c.levels === 0) : undefined;
  const state = (c: Course): Cell => c.state === 'held' ? { text: 'HELD', tone: 'good' } : c.state === 'studying' ? { text: `${free} WK`, tone: 'amber' } : c.state === 'closed' ? { text: 'CLOSED', tone: 'muted' } : free ? { text: `${free} WK`, tone: 'amber' } : { text: 'OPEN', tone: c.refusal ? 'muted' : 'amber' };
  const needs = (c: Course): string => (/needs the ([\w']+)/i.exec(c.reason ?? '')?.[1] ?? '').toLowerCase();
  const sub = (c: Course): string => c.state === 'held' ? 'finished' : c.state === 'studying' ? 'studying now' : c.state === 'closed' ? (needs(c) ? `needs the ${needs(c)}` : c.reason ?? '') : free ? 'after your current one' : c.refusal ? c.refusal.toLowerCase() : c.rounds ? `${many(c.rounds, 'round')} finished` : 'can start now';
  return (
    <Dock title={`${x.name} · level ${one(x.level)}`} cue={`own cash ${money(v.me.founder.wealth.ownCash)}`} onClose={onClose}>
      <Table cols={[['Course', 37], ['Cost', 19], ['Weeks', 14], ['Levels', 14], ['', 16]]}>
        {x.offered.map((c) => <Row key={c.level} head={{ text: c.name, sub: sub(c), subTone: c.state === 'open' && free ? 'amber' : undefined }} cells={[usd(c.cost), String(c.weeks), c.levels ? `+${one(c.levels)}` : '–', state(c)]} />)}
      </Table>
      {x.next && <><Ln label={`Workforce skill, after the ${x.next.name.toLowerCase()}`}><To from={pct(x.next.skillBefore)} to={pct(x.next.skillAfter)} tone="good" /></Ln>
        <Ln label={`Load taken off ${x.name}, after it`}><To from={pct(x.next.reliefBefore)} to={pct(x.next.reliefAfter)} tone="good" /></Ln></>}
      {licence && <Ln label={licence.name}>needed to go public</Ln>}
      <Later>Enrolling comes with a later update.</Later>
    </Dock>
  );
}

// --- reset ----------------------------------------------------------------------------------
function Reset({ v }: { v: PlayerView }) {
  const r = v.me.founder.closing, minus = (c: number): Cell => (c > 0 ? { text: usd(-c), tone: 'bad' } : { text: '$0' }), gated = r.weeksNeeded > 0, ready = r.weeksShort === 0;
  return (
    <Screen strip={<Strip cells={[
      gated ? [`Held ${pct(v.me.founder.skills.heldAt, 0)}`, `${r.weeksAtCap} of ${r.weeksNeeded}`, ready ? 'bonus is open' : `${r.weeksShort} wk short`, ready ? 'good' : 'amber'] : ['Exit tax', money(r.tax), `over $${short(r.taxFree)}`],
      ['Take home', money(r.payout), r.payout < 0 ? 'you pay in' : 'after tax', r.payout < 0 ? 'bad' : ''], ['Growth', pct(r.growth, 1, true), 'this run', r.growth > 0 ? 'good' : ''],
      ['Bonus', bonus(r.pointsWhenReady), ready ? 'if closed' : `after ${r.weeksNeeded} wk`, ready && r.points > 0 ? 'good' : ''],
    ]} />} dock={
      <aside className="panel dock" aria-label="Reset plan" style={{ paddingTop: 8 }}>
        <div className="dh" style={{ minHeight: 24, marginRight: 0 }}><h2>Reset plan</h2><span>bonus <span className={r.points > 0 ? 'good' : 'amber'}>{ready ? (r.points > 0 ? `${bonus(r.points)} learning speed` : 'none: no growth yet') : `none until ${r.weeksNeeded} weeks`}</span></span></div>
        <Setting label="Give up cash" note={`${usd(r.given)} · a larger bonus for cash`}><span className="val" style={{ width: 62, lineHeight: '44px' }}>0%</span></Setting>
        {SPAN_IDS.map((k) => <Setting key={k} label={SPAN_SHORT[k]} note={`${bonus(r.gainedWhenReady[k])} speed · clears ${pct(r.rest[k].cleared, 0)} of slowdown`}><span className="val" style={{ width: 62, lineHeight: '44px' }}>1 of 3</span></Setting>)}
        <Later>Choosing a plan comes with the next update.</Later>
      </aside>
    }>
      <TightSec title="If you closed today" right="whole dollars" />
      <Table low cols={[['Line', 44], ['Basis', 28], ['Amount', 28]]}>
        <Row head="Buildings and land" cells={[{ text: 'at market', tone: 'muted' }, usd(r.assets)]} />
        <Row head="Stock" cells={[{ text: `${pct(r.stockAt, 0)} of cost`, tone: 'muted' }, usd(r.stock)]} />
        {r.heldBonds > 0 && <Row head="Bonds it holds" cells={[{ text: 'to investors', tone: 'muted' }, usd(r.heldBonds)]} />}
        <Row head="Company cash" cells={[{ text: 'in full', tone: 'muted' }, usd(r.cash)]} />
        <Row head="Debts, bonds and tax owed" cells={[{ text: 'paid first', tone: 'muted' }, minus(r.debts)]} />
        {r.shortfall > 0 && <Row head="Lenders lose" cells={['', { text: usd(r.shortfall), tone: 'amber' }]} />}
        <Row head="Outside holders" cells={[{ text: pct(1 - r.part), tone: 'muted' }, minus(r.outside)]} />
        <Row bold head="Your part" cells={[{ text: pct(r.part), tone: 'muted' }, usd(r.founderPart)]} />
        {r.grantBack > 0 && <Row head="Restart grant goes back" cells={['', minus(r.grantBack)]} />}
        <Row head="Cash given up for bonus" cells={[{ text: '0%', tone: 'muted' }, minus(r.given)]} />
        <Row head="Exit tax on all your cash" cells={[{ text: `over $${short(r.taxFree)}`, tone: 'muted' }, minus(r.tax)]} />
        <Row bold head="Take home" cells={[{ text: 'to own cash', tone: 'muted' }, { text: usd(r.payout), tone: r.payout < 0 ? 'bad' : 'good' }]} />
      </Table>
      <TightSec title="Cash you put in" right="over this company's life" />
      <Table low cols={[['', 60], ['', 40]]}>
        <Row head="Put in so far" cells={[usd(r.entry.putIn)]} />
        <Row head="Tax paid on the way in" cells={[{ text: usd(r.entry.paid), tone: r.entry.paid > 0 ? 'amber' : '' }]} />
        <Row head="May still go in tax-free" cells={[usd(r.entry.left)]} />
      </Table>
      <div className="pad lbl" style={{ padding: '8px 12px 4px' }}>After</div>
      <div style={{ padding: '0 12px 8px', borderTop: '1px solid var(--line)' }}><Ln label="You keep">skills, courses, own money</Ln><Ln kind="s" label="and your investments">{usd(r.investments)}</Ln><Ln label="New company starts with">{usd(r.nextInjection)} of your cash</Ln><Ln kind="s" label="Your own cash after that">{usd(r.ownCashAfter)}</Ln></div>
    </Screen>
  );
}
