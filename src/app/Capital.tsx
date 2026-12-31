/**
 * Plain test panels for the capital markets: the company's rating, bonds and shares (under FIN, CREDIT) and the
 * founder's own investing (under ME). The personal wealth screens are not designed yet; this only puts the engine's
 * numbers and actions within reach in the sandbox. Every order shows what it will do before it can be confirmed.
 */
import { useMemo, useState } from 'react';
import type { ReactNode } from 'react';
import { K } from '../data/constants.ts';
import { D, F, GRADE_NAMES } from '../data/finance.ts';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';

type Act = (r: string | null) => void;
const usd = (c: number) => (c < 0 ? '−$' : '$') + Math.abs(Math.round(c / 100)).toLocaleString();
const cents = (c: number) => (c < 0 ? '−$' : '$') + (Math.abs(c) / 100).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const short = (c: number) => { const d = Math.abs(c) / 100, t = d >= 1e9 ? (d / 1e9).toFixed(2) + 'B' : d >= 1e6 ? (d / 1e6).toFixed(1) + 'M' : d >= 1e4 ? (d / 1e3).toFixed(0) + 'k' : Math.round(d).toLocaleString(); return (c < 0 ? '−$' : '$') + t; };
const pct = (x: number, d = 1) => (Number.isFinite(x) ? (x * 100).toFixed(d).replace('-', '−') + '%' : 'n/a');
const bp = (x: number) => (x / 100).toFixed(2) + '%';
const count = (n: number) => n.toLocaleString();
const gradeTone = (name: string) => (['AAA', 'AA', 'A'].includes(name) ? 'var(--good)' : name === 'BBB' ? 'var(--text)' : name === 'BB' ? 'var(--amber)' : 'var(--bad)');

/** Short plain meanings, shown when an underlined word is tapped (the pattern of glossary.ts). */
const HINTS: Record<string, string> = {
  'Credit rating': 'How safe lenders think the company is, from AAA (safest) down to CCC, and D when it has failed to pay. It is looked at again every month. A better rating borrows more, for less.',
  'Bonds': 'A loan split into pieces that investors buy. The company pays interest every 12 weeks and the whole amount back on the last day.',
  'Going public': 'Selling part of the company to investors for the first time. They then own shares, get their part of every dividend. While you keep more than half, nobody can take the company from you.',
  'Shares': 'Equal pieces of ownership in a company.',
  'Interest rate': 'What the bond pays a year, as a share of the amount borrowed. Offering more than the least brings in more buyers.',
  'Dividend': 'Cash the company pays its owners. Every share gets the same, so outside shareholders get their part too.',
  'Buyback': 'The company offers its shareholders more than the market price and cancels what they hand in, so everyone else owns a larger part. The more it offers, the more shares they hand in.',
  'Takeover': 'Whoever holds more than half of a company has to buy out everyone else. Your company pays: from its cash, its credit line, and a loan for the rest. The other company then becomes part of yours, with its buildings, stock, debts and taxes.',
  'Load': 'How much the company asks of you as its manager, against what you can handle. Past 100% people get less done and overhead climbs steeply.',
  'Selling price': 'What investors would pay you now. It is a little under the middle price: that gap is the cost of trading.',
  'Yield': 'For a share: dividends of the last year against its price. For a bond: what you earn a year if you buy now and hold to the last day.',
  'Investor fund': 'Household savings, invested for them by a fund. It buys every new bond and share, and is on the other side of each of your trades.',
  'Price effect': 'A large order moves the price against you while it fills. The effect fades by a tenth each week.',
};
function Head({ hint, right, children }: { hint?: string; right?: string; children: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="sec"><h2>{hint ? <button className="lnk" style={{ letterSpacing: 'inherit', textTransform: 'inherit' }} aria-expanded={open} onClick={() => setOpen(!open)}>{children}</button> : children}</h2>{right && <span>{right}</span>}</div>
      {open && hint && <div className="pad sub" style={{ paddingTop: 0 }}>{HINTS[hint]}</div>}
    </>
  );
}
function Row({ label, hint, tone, children }: { label: ReactNode; hint?: string; tone?: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <div className="kv"><span>{hint ? <button className="lnk" style={{ color: 'inherit', fontSize: 'inherit', textAlign: 'left' }} aria-expanded={open} onClick={() => setOpen(!open)}>{label}</button> : label}</span><span className={tone}>{children}</span></div>
      {open && hint && <div className="sub" style={{ padding: '4px 0 6px' }}>{HINTS[hint]}</div>}
    </>
  );
}
function Field({ label, note, value, set, unit }: { label: string; note?: string; value: string; set: (v: string) => void; unit?: string }) {
  return (
    <label className="kv" style={{ alignItems: 'center' }}>
      <span style={{ minWidth: 0 }}>{label}{note && <span className="muted" style={{ display: 'block', fontSize: 11 }}>{note}</span>}</span>
      <span style={{ flex: 'none' }}>{unit} <input className="inp" inputMode="numeric" style={{ textAlign: 'right' }} aria-label={label} value={value} onChange={(e) => set(e.target.value.replace(/[^0-9]/g, ''))} /></span>
    </label>
  );
}
function Choice<T extends string | number>({ value, set, options }: { value: T; set: (v: T) => void; options: [T, string][] }) {
  return <div className="seg" style={{ margin: '8px 0' }}>{options.map(([v, l]) => <button key={v} className={v === value ? 'on' : ''} aria-pressed={v === value} onClick={() => set(v)}>{l}</button>)}</div>;
}
/** Two steps to act: the first press asks again, and any change to the order or the week takes the question back. */
function Confirm({ label, order, error, run }: { label: string; order: string; error: string | null; run: () => void }) {
  const [asked, setAsked] = useState<string | null>(null);
  const sure = asked === order && !error;
  return (
    <>
      {error && <div className="amber" style={{ padding: '6px 0', fontSize: 12.5 }}>{error}.</div>}
      <div className="acts" style={{ padding: '8px 0' }}>{sure
        ? <><button className="btn pri" onClick={() => { setAsked(null); run(); }}>CONFIRM</button><button className="btn" onClick={() => setAsked(null)}>CANCEL</button></>
        : <button className="btn" disabled={!!error} onClick={() => setAsked(order)}>{label}</button>}</div>
    </>
  );
}
/** A form that stays folded until it is wanted. */
function Fold({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div style={{ borderBottom: '1px solid var(--line)' }}>
      <button className="drv" style={{ minHeight: 44, borderTop: 0, gridTemplateColumns: '1fr auto' }} aria-expanded={open} onClick={() => setOpen(!open)}><span style={{ fontWeight: 600 }}>{title}</span><span className="amber mono">{open ? '−' : '+'}</span></button>
      {open && children}
    </div>
  );
}

