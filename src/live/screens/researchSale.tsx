/** Research for sale in the live game: what we ask for ours, what others and the government sell, and the windows to sell, buy and bid. The lists and words are in `src/research`. */
import { useState } from 'react';
import { list, moneyRows, row, you } from '../consequences.ts';
import { many, usd } from '../format.ts';
import { effect } from '../preview.ts';
import { waitingValue } from '../setting.ts';
import type { OrderArgs, PlayerView } from '../types.ts';
import { ActionWindow, Items, Stepper, creditOf, dollarText, useAsk, useGive, usePriced } from '../window.tsx';
import { OwnForSale, ResearchForSale, SALE_WORDS, shortBid } from '../../research/parts.tsx';
import type { ForSale, OwnSale, SaleLot, SaleOffer } from '../../research/parts.tsx';
import { WRITE } from './Licences.tsx';
import { productOf } from './look.ts';

type Product = OrderArgs['offerResearch']['product'];
const STEP = 10_000, ENTER = 'Enter an amount.';
const qualityOf = (v: PlayerView, id: string): number => (v.me.research as Partial<PlayerView['me']['research']>)[id]?.quality ?? 0;

/** Of all products, or on the page of a building of one. `sells`: with what we ask for our own. */
export function ResearchSales({ v, only, sells = true }: { v: PlayerView; only?: string; sells?: boolean }) {
  const [own, setOwn] = useState<OwnSale | null>(null), [open, setOpen] = useState<ForSale | null>(null), sale = v.me.researchSale, mine = (x: { product: string }): boolean => only === undefined || x.product === only;
  const rows = sells ? Object.entries(sale.own).map(([id, x]): OwnSale => ({ product: id, name: productOf(id), quality: qualityOf(v, id), ...x, waits: waitingValue(v, 'offerResearch', { product: id }, 'cents') !== undefined })).filter(mine) : [];
  const offers = sale.offers.map((o) => ({ product: o.product, name: productOf(o.product), seller: o.company, quality: o.quality, price: o.price })).filter(mine), lots = sale.lots.map((x) => ({ ...x, name: productOf(x.product) })).filter(mine);
  return (
    <>
      <OwnForSale rows={rows} open={setOwn} off={v.me.company.frozen} write={WRITE} />
      <ResearchForSale offers={offers} lots={lots} own={(id) => qualityOf(v, id)} pick={setOpen} write={WRITE} named={only === undefined} />
      {own && <SellWindow x={own} onClose={() => setOwn(null)} />}
      {open?.kind === 'offer' && <BuyWindow v={v} x={open.offer} onClose={() => setOpen(null)} />}
      {open?.kind === 'lot' && <BidWindow v={v} x={open.lot} onClose={() => setOpen(null)} />}
    </>
  );
}
function SellWindow({ x, onClose }: { x: OwnSale; onClose: () => void }) {
  const [n, setN] = useState(Math.round((x.ask ?? x.worth ?? 0) / 100)), args = { product: x.product as Product, cents: n * 100 }, p = useAsk(n > 0 ? effect('offerResearch', args) : null), { off, give } = useGive();
  return (
    <ActionWindow title="Sell research" cue={x.name} onClose={onClose} answer={p} missing={n > 0 ? null : ENTER} label={`ASK ${usd(args.cents)}`} order={{ name: 'offerResearch', args }}>
      <Stepper label="Price" value={n} set={setN} step={STEP} width={112} show={dollarText} />
      <Items items={list((x.cost ?? 0) > 0 && row('Still in the books', usd(x.book)), row('Gain before tax, if it sells', usd(args.cents - (x.book ?? 0), true), { kind: 'b' }), row('The government would pay if the company ended now', usd(x.worth)), you(SALE_WORDS.sell))} />
      {x.ask !== null && <button className="btn" disabled={off} onClick={() => { give({ name: 'offerResearch', args: { ...args, cents: null } }); onClose(); }}>TAKE IT OFF THE LIST</button>}
    </ActionWindow>
  );
}
const figures = (v: PlayerView, x: SaleOffer | SaleLot) => row('Our research', `${x.quality} of 100`, { from: String(qualityOf(v, x.product)), tone: 'good' });
function BuyWindow({ v, x, onClose }: { v: PlayerView; x: SaleOffer; onClose: () => void }) {
  const args = { product: x.product as Product, seller: x.seller.id, price: x.price ?? 0 }, p = usePriced('buyResearch', args, args.price);
  return (
    <ActionWindow title="Buy research" cue={x.name} onClose={onClose} answer={p} pay={{ ...p, rate: v.me.funding.rate }} label={`BUY IT · ${usd(x.price)}`} order={{ name: 'buyResearch', args: { ...args, ...creditOf(p.pay) } }}>
      <Items items={list(row('Sold by', x.seller.name), figures(v, x), row('You pay', usd(x.price), { kind: 'b' }), ...moneyRows(p.figures, p.pay.need), you(SALE_WORDS.buy))} dim={p.figures !== null && !p.current} />
    </ActionWindow>
  );
}
export function BidWindow({ v, x, onClose }: { v: PlayerView; x: SaleLot; onClose: () => void }) {
  const least = Math.ceil((x.least ?? 0) / 100), [n, setN] = useState(x.bid === null ? least : Math.round(x.bid / 100)), args = { lot: x.id, cents: n * 100 }, p = useAsk(n > 0 ? effect('bidResearch', args) : null), { off, give } = useGive(), cash = v.me.money.cash, short = cash === null ? null : shortBid(args.cents, cash, usd);
  return (
    <ActionWindow title="Bid for research" cue={x.name} onClose={onClose} answer={p} missing={n > 0 ? null : ENTER} label={`BID ${usd(args.cents)}`} order={{ name: 'bidResearch', args }}>
      <Stepper label="Our bid" note={`the lowest is ${usd(x.least)}`} value={n} set={setN} step={STEP} width={112} show={dollarText} />
      <Items items={list(figures(v, x), row('The auction closes in', many(x.weeksLeft ?? 0, 'week')), row('We pay, if we win', usd(args.cents), { kind: 'b' }), row('Company cash today', usd(cash)), short !== null && { say: short, tone: 'amber' }, you(SALE_WORDS.bid), you(SALE_WORDS.buy))} />
      {x.bid !== null && <button className="btn" disabled={off} onClick={() => { give({ name: 'bidResearch', args: { ...args, cents: null } }); onClose(); }}>WITHDRAW OUR BID</button>}
    </ActionWindow>
  );
}
