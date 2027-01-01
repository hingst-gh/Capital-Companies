/**
 * Freight carriers. A carrier is any company that runs Logistics Depots (M28). Each week the realm's shippers pay
 * freight into the realm's freight book at a published price level; at the end of the week that money is handed out:
 *  - land haul to the depots that had capacity, cheapest value first, each paid in proportion to what it asked;
 *  - sea and air legs to the owners of those lanes, up to the room of the lanes and of the terminals at both ends;
 *  - loading and unloading on those legs to the terminals: companies' own first, up to their room, then the cities', which
 *    are outside the realm;
 *  - whatever no company carrier could take to the public carrier, which sits outside the realm.
 * Shippers' cash out always equals carriers' cash in plus what the public carrier and the cities' terminals take.
 */
import type { ProductId } from '../data/recipes.ts';
import { RECIPES } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import { TRANSPORT } from '../data/transport.ts';
import type { LaneMode } from '../data/transport.ts';
import { tunedRecipes } from '../data/balance.ts';
import { distanceKm } from '../data/cities.ts';
import { post } from './ledger.ts';
import { badPaying, pay } from './paying.ts';
import type { Paying } from './paying.ts';
import { computersOf } from './realm.ts';
import type { GameState, Holding } from './state.ts';
import { qualityMult } from './market.ts';
import { blockCost, capacityOf, setLaneWorth } from './company.ts';
import { sellUnitPrice } from './tick.ts';
import { addBlock } from './rivals.ts';
import { handlingAt, isCoastal, linkCapacity, linkEnds, linkKey, linkShares, newHaulBook, ownerKey, pairKey, roomOfTerminal, terminalKey } from './routes.ts';
import type { HaulBook, Lane } from './routes.ts';
import { buildTerminals } from './terminals.ts';
import { badChoice, badCity } from './validate.ts';

const badMode = badChoice(Object.keys(TRANSPORT.lanes));

export const FREIGHT: ProductId = 'M28';
/** What the public carrier charges for one unit of Freight Capacity, in cents. */
export const publicRate = (): number => Math.round(TRANSPORT.unitBaseCents * TRANSPORT.publicPremium);

export function haulBook(s: GameState): HaulBook {
  const book = (s.haul ??= newHaulBook());
  if (!book.publicRoom) splitHandling(s, book);
  return book;
}
/**
 * A save from before terminals counted handling as lane fees. Takes it out of last week's traffic, and gives each city's
 * terminal room for what the lanes were really carrying, so that they do not lose it.
 */
function splitHandling(s: GameState, book: HaulBook): void {
  const caps = linkCapacity(book), want: Record<string, number> = {}, moved: Record<string, number> = {};
  for (const [link, cents] of Object.entries(book.lastWant ?? {})) {
    const laneShare = 1 / (1 + 2 * linkEnds(s, link).perEnd);
    want[link] = cents * laneShare;
    moved[link] = Math.min(cents, caps[link] ?? 0) * laneShare;
  }
  if (book.lastWant) book.lastWant = want;
  book.publicRoom = {};
  for (const [key, cents] of Object.entries(handlingAt(s, moved))) book.publicRoom[key] = Math.round(cents * TRANSPORT.publicKeepRoom);
}

const depots = (c: GameState) => c.facilities.filter((f) => f.recipe === FREIGHT && f.buildTicksLeft === 0 && !f.paused);
/** What a carrier asks for a unit of capacity, and that price for the quality (lower wins the work). */
export function carrierAsk(c: GameState, quality?: number): { ask: number; score: number } {
  const d = depots(c);
  const q = quality ?? (d.length ? d.reduce((a, f) => a + (f.lastQuality || K.marketQuality), 0) / d.length : K.marketQuality);
  const ask = sellUnitPrice(c, FREIGHT, q);
  return { ask, score: ask / qualityMult(FREIGHT, q) };
}