// --- the company ------------------------------------------------------------------------------
const PARTS: Record<string, [string, number]> = {
  leverage: ['Little debt for what it owns', F.weights.leverage], coverage: ['Profit covers the interest', F.weights.coverage],
  liquidity: ['Cash and credit cover its costs', F.weights.liquidity], profit: ['Profit for its size', F.weights.profit],
};
function Rating({ s }: { s: GameState }) {
  const v = E.creditView(s), file = s.credit, wipe = F.insolvency.player === 'windUp';
  const left = F.windUpWeeks - (file?.defaultWeeks ?? 0), curing = (file?.cureWeeks ?? 0) > 0;
  return (
    <>
      {v.grade === D && (
        <div className="banner" role="alert" style={{ flex: 'none' }}><span><b className="bad">{curing ? 'Recovering from default' : wipe ? `Company closes in ${left} week${left === 1 ? '' : 's'}` : 'In default'}</b><br />
          <span className="sub">{curing ? `${file!.cureWeeks} of ${F.cureWeeks} good weeks. After that the company is rated CCC again.` : `${v.missed ? 'Bond money was not paid on its day.' : 'The overdraft was too large for too long.'} Put in cash or raise some, or lenders are paid from a sale of everything and you start over without a bonus.`}</span></span></div>
      )}
      {v.grade !== D && v.overdraftWeeks > 0 && (
        <div className="banner" role="alert" style={{ flex: 'none' }}><span><b className="bad">Default in {F.defaultWeeks - v.overdraftWeeks} weeks</b><br /><span className="sub">The overdraft is over {pct(F.defaultOverdraftShare, 0)} of what the company owns. Shrink it to stop the count.</span></span></div>
      )}
      <Head hint="Credit rating" right="test panel · looked at monthly">Credit rating</Head>
      <div className="pad">
        <Row label="Rating"><b style={{ color: gradeTone(v.name), fontSize: 16 }}>{v.name}</b></Row>
        {v.provisional ? <Row label="Why">new company: starts at BBB for {F.provisionalWeeks / 48} years</Row>
          : <Row label="Score">{Math.round(v.score)} of 100</Row>}
        {!v.provisional && Object.entries(v.parts).map(([id, x]) => <Row key={id} label={`· ${PARTS[id][0]} (counts ${pct(PARTS[id][1], 0)})`} tone={x < 40 ? 'bad' : x >= 75 ? 'good' : ''}>{Math.round(x)}</Row>)}
        {v.notches.map((n) => <Row key={n.id} label={n.why} tone="bad">−{n.count} step{n.count > 1 ? 's' : ''}</Row>)}
        {!v.notches.length && <Row label="Taken off for unpaid tax or overdraft">nothing</Row>}
        <Row label="Tax owed: this year · last year · loan" tone={v.taxOwed.bill + v.taxOwed.loan > 0 ? 'amber' : ''}>{short(v.taxOwed.accrued)} · {short(v.taxOwed.bill)} · {short(v.taxOwed.loan)}</Row>
        <Row label="Credit line costs">{pct(v.rate, 2)} a year</Row>
        <Row label="Credit line limit · still unused">{short(v.limit)} · {short(v.available)}</Row>
        <Row label="Most debt at this rating, bonds and takeover loan included">{short(v.debtCap)}</Row>
      </div>
    </>
  );
}

