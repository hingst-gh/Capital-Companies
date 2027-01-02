/** Research for sale in the sandbox, where an order is booked at once. The lists and words are in `src/research`; the figures come from the engine. */
import { useState } from 'react';
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';
import { OwnForSale, ResearchForSale, SALE_WORDS, leastBid, shortBid } from '../research/parts.tsx';
import type { ForSale, OwnSale, SaleLot, SaleOffer, Writes } from '../research/parts.tsx';
import { Ln, Stepper, To, Window, count, many, money, price, usd, usePay } from './kit.tsx';
import type { Act } from './kit.tsx';

const WRITE: Writes = { money, price, units: (milli) => count(milli / 1000) }, STEP = 10_000, dollars = (n: number): string => '$' + count(n);
const nameOf = (id: string): string => RECIPES[id as ProductId].name;
const doing = (act: Act, done: () => void) => (r: string | null): void => { act(r); if (r === null) done(); };
interface Base { s: GameState; act: Act; onClose: () => void }

/** Of all products, or on the page of a building of one. `sells`: with what we ask for our own. */
export function ResearchSales({ s, act, only, sells = true }: { s: GameState; act: Act; only?: ProductId; sells?: boolean }) {
  const [own, setOwn] = useState<OwnSale | null>(null), [open, setOpen] = useState<ForSale | null>(null), sale = E.researchForSale(s), w = E.worldOf(s), mine = (x: { product: string }): boolean => only === undefined || x.product === only;
  const rows = sells ? Object.entries(E.ownResearch(s)).map(([product, x]): OwnSale => ({ product, name: nameOf(product), ...x })).filter(mine) : [];
  return (
    <>
      <OwnForSale rows={rows} open={setOwn} off={!!s.frozen} write={WRITE} />
      <ResearchForSale offers={sale.offers.filter(mine).map((o) => ({ ...o, name: nameOf(o.product), seller: { id: o.company, name: E.nameOf(E.companyById(w, o.company)!) } }))} lots={sale.lots.filter(mine).map((x) => ({ ...x, name: nameOf(x.product) }))} own={(id) => E.researchQuality(s, id as ProductId)} pick={setOpen} write={WRITE} named={only === undefined} />
      {own && <SellWindow s={s} act={act} x={own} onClose={() => setOwn(null)} />}
      {open?.kind === 'offer' && <BuyWindow s={s} act={act} x={open.offer} onClose={() => setOpen(null)} />}
      {open?.kind === 'lot' && <BidWindow s={s} act={act} x={open.lot} onClose={() => setOpen(null)} />}
    </>
  );
}
/** Why the engine would refuse an order, tried on a copy. */
const refusal = (s: GameState, order: (c: GameState) => string | null): string | null => order(E.trialWorld(s));
const Say = ({ tone = 'sub', children }: { tone?: string; children: string }) => <p className={tone} style={{ margin: '8px 0', fontSize: 12.5 }}>{children}</p>;
function SellWindow({ s, act, x, onClose }: Base & { x: OwnSale }) {
  const [n, setN] = useState(Math.round((x.ask ?? x.worth ?? 0) / 100)), id = x.product as ProductId, give = doing(act, onClose), order = (c: GameState, cents: number | null) => E.offerResearch(c, id, cents);
  return (
    <Window title="Sell research" cue={x.name} onClose={onClose} confirm={{ label: `ASK ${usd(n * 100)}`, refusal: refusal(s, (c) => order(c, n * 100)), run: () => give(order(s, n * 100)) }}>
      <Stepper label="Price" value={n} set={setN} step={STEP} width={112} show={dollars} />
      {(x.cost ?? 0) > 0 && <Ln label="Still in the books">{usd(x.book ?? 0)}</Ln>}<Ln kind="b" label="Gain before tax, if it sells">{usd(n * 100 - (x.book ?? 0), true)}</Ln><Ln label="The government would pay if the company ended now">{usd(x.worth ?? 0)}</Ln>
      <Say>{SALE_WORDS.sell}</Say>
      {x.ask !== null && <button className="btn" onClick={() => give(order(s, null))}>TAKE IT OFF THE LIST</button>}
    </Window>
  );
}
const Ours = ({ s, x }: { s: GameState; x: SaleOffer | SaleLot }) => <Ln label="Our research"><To from={String(E.researchQuality(s, x.product as ProductId))} to={`${x.quality} of 100`} tone="good" /></Ln>;
function BuyWindow({ s, act, x, onClose }: Base & { x: SaleOffer }) {
  const cost = x.price ?? 0, pay = usePay(s, cost), order = (c: GameState, credit: number) => E.buyResearch(c, x.product as ProductId, x.seller.id, { price: cost, credit });
  return (
    <Window title="Buy research" cue={x.name} onClose={onClose} confirm={{ label: `BUY IT · ${usd(cost)}`, refusal: refusal(s, (c) => order(c, pay.need)), pay, run: () => doing(act, onClose)(order(s, pay.credit)) }}>
      <Ln label="Sold by">{x.seller.name}</Ln><Ours s={s} x={x} /><Ln kind="b" label="You pay">{usd(cost)}</Ln><Ln label="Company cash"><To from={usd(s.ledger.cash)} to={usd(Math.max(0, s.ledger.cash - cost))} /></Ln>
      <Say>{SALE_WORDS.buy}</Say>
    </Window>
  );
}
export function BidWindow({ s, act, x, onClose }: Base & { x: SaleLot }) {
  const [n, setN] = useState(leastBid(x.bid ?? x.least)), give = doing(act, onClose), order = (c: GameState, cents: number | null) => E.bidResearch(c, x.id, cents), short = shortBid(n * 100, s.ledger.cash, usd);
  return (
    <Window title="Bid for research" cue={x.name} onClose={onClose} confirm={{ label: `BID ${usd(n * 100)}`, refusal: refusal(s, (c) => order(c, n * 100)), run: () => give(order(s, n * 100)) }}>
      <Stepper label="Our bid" note={`the lowest is ${usd(leastBid(x.least) * 100)}`} value={n} set={setN} step={STEP} width={112} show={dollars} />
      <Ours s={s} x={x} /><Ln label="The auction closes in">{many(x.weeksLeft ?? 0, 'week')}</Ln><Ln kind="b" label="We pay, if we win">{usd(n * 100)}</Ln><Ln label="Company cash today">{usd(s.ledger.cash)}</Ln>
      {short !== null && <Say tone="amber">{short}</Say>}<Say>{SALE_WORDS.bid}</Say><Say>{SALE_WORDS.buy}</Say>
      {x.bid !== null && <button className="btn" onClick={() => give(order(s, null))}>WITHDRAW OUR BID</button>}
    </Window>
  );
}