/** Shares `want` among bidders cheapest first; bidders within the tie band split by what they have. Returns what each gets. */
function allot(bids: { score: number; has: number }[], want: number): number[] {
  const got = bids.map(() => 0);
  const order = bids.map((_, i) => i).sort((x, y) => bids[x].score - bids[y].score || x - y);
  let rest = want;
  for (let a = 0; a < order.length && rest > 0;) {
    let b = a + 1;
    while (b < order.length && bids[order[b]].score - bids[order[a]].score <= K.priceTieBand * bids[order[a]].score) b++;
    const group = order.slice(a, b);
    const total = group.reduce((x, i) => x + bids[i].has, 0), pot = rest;
    if (total > 0) for (const i of group) { const q = Math.min(bids[i].has, Math.floor((pot * bids[i].has) / total)); got[i] += q; rest -= q; }
    for (const i of group) { const q = Math.min(bids[i].has - got[i], rest); if (q > 0) { got[i] += q; rest -= q; } }
    a = b;
  }
  return got;
}

/**
 * Start of the week: clears the week's freight tallies and tells each carrier how much land freight it can expect,
 * from last week's traffic and everyone's asking price. A carrier asking more than the public carrier gets none.
 */
export function planHaul(s: GameState, companies: GameState[], tick: number): void {
  const book = haulBook(s);
  // What was bought since the last tick has paid its freight already: the week starts from that.
  Object.assign(book, book.early ?? { paid: 0, linkCents: {}, linkWant: {}, pair: {} });
  delete book.early;
  const want = Math.floor((book.last?.landUnits ?? 0) * TRANSPORT.demandHeadroom);
  const bids = companies.map((c) => {
    let has = 0;
    for (const f of depots(c)) has += capacityOf(f, tick);
    const score = has > 0 ? carrierAsk(c).score : Infinity;
    return { score, has: score <= publicRate() ? has : 0 };
  });
  const got = allot(bids, want);
  companies.forEach((c, i) => { if (got[i] > 0) c.haulPlan = got[i]; else delete c.haulPlan; });
}

export interface CarrierRun { c: GameState; pool: Map<ProductId, Holding>; revenue: number }