const LEFT = (w: number) => (w >= 48 ? `${(w / 48).toFixed(1)} years` : `${w} weeks`);
function CompanyBonds({ s, act }: { s: GameState; act: Act }) {
  const [amount, setAmount] = useState('100000');
  const [term, setTerm] = useState(F.bondTerms[0]);
  const [extra, setExtra] = useState(0);
  const [mode, setMode] = useState<'all' | 'partial'>('partial');
  const grade = E.ratingOf(s)!.grade, floor = grade < D - 1 ? E.floorBpOf(s, term) : 0, couponBp = floor + extra;
  const face = (Number(amount) || 0) * 100, order = { face, termTicks: term, couponBp, mode }, q = E.bondQuote(s, order), mine = E.bondsOf(s);
  return (
    <>
      <Head hint="Bonds" right={`${mine.length} outstanding · ${short(-s.ledger.bonds)}`}>Bonds</Head>
      <div className="pad">
        {!mine.length && <div className="sub" style={{ paddingBottom: 6 }}>The company has no bonds. Selling one raises cash now, to be paid back in five or ten years.</div>}
        {mine.map((b) => {
          const next = Math.min(b.weeksLeft, 12 - ((s.tick - b.issued) % 12)), call = E.callQuote(s, b.id)!;
          return (
            <Fold key={b.id} title={`${usd(b.face)} at ${bp(b.couponBp)}`}>
              <Row label="Next interest payment">{usd(E.quarterCoupon(b))} in {next} wk</Row>
              <Row label="Paid back in full in">{LEFT(b.weeksLeft)}</Row>
              {b.overdue > 0 && <Row label="Overdue interest" tone="bad">{usd(b.overdue)}</Row>}
              <Row label="Pay it back early: amount · interest so far · extra charge">{short(call.principal)} · {short(call.interest)} · {short(call.premium)}</Row>
              <Confirm label={`PAY BACK NOW FOR ${usd(call.total)}`} order={`${b.id}@${s.tick}`} error={null} run={() => act(E.callBond(s, b.id))} />
            </Fold>
          );
        })}
        <Fold title="Sell a new bond">
          <Field label="Amount" note={`steps of ${usd(F.bondLot)}, at least ${usd(F.bondMin)}`} unit="$" value={amount} set={setAmount} />
          <Choice value={term} set={setTerm} options={F.bondTerms.map((t) => [t, `${t / 48} YEARS`])} />
          <div className="ctl" style={{ padding: '4px 0' }}>
            <span><span className="t1">Yearly interest</span><span className="t2">investors ask {bp(floor)} or more</span></span>
            <button className="step" aria-label="Offer less interest" onClick={() => setExtra(Math.max(0, extra - 25))}>−</button><span className="v">{bp(couponBp)}</span>
            <button className="step" aria-label="Offer more interest" onClick={() => setExtra(Math.min(F.maxPremiumBp, extra + 25))}>+</button>
          </div>
          <Choice value={mode} set={setMode} options={[['partial', 'TAKE WHAT SELLS'], ['all', 'ALL OR NOTHING']]} />
          <Row label="The investor fund would buy" hint="Investor fund"><b>{usd(q.sold)}</b> of {usd(face)}</Row>
          {q.sold < face && <div className="sub" style={{ padding: '4px 0' }}>{q.why}{q.taxHit ? ' Unpaid tax halves what they will hold.' : ''}</div>}
          <Row label={`Selling fee, ${pct(F.bondFee)}`}>{usd(q.fee)}</Row>
          <Row label="Cash the company gets">{usd(q.netCash)}</Row>
          <Row label="Interest, every 12 weeks">{usd(q.quarterly)}</Row>
          <Confirm label="SELL BOND" order={JSON.stringify([order, q.sold, s.tick])} error={q.error} run={() => act(E.issueBond(s, order))} />
        </Fold>
      </div>
    </>
  );
}