/** End of the week: pays out the freight book and publishes next week's price level and lane room. `still`: companies that stand still, whose lanes and terminals work on but whose depots do not. */
export function settleHaul(s: GameState, runs: CarrierRun[], still: CarrierRun[] = []): void {
  const book = haulBook(s);
  const week = { paid: book.paid, carriers: 0, lanes: 0, terminals: 0, public: 0, cityTerminals: 0, landUnits: 0, hauledUnits: 0 };
  const caps = linkCapacity(book);
  const byOwner = new Map<string, CarrierRun>();
  for (const r of [...runs, ...still]) byOwner.set(ownerKey(r.c), r);
  let left = book.paid;
  for (const r of [...runs, ...still]) if (r.c.laneFees) r.c.laneFees = {};
  // Sea and air legs: each link's fees go to its lanes by size, up to the room they and the terminals have. What does not
  // fit, handling included, goes by truck.
  const share = linkShares(s, book.linkCents, caps, book.index), moved: Record<string, number> = {};
  for (const key of Object.keys(book.linkCents).sort()) {
    const pot = Math.min(left, Math.floor(book.linkCents[key] * share[key]), Math.floor((caps[key] ?? 0) * book.index));
    if (pot <= 0) continue;
    moved[key] = pot;
    const lanes = book.lanes.filter((l) => linkKey(l.mode, l.a, l.b) === key);
    const levels = lanes.reduce((a, l) => a + l.level, 0);
    for (const l of lanes) {
      const run = byOwner.get(l.owner);
      const fee = Math.floor((pot * l.level) / levels);
      if (!run || fee <= 0) continue;
      const c = run.c, running = Math.round(fee * TRANSPORT.lanes[l.mode].runningShare);
      post(c.ledger, { cash: fee, revenue: -fee }, c.cf, 'operating');
      if (running > 0) post(c.ledger, { maintenance: running, cash: -running }, c.cf, 'operating');
      run.revenue += fee; left -= fee; week.lanes += fee;
      const lf = (c.laneFees ??= {}); lf[l.id] = fee;
    }
  }
  // Handling on those legs: company terminals work first, sharing by their room, and the city's own takes the rest, which
  // leaves the realm. It comes off before the land haul is worked out, or it would count as truck freight.
  book.lastTermPaid = {};
  for (const t of book.terminals ?? []) t.last = { fee: 0, upkeep: 0, wages: 0, depreciation: 0, propertyTax: 0, rent: 0 };
  for (const [key, due] of Object.entries(handlingAt(s, moved))) {
    const fee = Math.min(left, Math.floor(due));
    if (fee <= 0) continue;
    left -= fee; week.cityTerminals += fee;
    book.lastTermPaid[key] = fee;
    const own = (book.terminals ?? []).filter((t) => terminalKey(t.kind, t.city) === key && byOwner.has(t.owner));
    const room = own.reduce((a, t) => a + roomOfTerminal(t), 0);
    if (room <= 0) continue;
    const theirs = Math.min(fee, Math.floor(room * book.index));
    for (const t of own) {
      const part = Math.floor((theirs * roomOfTerminal(t)) / room);
      if (part <= 0) continue;
      const run = byOwner.get(t.owner)!, c = run.c, upkeep = Math.round(part * TRANSPORT.terminals[t.kind].upkeepShare);
      post(c.ledger, { cash: part, revenue: -part }, c.cf, 'operating');
      if (upkeep > 0) post(c.ledger, { maintenance: upkeep, cash: -upkeep }, c.cf, 'operating');
      run.revenue += part; week.terminals += part; week.cityTerminals -= part;
      if (t.last) { t.last.fee = part; t.last.upkeep = upkeep; }
    }
  }
  // Lanes are written off over their life.
  for (const l of book.lanes) {
    const run = byOwner.get(l.owner);
    const d = Math.min(l.book - l.accumDep, Math.ceil(l.book / TRANSPORT.laneLifeTicks));
    if (run && d > 0) { l.accumDep += d; post(run.c.ledger, { depreciation: d, accumDep: -d }); }
  }
  // Land haul: the rest of what shippers paid, in units of Freight Capacity at this week's price level.
  const unitCents = TRANSPORT.unitBaseCents * book.index;
  const work = Math.floor((left * 1000) / unitCents);
  week.landUnits = work;
  const offers = runs.map((r) => {
    const h = r.pool.get(FREIGHT);
    if (!h || h.qty <= 0) return { score: Infinity, has: 0, ask: 0 };
    const a = carrierAsk(r.c, h.quality);
    return { score: a.score, ask: a.ask, has: a.score <= publicRate() ? h.qty : 0 };
  });
  const got = allot(offers, work);
  const hauled = got.reduce((a, b) => a + b, 0);
  // Each is paid in proportion to what it asked for what it carried; the public carrier asks its own rate for the rest.
  let asked = (work - hauled) * publicRate();
  got.forEach((q, i) => { if (q > 0) asked += q * offers[i].ask; });
  const pot = left;
  runs.forEach((r, i) => {
    const q = got[i];
    if (q <= 0) return;
    const c = r.c, h = r.pool.get(FREIGHT)!;
    const fee = Math.min(left, Math.floor((pot * q * offers[i].ask) / asked));
    const cost = q >= h.qty ? h.cost : Math.round((h.cost * q) / h.qty);
    h.qty -= q; h.cost -= cost;
    if (fee > 0) post(c.ledger, { cash: fee, revenue: -fee }, c.cf, 'operating');
    if (cost > 0) post(c.ledger, { cogs: cost, inventory: -cost });
    const fl = (c.flows[FREIGHT] ??= { produced: 0, sold: 0, bought: 0, imported: 0, revenue: 0, avgPrice: 0 });
    fl.sold += q; fl.revenue += fee; fl.avgPrice = Math.round((fee * 1000) / q);
    fl.norm = (fl.norm ?? 0) + fee / qualityMult(FREIGHT, h.quality);
    r.revenue += fee; left -= fee; week.carriers += fee;
    c.hauled = q;
  });
  for (const r of runs) if (!(got[runs.indexOf(r)] > 0)) delete r.c.hauled;
  week.hauledUnits = hauled;
  // The public carrier keeps the rest. It is outside the realm, as the cities' terminals are, so this money leaves.
  week.public = left + week.cityTerminals;
  if (s.wanted) s.wanted[FREIGHT] = (s.wanted[FREIGHT] ?? 0) + work;
  // Next week's price level: what a unit of land haul really cost this week, public carrier included.
  if (work > 0) {
    const target = asked / work / TRANSPORT.unitBaseCents;
    book.index = Math.min(TRANSPORT.publicPremium, Math.max(TRANSPORT.indexFloor, book.index + TRANSPORT.indexBlend * (target - book.index)));
  }
  // Next week's room: the share of each link's traffic that its lanes and the terminals at both ends can take.
  const want: Record<string, number> = {};
  for (const key of Object.keys(caps)) want[key] = book.linkWant[key] ?? 0;
  book.fill = linkShares(s, want, caps);
  book.lastTermWant = handlingAt(s, want);
  book.lastWant = book.linkWant; book.lastPair = book.pair;
  book.last = week;
}