function Listing({ s, act }: { s: GameState; act: Act }) {
  const [fresh, setFresh] = useState(''), [own, setOwn] = useState('0');
  const founderShares = Number(own) || 0, least = E.ipoPreview(s, { newShares: 0, founderShares }).leastNew;
  const plan = { newShares: fresh === '' ? least : Number(fresh), founderShares }, q = E.ipoPreview(s, plan);
  const met = q.gates.filter((g) => g.ok).length;
  return (
    <>
      <Head hint="Going public" right={`private · ${met} of ${q.gates.length} conditions met`}>Going public</Head>
      <div className="pad">
        {q.gates.map((g) => <div className="kv" key={g.id} style={{ justifyContent: 'flex-start' }}><span className={g.ok ? 'good' : 'bad'} style={{ flex: 'none', width: 36 }}>{g.ok ? 'MET' : 'NOT'}</span><span style={{ fontFamily: 'var(--sans)', textAlign: 'left' }}>{g.text}</span></div>)}
        <Row label={`Profit of the last ${q.quarters.length || ''} quarters`}>{q.quarters.length ? q.quarters.map(short).join(' · ') : 'none closed yet'}</Row>
        <Row label="The company is worth">{usd(q.fair)}</Row>
        <Fold title="Plan the sale">
          <div className="sub" style={{ paddingBottom: 4 }}>The company is first split into {count(q.shares)} shares, all yours. New shares raise cash for the company. Selling your own raises cash for you.</div>
          <Field label="New shares to sell" note={`${count(least)} to ${count(q.mostNew)} · up to ${count(q.keepNew)} keeps you over half`} value={String(plan.newShares)} set={setFresh} />
          <Field label="Your own shares to sell" value={own} set={setOwn} />
          <Row label="Investors pay, per share">{cents(q.price)}</Row>
          <Row label="Discount they ask for a new company">{pct(q.discount)}</Row>
          <Row label="Part sold · part you keep">{pct(q.float)} · {pct(q.founderAfter)}</Row>
          <Risk text={q.warning} />
          <Row label="Fee">{usd(q.fee)}</Row>
          <Row label="Cash the company gets"><b>{usd(q.companyNet)}</b></Row>
          <Row label="Cash you get">{usd(q.founderNet)}</Row>
          <Confirm label="GO PUBLIC" order={JSON.stringify([plan, s.tick])} error={q.error} run={() => act(E.goPublic(s, plan))} />
        </Fold>
      </div>
    </>
  );
}
/** The warning before a founder gives up control. */
function Risk({ text }: { text: string | null }) {
  return text ? <div className="banner" role="alert" style={{ flex: 'none', margin: '6px 0' }}><span><b className="bad">You could lose the company</b><br /><span className="sub">{text}</span></span></div> : null;
}
/** A tender offer: how many shares, and how much over the market price. */
function Tender({ s, act }: { s: GameState; act: Act }) {
  const [text, setText] = useState('10000'), [premium, setPremium] = useState(20);
  const n = Number(text) || 0, q = E.buybackQuote(s, n, premium / 100);
  return (
    <Fold title="Buy back shares">
      <div className="sub">{HINTS.Buyback}</div>
      <Field label="Shares wanted" value={text} set={setText} />
      <div className="ctl" style={{ padding: '4px 0' }}>
        <span><span className="t1">Over the market price</span><span className="t2">0% to {pct(F.tenderMaxPremium, 0)}</span></span>
        <button className="step" aria-label="Offer less" onClick={() => setPremium(Math.max(0, premium - 5))}>−</button><span className="v">{premium}%</span>
        <button className="step" aria-label="Offer more" onClick={() => setPremium(Math.min(F.tenderMaxPremium * 100, premium + 5))}>+</button>
      </div>
      <Row label="Market price · your offer">{cents(q.market)} · {cents(q.price)}</Row>
      <Row label="Holders would hand in">{count(q.offered)} shares</Row>
      <Row label="The company buys"><b>{count(q.taken)}</b> of {count(n)}</Row>
      <Row label="Costs the company"><b>{usd(q.cash)}</b></Row>
      <Row label="Your part afterwards">{pct(q.founderAfter)}</Row>
      <Confirm label="MAKE THE OFFER" order={`${n}/${premium}@${s.tick}`} error={q.error} run={() => act(E.buyback(s, n, premium / 100))} />
    </Fold>
  );
}
function ShareForm({ s, title, button, note, quote, run, gets, act }: { s: GameState; title: string; button: string; note: string; quote: (n: number) => E.ShareDeal; run: (n: number) => string | null; gets: string; act: Act }) {
  const [text, setText] = useState('1000');
  const n = Number(text) || 0, q = quote(n);
  return (
    <Fold title={title}>
      <div className="sub">{note}</div>
      <Field label="Shares" note={`at most ${count(q.most)} now`} value={text} set={setText} />
      <Row label="Price per share">{cents(q.price)}</Row>
      {q.fee > 0 && <Row label="Fee">{usd(q.fee)}</Row>}
      <Row label={gets}><b>{usd(q.cash)}</b></Row>
      <Row label="Your part afterwards">{pct(q.founderAfter)}</Row>
      <Risk text={q.warning} />
      <Confirm label={button} order={`${n}@${s.tick}`} error={q.error} run={() => act(run(n))} />
    </Fold>
  );
}
function PublicCompany({ s, act }: { s: GameState; act: Act }) {
  const [paid, setPaid] = useState('10000');
  const v = E.shareView(s, 'you')!, h = E.holdersOf(s)!, amount = (Number(paid) || 0) * 100, outside = E.shareOf(amount, h.pool, h.shares);
  const error = amount <= 0 || amount > s.ledger.cash ? 'Not enough corporate cash' : E.dividendRefusal(s, amount);
  return (
    <>
      <Head hint="Shares" right="public company">Shares</Head>
      <div className="pad">
        <Row label="Share price">{v.worthless ? 'none: owes more than it is worth' : cents(v.mid)}</Row>
        <Row label="Change over a year">{v.yearChange === null ? 'n/a yet' : pct(v.yearChange)}</Row>
        <Row label="The company is worth">{usd(v.fair)}</Row>
        <Row label={`You hold ${pct(h.founder / h.shares)}`}>{count(h.founder)} shares</Row>
        <Row label={`The investor fund holds ${pct(h.pool / h.shares)}`} hint="Investor fund">{count(h.pool)} shares</Row>
        <Fold title="Pay a dividend">
          <Field label="Amount for all owners" note={`company cash ${usd(s.ledger.cash)}`} unit="$" value={paid} set={setPaid} />
          <Row label="Per share" hint="Dividend">{cents(amount / h.shares)}</Row>
          <Row label="You get">{usd(amount - outside)}</Row><Row label="Outside shareholders get">{usd(outside)}</Row>
          <Confirm label="PAY DIVIDEND" order={`${amount}@${s.tick}`} error={error} run={() => act(E.payDividend(s, amount))} />
        </Fold>
        {!E.keepsControl(h.founder, h.shares) && <Risk text="You hold half of the company or less. Anyone who buys more than half takes it over and has to buy you out at the market price. A buyback, or putting in your own cash, can lift you back over half." />}
        <Tender s={s} act={act} />
        <ShareForm s={s} act={act} title="Sell more new shares" button="SELL NEW SHARES" gets="Cash the company gets" note="Raises cash for the company. Everyone's part, yours too, gets smaller. One sale adds at most a quarter to the shares there are." quote={(n) => E.followOnQuote(s, n)} run={(n) => E.followOn(s, n)} />
        <ShareForm s={s} act={act} title="Sell some of your own" button="SELL MY SHARES" gets="Cash you get" note="The cash goes to you, not to the company." quote={(n) => E.founderSaleQuote(s, n)} run={(n) => E.sellFounderShares(s, n)} />
      </div>
    </>
  );
}
/** The loan that closed a takeover, and paying it off early. */
function TakeoverLoan({ s, act }: { s: GameState; act: Act }) {
  const [text, setText] = useState('100000');
  const amount = (Number(text) || 0) * 100, owed = -s.ledger.acquisitionLoan, loan = s.takeoverLoan, pay = Math.min(amount, owed);
  return (
    <>
      <Head hint="Takeover" right={`${short(owed)} owed`}>Takeover loan</Head>
      <div className="pad">
        <Row label="Yearly interest · time left">{pct(loan?.rate ?? 0, 2)} · {LEFT(loan?.ticksLeft ?? 0)}</Row>
        <Fold title="Pay some of it early">
          <Field label="Amount" note={`company cash ${usd(s.ledger.cash)}`} unit="$" value={text} set={setText} />
          <Confirm label={`PAY ${usd(pay)}`} order={`${amount}@${s.tick}`} error={pay <= 0 ? 'Enter an amount' : pay > s.ledger.cash ? 'Not enough corporate cash' : null} run={() => act(E.repayTakeoverLoan(s, amount))} />
        </Fold>
      </div>
    </>
  );
}
/** Under FIN, CREDIT: rating, bonds and shares of the player's company. */
export function CompanyCapital({ s, act }: { s: GameState; act: Act }) {
  if (!s.capital) return <Rating s={s} />;
  return <><Rating s={s} />{s.ledger.acquisitionLoan < 0 && <TakeoverLoan s={s} act={act} />}<CompanyBonds s={s} act={act} />{E.isPublic(s) ? <PublicCompany s={s} act={act} /> : <Listing s={s} act={act} />}</>;
}