/**
 * Computer-run carriers follow the freight. Monthly, while the public carrier hauls more than its share and their depots
 * are busy, the richest adds depots for part of the gap. Quarterly, one builds ports and airfields where companies handle
 * less than their share, and opens or extends the sea or air lane with the most traffic waiting for room.
 */
export function carrierStep(s: GameState): void {
  const book = s.haul, last = book?.last;
  if (!book || !last || (s.tick + 1) % K.ticksPerMonth !== 0) return;
  const carriers = computersOf(s).filter((r) => depots(r).length > 0).sort((a, b) => b.ledger.cash - a.ledger.cash);
  if (!carriers.length) return;
  const gap = last.landUnits * TRANSPORT.aiCoverage - last.hauledUnits;
  if (gap > 0 && carriers.every((c) => depots(c).every((f) => f.lastUtil > 0.9)) && carrierAsk(carriers[0]).score <= publicRate()) {
    const c = carriers[0], per = tunedRecipes()[FREIGHT].capacityMilli;
    const afford = Math.floor((c.ledger.cash * 0.5) / blockCost(FREIGHT, 1, 1));
    const count = Math.min(afford, Math.max(1, Math.round((gap * TRANSPORT.aiGapStep) / per)));
    const home = depots(c).reduce((a, b) => ((b.count ?? 1) > (a.count ?? 1) ? b : a)).city ?? 0;
    if (count > 0) addBlock(c, FREIGHT, home, count, true);
  }
  if ((s.tick + 1) % K.ticksPerQuarter !== 0) return;
  buildTerminals(s, carriers[0]);
  let best: { mode: LaneMode; a: number; b: number; unmet: number; room: number } | null = null;
  const caps = linkCapacity(book);
  const n = s.cities?.length ?? 0;
  for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) for (const mode of ['sea', 'air'] as LaneMode[]) {
    const q = laneQuote(s, mode, a, b);
    if (q.error) continue;
    // No use in a lane that the ports or airfields at its ends have no room for.
    const cap = caps[linkKey(mode, a, b)] ?? 0, unmet = q.traffic - cap, room = Math.min(q.traffic, q.reach) - cap;
    if (room >= TRANSPORT.lanes[mode].capacityCents && (!best || unmet > best.unmet)) best = { mode, a, b, unmet, room };
  }
  if (!best) return;
  const t = TRANSPORT.lanes[best.mode];
  const c = carriers[0];
  const levels = Math.min(TRANSPORT.laneMaxLevel, Math.floor((c.ledger.cash * 0.5) / t.capexCents), Math.max(1, Math.floor(Math.min(best.room, best.unmet * TRANSPORT.aiLaneStep) / t.capacityCents)));
  if (levels > 0) addLane(s, c, best.mode, best.a, best.b, levels);
}

function addLane(s: GameState, c: GameState, mode: LaneMode, a: number, b: number, levels: number): Lane {
  const book = haulBook(s);
  const cost = TRANSPORT.lanes[mode].capexCents * levels;
  post(c.ledger, { ppe: cost, cash: -cost }, c.cf, 'investing');
  let lane = book.lanes.find((l) => l.owner === ownerKey(c) && l.mode === mode && l.a === Math.min(a, b) && l.b === Math.max(a, b));
  if (lane) { lane.level += levels; lane.book += cost; }
  else { lane = { id: book.nextLaneId++, mode, a: Math.min(a, b), b: Math.max(a, b), owner: ownerKey(c), level: levels, book: cost, accumDep: 0, opened: s.tick }; book.lanes.push(lane); }
  book.net++;
  return lane;
}

export interface LaneQuote {
  error?: string;
  km: number;
  /** Cents for one more level, and the freight it carries a week at the base rate. */
  cost: number;
  capacity: number;
  /** Lane fees a week, in cents at the base rate, that last week's traffic between the two cities would have paid with room for all. */
  traffic: number;
  /** The part of that traffic the terminals at both ends have room for, next to the other lanes they serve. */
  reach: number;
  /** Room every carrier already has on this link. */
  room: number;
  /** The lane leg's price against trucking the same distance (0.6 = 40% cheaper), for goods charged by size. */
  priceRatio: number;
}