// --- the founder ---------------------------------------------------------------------------------
/** A line of the market list that opens into its order form. */
function Line({ grade, name, sub, price, right, open, toggle, children }: { grade: string; name: string; sub: string; price: string; right: string; open: boolean; toggle: () => void; children: ReactNode }) {
  return (
    <>
      <button className="xrow" aria-expanded={open} onClick={toggle}>
        <span className="badge" style={{ color: gradeTone(grade) }}>{grade}</span>
        <span style={{ minWidth: 0 }}><span className="t">{name}</span><span className="n">{sub}</span></span>
        <span className="mono" style={{ textAlign: 'right', fontSize: 12.5 }}>{price}<span className="muted" style={{ display: 'block', fontSize: 11 }}>{right}</span></span>
        <span className="amber mono">{open ? '−' : '+'}</span>
      </button>
      {open && <div className="pad" style={{ background: 'var(--panel)', borderBottom: '1px solid var(--line)' }}>{children}</div>}
    </>
  );
}
type Side = 'buy' | 'sell';
const SIDES: [Side, string][] = [['buy', 'BUY'], ['sell', 'SELL']];
/** What passing half of a company sets off, before it is confirmed. */
function Takeover({ v, p }: { v: E.ShareView; p: E.TakeoverPreview }) {
  const d = p.deal;
  if (!d) return null;
  const grade = (g: number) => <b style={{ color: gradeTone(GRADE_NAMES[g]) }}>{GRADE_NAMES[g]}</b>;
  return (
    <div style={{ borderTop: '1px solid var(--line)', marginTop: 8, paddingTop: 4 }}>
      <Row label={<b>This order takes over {v.name}</b>} hint="Takeover">{''}</Row>
      <Row label="Everyone else is paid, per share">{cents(d.price)}</Row>
      <Row label="Your company pays them"><b>{usd(p.bill)}</b></Row>
      <Row label="· from its cash">{usd(d.cash)}</Row>
      <Row label="· from its credit line">{usd(d.credit)}</Row>
      <Row label={`· with a ${F.acquisitionTicks / 48}-year loan at ${pct(d.rate, 2)}`} tone={d.loan > 0 ? 'amber' : ''}>{usd(d.loan)}</Row>
      {d.loan > 0 && <Row label="That loan costs, a week">{usd(d.weekly)}</Row>}
      <Row label="Your own shares go into your company">{usd(d.contributed)}</Row>
      <Row label="You get · cash">{usd(d.cashGained)}</Row>
      <Row label="· buildings">{count(p.buildings)}</Row>
      <Row label="· debts and taxes to pay" tone={d.assumed > 0 ? 'amber' : ''}>{usd(d.assumed)}</Row>
      <Row label="All debt afterwards">{usd(p.debtAfter)}</Row>
      <Row label="Credit rating">{grade(p.gradeBefore)} → {grade(p.gradeAfter)}</Row>
      <Row label="Management load" hint="Load" tone={p.loadAfter > 1 ? 'bad' : ''}>{pct(p.loadBefore, 0)} → {count(Math.round(p.loadAfter * 100))}%</Row>
      {p.loadAfter > 1 && <div className="banner" role="alert" style={{ flex: 'none', margin: '6px 0' }}><span><b className="bad">More than you can manage</b><br /><span className="sub">Your people would get {pct(p.workAfter, 0)} of their work done, and overhead would be {short(p.overheadAfter)} a week. Sell buildings before the next week starts, or this can sink your company.</span></span></div>}
    </div>
  );
}
function ShareOrder({ s, v, act }: { s: GameState; v: E.ShareView; act: Act }) {
  const [side, setSide] = useState<Side>('buy'), [text, setText] = useState('100');
  const n = Number(text) || 0, q = E.shareTradeQuote(s, v.key, n, side), fair = Math.round(n * v.mid);
  const plan = useMemo(() => (q.takeover && !q.error ? E.takeoverPreview(s, v.key, n) : null), [s, s.tick, s.personal.cash, s.ledger.cash, v.key, v.mine, n, q.takeover, q.error]);
  const most = side === 'sell' ? v.mine : Math.min(v.roomToBuy, Math.max(0, Math.floor(s.personal.cash / (v.ask * 1.1))));
  return (
    <>
      <Choice value={side} set={setSide} options={SIDES} />
      <Field label="Shares" note={side === 'buy' ? `${count(v.roomToBuy)} left this week: at most ${pct(F.buyPerTick, 0)} of a company a week` : `you hold ${count(v.mine)}`} value={text} set={setText} />
      <div style={{ textAlign: 'right' }}><button className="btn sm" onClick={() => setText(String(most))}>{side === 'buy' ? 'AS MANY AS I CAN PAY FOR' : 'ALL I HOLD'}</button></div>
      <Row label={side === 'buy' ? 'You pay' : 'You get'}><b>{usd(q.cash)}</b>{q.cash > 0 && ` · ${cents(q.average)} each`}</Row>
      <Row label="Cost of trading, in that">{q.cash > 0 ? usd(Math.abs(q.cash - fair)) : '$0'}</Row>
      <Row label="Your order moves the price" hint="Price effect">{pct(q.after - q.pressure, 2)}</Row>
      <Row label="Your part of the company afterwards">{pct(q.stakeAfter, 2)}</Row>
      {plan && <Takeover v={v} p={plan} />}
      <Confirm label={plan ? 'BUY AND TAKE OVER' : side === 'buy' ? 'BUY SHARES' : 'SELL SHARES'} order={`${side}${n}@${s.tick}`} error={q.error ?? plan?.error ?? null} run={() => act(side === 'buy' ? E.buyShares(s, v.key, n, { confirmTakeover: plan !== null }) : E.sellShares(s, v.key, n))} />
    </>
  );
}
function BondOrder({ s, b, act }: { s: GameState; b: E.BondView; act: Act }) {
  const [side, setSide] = useState<Side>('buy'), [text, setText] = useState('10000');
  const face = (Number(text) || 0) * 100, q = E.bondTradeQuote(s, b.id, face, side), fair = Math.round((face * b.price) / 100);
  return (
    <>
      <Choice value={side} set={setSide} options={SIDES} />
      <Field label="Amount of the loan" note={side === 'buy' ? `steps of ${usd(F.bondLot)} · ${short(b.pool)} on offer` : `you hold ${usd(b.mine)}`} unit="$" value={text} set={setText} />
      <Row label={side === 'buy' ? 'You pay' : 'You get'}><b>{usd(q.cash)}</b>{q.cash > 0 && ` · ${q.per100.toFixed(2)} per $100`}</Row>
      <Row label="Cost of trading, in that">{q.cash > 0 ? usd(Math.abs(q.cash - fair)) : '$0'}</Row>
      <Row label="Your order moves the price" hint="Price effect">{pct(q.after - q.pressure, 2)}</Row>
      <Row label="It pays, every 12 weeks">{usd(E.quarterCoupon({ face, couponBp: b.couponBp }))}</Row>
      <Row label="Paid back in">{LEFT(b.weeksLeft)}</Row>
      <Confirm label={side === 'buy' ? 'BUY BOND' : 'SELL BOND'} order={`${side}${face}@${s.tick}`} error={q.error} run={() => act(side === 'buy' ? E.buyBond(s, b.id, face) : E.sellBond(s, b.id, face))} />
    </>
  );
}
/** Under ME: the securities course, the founder's portfolio and the market in other companies' shares and bonds. */
export function PersonalCapital({ s, act }: { s: GameState; act: Act }) {
  const [list, setList] = useState<'shares' | 'bonds'>('shares'), [open, setOpen] = useState('');
  const pool = E.poolView(s);
  if (!pool) return null;
  const p = E.portfolioView(s), fo = E.founderOf(s), c = K.securitiesCourse, held = E.hasClearance(s, c.clears), studying = fo.study?.level === E.SECURITIES;
  const shares = E.shareBoard(s).filter((v) => v.key !== 'you'), bonds = E.bondBoard(s).filter((b) => b.issuer !== 'you');
  const toggle = (id: string) => setOpen(open === id ? '' : id);
  const shareLine = (v: E.ShareView, id: string, sub: string, right: string) => (
    <Line key={id} grade={v.gradeName} name={v.name} sub={sub} price={v.worthless ? 'no price' : cents(v.mid)} right={right} open={open === id} toggle={() => toggle(id)}><ShareOrder s={s} v={v} act={act} /></Line>
  );
  const bondLine = (b: E.BondView, id: string, sub: string, right: string) => (
    <Line key={id} grade={b.gradeName} name={b.name} sub={sub} price={b.price.toFixed(2)} right={right} open={open === id} toggle={() => toggle(id)}><BondOrder s={s} b={b} act={act} /></Line>
  );
  return (
    <>
      <Head right="test panel">Securities course</Head>
      <div className="pad">
        <Row label="Needed to take a company public">{held ? <span className="good">done</span> : studying ? `${fo.study!.ticksLeft} weeks left` : `${usd(c.tuition)} · ${c.ticks} weeks`}</Row>
        {!held && !studying && <Confirm label="ENROL" order={`course@${s.tick}`} error={fo.study ? 'You are already taking a course' : c.tuition > s.personal.cash ? 'Not enough personal cash' : null} run={() => act(E.enroll(s, 'FINANCIAL_SERVICES', E.SECURITIES))} />}
      </div>
      <Head right="your own money, not the company's">Your investments</Head>
      <div className="pad" style={{ paddingBottom: 0 }}>
        <Row label="Cost you">{usd(p.cost)}</Row>
        <Row label="Would sell for" hint="Selling price"><span className={p.worth < p.cost ? 'bad' : p.worth > p.cost ? 'good' : ''}>{usd(p.worth)}</span></Row>
        <Row label="Received: dividends · bond interest">{usd(p.dividends)} · {usd(p.coupons)}</Row>
        <Row label="Gains on what you sold">{usd(p.gains)}</Row>
        {!p.shares.length && !p.bonds.length && <div className="sub" style={{ padding: '6px 0' }}>Nothing yet. Pick a company below.</div>}
      </div>
      {p.shares.map((v) => shareLine(v, `own-${v.key}`, `${count(v.mine)} shares · cost ${short(v.cost)}`, `sells for ${short(v.worth)}`))}
      {p.bonds.map((b) => bondLine(b, `own-${b.id}`, `${short(b.mine)} bond · cost ${short(b.cost)}`, `sells for ${short(b.worth)}`))}
      <Head hint="Yield" right="other companies · trades at once">Market</Head>
      <div className="pad" style={{ paddingTop: 0 }}><Choice value={list} set={(v) => { setList(v); setOpen(''); }} options={[['shares', `SHARES ${shares.length}`], ['bonds', `BONDS ${bonds.length}`]]} />
        <div className="sub">{list === 'shares' ? 'Price of one share. The badge is the company\'s credit rating.' : 'Price per $100 of the loan, interest so far included. The badge is the company\'s credit rating.'}</div></div>
      <div className="rows">
        {list === 'shares' ? shares.map((v) => shareLine(v, v.key, `pays ${v.dividendYield === null ? 'n/a' : pct(v.dividendYield)} · year ${v.yearChange === null ? 'n/a' : pct(v.yearChange)}`, `worth ${short(v.fair)}`))
          : bonds.length ? bonds.map((b) => bondLine(b, String(b.id), `${LEFT(b.weeksLeft)} left · ${short(b.pool)} on offer`, `yields ${bp(b.yieldBp)}`)) : <div className="pad sub">No company has bonds out right now. They sell them at the end of a quarter.</div>}
      </div>
      <Head hint="Investor fund" right="household savings">Investor fund</Head>
      <div className="pad">
        <Row label="Size, at what it paid">{short(pool.assets)}</Row>
        <Row label="In shares · bonds · cash">{short(pool.sharesAtCost)} · {short(pool.bondsAtCost)} · {short(pool.cash)}</Row>
        <Row label="Can still lend or invest this week">{short(pool.weekLeft)}</Row>
        <Row label="Households save, a week">{short(pool.weekSaving)}</Row>
      </div>
    </>
  );
}