/** What a sea or air lane between two cities would cost and carry, judged on last week's direct traffic between them. */
export function laneQuote(s: GameState, mode: LaneMode, a: number, b: number): LaneQuote {
  const t = TRANSPORT.lanes[mode];
  const A = s.cities?.[a], B = s.cities?.[b];
  const q: LaneQuote = { km: 0, cost: t.capexCents, capacity: t.capacityCents, traffic: 0, reach: 0, room: 0, priceRatio: 1 };
  if (!A || !B || a === b) return { ...q, error: 'Pick two different cities.' };
  q.km = distanceKm(A, B);
  if (mode === 'sea' && !(isCoastal(A) && isCoastal(B))) return { ...q, error: 'A sea lane needs a coastal city at both ends.' };
  q.priceRatio = (t.perKm * q.km + t.terminalKm) / q.km;
  if (q.priceRatio >= 1) return { ...q, error: `Too short: over ${Math.round(q.km)} km a truck is cheaper.` };
  const book = s.haul;
  const key = linkKey(mode, a, b);
  q.room = book ? linkCapacity(book)[key] ?? 0 : 0;
  // An open link knows its traffic, feeder legs included. A new one is judged on what moved directly between the two cities.
  // One that ran a whole week and got nothing has no traffic: goods found a cheaper way.
  const pair = book?.fill[key] === undefined ? book?.lastPair?.[pairKey(a, b)] : undefined;
  q.traffic = Math.round(book?.lastWant?.[key] ?? (pair ? (mode === 'air' ? pair[1] : pair[0]) * t.perKm : 0));
  if (book) q.reach = Math.floor(q.traffic * linkShares(s, { ...book.lastWant, [key]: q.traffic }, { ...linkCapacity(book), [key]: Infinity })[key]);
  return q;
}

/** The player's lanes. */
export function lanesOf(s: GameState): Lane[] {
  return (s.haul?.lanes ?? []).filter((l) => l.owner === ownerKey(s));
}

/** Opens a sea or air lane between two cities, or adds a level to one we already run. Needs a working depot at one end. */
export function openLane(s: GameState, mode: LaneMode, a: number, b: number, opts: Paying = {}): string | null {
  const bad = badMode(mode) ?? badCity(s, a) ?? badCity(s, b) ?? badPaying(opts);
  if (bad) return bad;
  const q = laneQuote(s, mode, a, b);
  if (q.error) return q.error;
  if (!depots(s).some((f) => (f.city ?? 0) === a || (f.city ?? 0) === b)) return `Needs a working ${RECIPES[FREIGHT].facilityName} in one of the two cities.`;
  const mine = lanesOf(s).find((l) => l.mode === mode && l.a === Math.min(a, b) && l.b === Math.max(a, b));
  if (mine && mine.level >= TRANSPORT.laneMaxLevel) return 'This lane is at its largest size.';
  const refused = pay(s, q.cost, opts.credit);
  if (refused) return refused;
  addLane(s, s, mode, a, b, 1);
  return null;
}

/** What our lanes would fetch if closed today: the same value closing them pays. Lenders count it. */
export function laneWorth(s: GameState): number {
  return lanesOf(s).reduce((a, l) => a + Math.round((l.book - l.accumDep) * TRANSPORT.laneRecovery), 0);
}
setLaneWorth(laneWorth);
/** Closes one of our lanes and sells what can be sold. */
export function closeLane(s: GameState, id: number): string | null {
  const book = s.haul;
  const l = book?.lanes.find((x) => x.id === id && x.owner === ownerKey(s));
  if (!book || !l) return 'No such lane.';
  const net = l.book - l.accumDep, proceeds = Math.round(net * TRANSPORT.laneRecovery);
  post(s.ledger, { cash: proceeds, accumDep: l.accumDep, disposal: net - proceeds, ppe: -l.book }, s.cf, 'investing');
  book.lanes = book.lanes.filter((x) => x !== l);
  book.net++;
  delete s.laneFees?.[id];
  return null;
}
