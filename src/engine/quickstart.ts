/**
 * What helps a new founder get going, and starting over. All of it happens between two ticks, on the player's word:
 *
 *  - Finish now: construction under way is done at once, and so is the company's first round of land surveys. Only in a founder's first
 *    days (`welcomeLeft`). Later rounds take their time, so nobody can search again and again in a day until a good find turns up.
 *  - Source Now: buys at once what the coming tick would buy for this company, under the player's own settings, at the prices of the
 *    last tick. Free and without limit in the first days; after them a use a day, at a premium for speed.
 *    It spends cash. The credit line is used only as far as the player says for that purchase.
 *    Every building that can then starts on the goods at once and shows up to a week's output.
 *  - A complete wipe of the account, which starts a new founder with new first days.
 *
 * Source Now is a stated exception to the rule that company activity resolves on the 6-hour tick, wanted by the owner. It keeps to it in
 * substance: an early trade counts in the figures, overhead and tax of the tick that follows, once, and what is made early is taken back
 * at the tick and made again in the ordinary way, so starting early changes nothing that lasts.
 *
 * Each order runs the same code as its preview, which works on a copy of the world.
 */
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { K } from '../data/constants.ts';
import type { FeatureId } from '../data/features.ts';
import { portfolioWorth } from './brokerage.ts';
import { capacityOf, creditAvailable } from './company.ts';
import { debtOf } from './credit.ts';
import { post } from './ledger.ts';
import { badPaying } from './paying.ts';
import type { Paying } from './paying.ts';
import { isCrop } from './physical.ts';
import { resetPreview, startAgain } from './progression.ts';
import { noteDeal } from './deals.ts';
import { grantOffer, grantWait } from './grants.ts';
import type { GrantReserveView } from './grants.ts';
import type { ResetPreview } from './progression.ts';
import { companyById, runningOf, trialWorld, worldOf } from './realm.ts';
import { terminalsOf } from './routes.ts';
import { founderOf, newFounder } from './skills.ts';
import type { Founder } from './skills.ts';
import { companyNameOf, holdingOf, takeBackBatches } from './state.ts';
import type { AheadBatch, Facility, GameState } from './state.ts';
import { betweenTicks, inWorkOrder, inputOffers, inputOrders, placeOf, weeklyNeeds, workAhead } from './tick.ts';
import type { EarlyFill, InputOffer } from './tick.ts';
import { isStore, merchOf } from '../data/retail.ts';
import { setBySuggestion } from './stock.ts';
import { endSurvey, inFirstRound } from './survey.ts';
import { badFields } from './validate.ts';

type Result = string | null;
const OVER = 'The welcome boost has ended.';
const weeks = (n: number): string => `${n} week${n === 1 ? '' : 's'}`;

/** Ticks left of a founder's first days: 0 once they are over, and for a company without a founder. */
export function welcomeLeft(s: GameState): number {
  return s.ai ? 0 : Math.max(0, (s.founder?.welcomeUntil ?? 0) - s.tick);
}

// --- finish now ----------------------------------------------------------------------------------
/** Something being built: a building (new, or closed for an expansion or automation), an upgrade going into one, or works on a terminal. Or a land survey under way. */
export type BuildTarget = { kind: 'building' | 'terminal' | 'survey'; id: number } | { kind: 'feature'; id: number; feature: FeatureId };
export interface BuildUnderWay { target: BuildTarget; /** What the building makes or the survey looks for; nothing for a terminal. */ recipe?: ProductId; city: number; weeksLeft: number }
export interface FinishPreview { refusal: string | null; /** Ticks the boost still runs. */ left: number; items: BuildUnderWay[] }

/** Everything of the player's that is still being built, with the weeks it normally has left. Upgrades being taken out are not on it: they add nothing. Surveys are on it only when they can be finished: in the first days, those of the first round. */
export function finishNowPreview(s: GameState): FinishPreview {
  const items: BuildUnderWay[] = [], left = welcomeLeft(s);
  if (!s.ai) {
    for (const f of s.facilities) {
      if (f.buildTicksLeft > 0) items.push({ target: { kind: 'building', id: f.id }, recipe: f.recipe, city: f.city ?? 0, weeksLeft: f.buildTicksLeft });
      for (const x of f.features ?? []) if (x.ticksLeft > 0 && !x.leaving) items.push({ target: { kind: 'feature', id: f.id, feature: x.id }, recipe: f.recipe, city: f.city ?? 0, weeksLeft: x.ticksLeft });
    }
    for (const t of terminalsOf(s)) if (t.adding && t.adding.ticksLeft > 0) items.push({ target: { kind: 'terminal', id: t.id }, city: t.city, weeksLeft: t.adding.ticksLeft });
    if (left > 0 && inFirstRound(s)) for (const x of s.surveys!) if (x.ticksLeft > 0) items.push({ target: { kind: 'survey', id: x.id }, recipe: x.recipe, city: x.city, weeksLeft: x.ticksLeft });
  }
  return { refusal: left > 0 ? null : `${OVER} Building takes its normal time.`, left, items };
}
/** Finishes one thing under way, for free: what is built works at the coming tick, and a round of surveys can be reviewed once all of it is back. Nothing but its timer changes, and the player is told of a round that is back. */
export function finishNow(s: GameState, target: BuildTarget): Result {
  const bad = badFields(target, {});
  if (bad) return bad;
  const { refusal, items } = finishNowPreview(s);
  if (refusal) return refusal;
  const same = (t: BuildTarget): boolean => t.kind === target.kind && t.id === target.id && (t.kind !== 'feature' || t.feature === (target as typeof t).feature);
  if (!items.some((x) => same(x.target))) {
    if (target.kind !== 'survey') return 'Nothing is being built there';
    return s.surveys?.some((x) => x.id === target.id && x.ticksLeft > 0) ? "Only a company's first surveys can be finished at once" : 'No such survey is under way';
  }
  if (target.kind === 'survey') { endSurvey(s, target.id); return null; }
  if (target.kind === 'terminal') { terminalsOf(s).find((t) => t.id === target.id)!.adding!.ticksLeft = 0; return null; }
  const f = s.facilities.find((x) => x.id === target.id)!;
  if (target.kind === 'feature') { const { feature } = target; f.features!.find((x) => x.id === feature && !x.leaving)!.ticksLeft = 0; }
  else f.buildTicksLeft = 0;
  return null;
}

// --- source now ----------------------------------------------------------------------------------
export interface SourceOffer {
  from: string; kind: InputOffer['kind']; /** The id of the company that sells it, and the city it comes from. */ seller?: string; city?: number;
  /** One of the buyer's own used machines, which costs its freight alone. */
  own?: true;
  /** Milli-units bought, and per unit: the price, the speed premium on it and the freight, in cents. */
  qty: number; unit: number; premium: number; freight: number;
  quality: number;
  /** All of it delivered, in cents, and what of that is the premium and the freight. */
  cost: number; premiumCost: number; freightCost: number;
}
export type ShortReason = 'limits' | 'scarce' | 'share' | 'cash' | 'whole' | 'none';
export interface SourceLine {
  product: ProductId;
  /** The building type that uses it, and for machines the building they go into. */
  recipe: ProductId; facility?: number;
  /** Milli-units the coming tick would try to buy, and what is bought now. */
  wanted: number; got: number;
  /** Milli-units it did not import because better goods are about that wait for the tick: only the coming week's need is imported then. */
  leftForTick: number;
  offers: SourceOffer[]; cost: number;
  /** Companies have too little to spare of it, so it came from the import desk alone. */
  scarce: boolean;
  /** Why the order is not filled. Empty when it is. */
  short: { reason: ShortReason; text: string }[];
}
export interface SourcePreview {
  /** Why pressing now would do nothing, or null. */
  refusal: string | null;
  /** Whether a use is available, the ticks to the next one, and the ticks left in which it is free and without limit. */
  available: boolean; wait: number; welcome: number;
  lines: SourceLine[];
  /** Inputs that cannot be stored, so they are bought as they are used. */
  atTick: { product: ProductId; text: string }[];
  /** What the buildings make at once from the stock on hand, in the order they work in. */
  batches: BatchPreview[];
  /** Cents for the goods at their sellers' prices, for speed, for freight, and in all. */
  goods: number; premium: number; freight: number; total: number;
  /** Cents in cash now, what the order would cost if money were no limit, and how much of that cash does not cover. */
  cash: number; fullCost: number; cashShort: number;
  /** Cents of the credit line that could be used, and what this order draws of it at the credit given. */
  creditAvailable: number; creditUsed: number;
  /** Cents in cash after the order, and everything the company owes to lenders before and after it. */
  cashAfter: number; debt: number; debtAfter: number;
}
/** `credit`: the most to draw from the credit line for this purchase, in cents. Without it only cash is spent. */
export type SourceOptions = Paying;
/** What one building makes ahead of the coming tick. */
export interface BatchPreview {
  facility: number; recipe: ProductId;
  /** Milli-units it stands ahead by after the press, never more than its coming week makes, and how much of that an earlier press had made. */
  units: number; already: number;
  quality: number;
  /** Cents the goods are booked at: the stock in them, in all and per unit. Wages, power and services join at the tick. */
  cost: number; unitCost: number;
}
type Sourced = Pick<SourcePreview, 'lines' | 'atTick' | 'batches'>;

/** Ticks until Source Now can be used again. */
export function sourceWait(s: GameState): number {
  const last = s.founder?.sourcedTick;
  return welcomeLeft(s) > 0 || last === undefined ? 0 : Math.max(0, last + K.sourceNowEveryTicks - s.tick);
}
/** What every company needs of a product in a week: as the last tick counted it, or counted now in a world that has not had one. */
function needsOfRealm(s: GameState): NonNullable<GameState['realmNeeds']> {
  if (s.realmNeeds) return s.realmNeeds;
  const out: NonNullable<GameState['realmNeeds']> = {}, world = worldOf(s);
  for (const c of runningOf(world)) for (const [id, n] of weeklyNeeds(c, world.tick + 1)) out[id] = (out[id] ?? 0) + n;
  return out;
}
/** Buys everything the company would order at the coming tick: machines first, since a building without them needs no inputs. Changes the state it is given. */
function buyAll(s: GameState, credit: number): Pick<Sourced, 'lines' | 'atTick'> {
  const needs = needsOfRealm(s), lines: SourceLine[] = [];
  setBySuggestion(s); // as the coming tick will
  return betweenTicks(s, welcomeLeft(s) > 0 ? 0 : K.sourceNowPremium, credit, (desk) => {
    /** Runs one order under the rules on scarce goods and on how much one company may take, and writes down what came of it. */
    const place = (product: ProductId, recipe: ProductId, order: () => EarlyFill | null, f?: Facility): void => {
      const { units: spare, lots } = desk.spareOf(product, f), line = Math.ceil(K.sourceNowScarceWeeks * (needs[product] ?? 0)), scarce = spare < line;
      const before = desk.took[product], share = Math.floor((before?.spare ?? spare) * K.sourceNowShare) - (before?.units ?? 0);
      // Each lot's part of a seller's stock is rounded down, so a sale can lower what is on show by a hair more than it took.
      const room = scarce ? 0 : Math.max(0, Math.min(share, spare - line - lots));
      desk.allow(room, !scarce);
      const fill = order();
      if (!fill || fill.wanted <= 0) return;
      const local = fill.bought.reduce((a, x) => a + (x.offer.kind === 'company' && !x.offer.own ? x.units : 0), 0), got = fill.bought.reduce((a, x) => a + x.units, 0);
      if (local > 0) desk.took[product] = { spare: before?.spare ?? spare, units: (before?.units ?? 0) + local };
      const short: SourceLine['short'] = [], left = fill.held;
      const later = left > 0 ? `. Imports cover this week's work and ${Math.max(1, Math.round(left / 1000)).toLocaleString('en-US')} ${RECIPES[product].unitLabel} are left for the tick` : '';
      if (got < fill.wanted) {
        const why = (reason: ShortReason, text: string): void => { short.push({ reason, text }); };
        if (fill.ruledOut > 0) why('limits', `Our limits ruled out ${fill.ruledOut} offer${fill.ruledOut === 1 ? '' : 's'}`);
        if (scarce) why('scarce', `It is scarce this week, so what other companies have waits for the tick${later}`);
        else if (spare > 0 && local + fill.parts >= room) why('share', `We have taken all that one company may take of it before the tick${later}`);
        if (fill.broke) why('cash', credit > 0 ? 'Not enough cash, even with the credit allowed for this order' : 'Not enough cash');
        if (fill.parts > 0) why('whole', 'Only whole machines are bought early, the rest is left for the tick');
        if (!short.length) why('none', 'Nothing more is on offer');
      }
      const offers = fill.bought.map(({ offer: o, units, cost, premium, freight }): SourceOffer => ({ from: o.from, kind: o.kind, ...(o.kind === 'company' ? { seller: o.seller, city: o.city } : {}), ...(o.own ? { own: true as const } : {}), qty: units, unit: o.own ? 0 : o.unit - (o.premium ?? 0), premium: o.premium ?? 0, freight: o.freight, quality: o.quality, cost: cost + freight, premiumCost: premium, freightCost: freight }));
      lines.push({ product, recipe, ...(f ? { facility: f.id } : {}), wanted: fill.wanted, got, leftForTick: left, offers, cost: offers.reduce((a, o) => a + o.cost, 0), scarce, short });
    };
    for (const f of inWorkOrder(s)) place(RECIPES[f.recipe].maintenanceOemId, f.recipe, () => desk.machines(f), f);
    const { orders, unstored } = inputOrders(s), week = weeklyNeeds(s, s.tick + 1);
    // A crumb of an input is not worth a place on the list: the tick buys it.
    for (const { id, by } of orders) for (const [recipe, units] of by) if (units >= K.sourceNowMinShare * (week.get(id) ?? 0)) place(id, recipe, () => desk.input(id, units, recipe));
    return { lines, atTick: unstored.map((product) => ({ product, text: `${RECIPES[product].name} is bought as it is used, at the tick` })) };
  });
}
/** Works out one building's coming week on a copy of the world, from the stock on hand. Null when it would make nothing that can be stored. */
function planBatch(s: GameState, f: Facility): AheadBatch | null {
  if (f.buildTicksLeft > 0 || f.paused || isStore(f.recipe) || isCrop(f.recipe) || !RECIPES[f.recipe].storable || capacityOf(f, s.tick + 1) <= 0) return null;
  const c = trialWorld(s), stocked = Object.keys(s.inv) as ProductId[], places = new Map(stocked.map((id) => [id, [...placeOf(c, id)]]));
  const { made, quality } = workAhead(c, c.facilities.find((x) => x.id === f.id)!);
  if (made <= 0) return null;
  const had = s.inv[f.recipe], used: AheadBatch['used'] = [];
  for (const id of stocked) {
    const h = s.inv[id]!, left = c.inv[id]!;
    if (id === f.recipe || left.qty >= h.qty) continue;
    used.push({ id, lot: { qty: h.qty - left.qty, cost: h.cost - left.cost, quality: h.quality }, at: places.get(id)!.map((n, i) => n - (c.invAt![id]![i] ?? 0)) });
  }
  return { facility: f.id, product: f.recipe, city: f.city ?? 0, goods: { qty: made, cost: used.reduce((a, u) => a + u.lot.cost, 0), quality }, was: had ? { qty: had.qty, quality: had.quality } : null, used };
}
/** Takes back what was made ahead, and says how much that was at each building. */
function takeBack(s: GameState): Map<number, number> {
  const before = new Map((s.ahead ?? []).map((b) => [b.facility, b.goods.qty]));
  takeBackBatches(s);
  return before;
}
/**
 * Starts the coming week in every building that can: stock on hand goes in and up to a week's goods stand in stock. They are not for sale
 * yet, and no wages, wear or skill come of it. When the tick begins the goods go back into what they were made of and the week runs as if
 * they had not been made, so the game is the same to the cent. What was made ahead before is taken back first, so nothing gets further
 * than one week ahead. Not an order of its own: it is the second half of Source Now.
 */
export function startProduction(s: GameState, before = takeBack(s)): BatchPreview[] {
  const out: BatchPreview[] = [];
  for (const f of inWorkOrder(s)) {
    const b = planBatch(s, f);
    if (!b) continue;
    const { product, city, goods, used } = b;
    for (const { id, lot, at } of used) {
      const h = holdingOf(s, id), row = placeOf(s, id);
      h.qty -= lot.qty; h.cost -= lot.cost;
      at.forEach((n, i) => { row[i] -= n; });
    }
    const h = holdingOf(s, product), row = placeOf(s, product);
    h.quality = (h.quality * h.qty + goods.quality * goods.qty) / (h.qty + goods.qty);
    h.qty += goods.qty; h.cost += goods.cost;
    row[city] = (row[city] ?? 0) + goods.qty;
    (s.ahead ??= []).push(b);
    out.push({ facility: f.id, recipe: product, units: goods.qty, already: Math.min(goods.qty, before.get(f.id) ?? 0), quality: goods.quality, cost: goods.cost, unitCost: Math.round((goods.cost * 1000) / goods.qty) });
  }
  return out;
}
/** Buys, and unless told not to starts production on what is in stock. Only for `sourceNow`, its preview and tests: it checks nothing. */
export function runSource(s: GameState, { credit = 0, start = true }: SourceOptions & { start?: boolean } = {}): Sourced {
  // Goods made ahead by an earlier press go back first, so that orders count the stock as the tick will find it.
  const before = takeBack(s), bought = buyAll(s, credit);
  return { ...bought, batches: start ? startProduction(s, before) : [] };
}
/** Gives a company more cash than anything costs, for a copy that is thrown away. */
const flush = (s: GameState): void => post(s.ledger, { cash: 1e13, paidIn: -1e13 }, s.cf, 'financing');
/**
 * Source Now for a company with money to spare: once as the world is, and once as if no other company could run out, nor one buyer's part of
 * their goods be used up. Where both say the same, the first tells nothing about what the sellers have in stock. Changes nothing.
 */
export function sourceBothWays(s: GameState): { real: Sourced; plenty: Sourced } {
  const c = trialWorld(s), full = trialWorld(s);
  flush(c); flush(full);
  for (const id of new Set(full.facilities.flatMap((f) => [RECIPES[f.recipe].maintenanceOemId, ...RECIPES[f.recipe].inputs.map((x) => x.productId), ...(isStore(f.recipe) ? merchOf(f.recipe) : [])]))) {
    // Used machines are on no such list without a building that could take them.
    for (const o of inputOffers(full, id)) if (o.seller !== undefined) { const by = companyById(worldOf(full), o.seller)!; holdingOf(by, id).qty += PLENTY; placeOf(by, id)[o.city!] += PLENTY; }
    for (const by of runningOf(worldOf(full))) if (by !== full) for (const x of by.usedMachines ?? []) if (x.product === id && x.units > 0) x.units += PLENTY;
  }
  return { real: runSource(c), plenty: runSource(full) };
}
/** More milli-units than anybody could want in a week, and few enough to stay exact. */
const PLENTY = 1e13;
/** The reason an order falls short without the number in it, which would tell how much there was to buy. */
export const withoutAmount = (text: string): string => text.replace(/ and [\d,]+ [^.]* are left for the tick/, ' and the rest is left for the tick');

/** What Source Now would buy at this moment, from whom and for how much, what it could not, and what would be made at once. Changes nothing. */
export function sourceNowPreview(s: GameState, opts: SourceOptions = {}): SourcePreview {
  const wait = sourceWait(s), welcome = welcomeLeft(s), idle = s.ai || s.frozen, available = !idle && wait === 0;
  const bad = badPaying(opts), credit = bad ? 0 : opts.credit ?? 0, after = trialWorld(s), cash = s.ledger.cash, debt = debtOf(s) + 0;
  const { lines, atTick, batches }: Sourced = idle ? { lines: [], atTick: [], batches: [] } : runSource(after, { credit });
  let premium = 0, freight = 0, total = 0;
  for (const l of lines) for (const o of l.offers) { total += o.cost; freight += o.freightCost; premium += o.premiumCost; }
  let fullCost = total;
  if (lines.some((l) => l.short.some((x) => x.reason === 'cash'))) {
    // The same order in a company with money to spare.
    const rich = trialWorld(s);
    flush(rich);
    fullCost = runSource(rich, { start: false }).lines.reduce((a, l) => a + l.cost, 0);
  }
  const refusal = bad ? bad : s.ai ? 'Only a player can source early'
    : s.frozen ? 'The company stands still until the week after you rejoin the world'
    : !available ? `Source Now can be used again in ${weeks(wait)}`
    : lines.some((l) => l.got > 0) || batches.some((b) => b.units > b.already) ? null
    : !lines.length ? 'Nothing to buy: stock and machines are at the levels you set'
    : `Nothing could be bought. ${[...new Set(lines.flatMap((l) => l.short.map((x) => x.text)))].join('. ')}`;
  return { refusal, available, wait, welcome, lines, atTick, batches, goods: total - freight - premium, premium, freight, total,
    cash, fullCost, cashShort: Math.max(0, fullCost - Math.max(0, cash)), creditAvailable: s.ai ? 0 : creditAvailable(s), creditUsed: s.ledger.revolver - after.ledger.revolver, cashAfter: after.ledger.cash, debt, debtAfter: debtOf(after) + 0 };
}
/**
 * Buys what the preview shows and starts production on it. A press that would neither buy nor start anything is refused, and one that
 * buys nothing uses nothing up. It never draws on the credit line beyond `credit`, nor more of that than the purchase needs.
 */
export function sourceNow(s: GameState, opts: SourceOptions = {}): Result {
  const { refusal, welcome } = sourceNowPreview(s, opts);
  if (refusal) return refusal;
  const { lines } = runSource(s, { credit: opts.credit });
  if (welcome <= 0 && lines.some((l) => l.got > 0)) founderOf(s).sourcedTick = s.tick;
  return null;
}

// --- a complete wipe -----------------------------------------------------------------------------
export interface WipePreview {
  /** Why the account cannot be wiped now, or null, and the ticks until it can: both for the time since the last wipe and for the full start. `possibleTick` is the tick that comes to, now when nothing is in the way. */
  refusal: string | null; wait: number; possibleTick: number;
  /** What `wait` is made of, each 0 when it is not in the way: the ticks until the money given up and the reserve cover the full start, and those left of the time there has to be between two wipes. `wait` is the larger. */
  waitReserve: number; waitBetween: number;
  /** Which of the two `refusal` is about: the longer one, and the time between two wipes when they are the same. Null without either. */
  refusalKind: 'reserve' | 'between' | null;
  /** Cents that the money given up and the reserve lack now of the start everyone gets. A wipe never starts anyone with less, so it waits until this is 0. */
  short: number;
  /** The name that has to be typed to confirm. */
  company: string;
  /** How the company is wound up: lenders, bondholders and outside shareholders are paid from it as when a company fails. */
  windUp: ResetPreview; buildings: number;
  /** The founder's own money and what their investments would fetch, in cents, and all the personal money that leaves the game in the end. */
  cash: number; investments: number; discarded: number;
  skills: Founder['skills']; speed: Founder['speed']; expertise: Founder['expertise'];
  education: NonNullable<Founder['education']>; study?: Founder['study']; clearances: string[];
  /** Companies run before this one, and the monthly closes on record. */
  resets: number; history: number;
  /** From here on, everything is as it will be at `possibleTick`, whatever the wait is for; with nothing in the way that is now. What the new founder starts with: cash in the company and in their own pocket, and the ticks of their first days. */
  start: { company: number; personal: number; welcome: number };
  /** What the government gives toward that, in cents: what the founder's own money does not cover. */
  grant: number;
  /** The player's grant reserve, which gives what their own money does not cover of the start. `now` and `fullIn` are of today; `after` and `fullInAfter` of `possibleTick`, once the start is paid. */
  reserve: GrantReserveView;
}
const reserveChange = (s: GameState, then: GameState): GrantReserveView => {
  const was = grantOffer(s, 0, 0).reserve, is = grantOffer(then, 0, 0).reserve;
  return { now: was.now, fullIn: was.fullIn, after: is.now, fullInAfter: is.fullIn };
};
/** Everything a complete wipe would take away. Changes nothing. */
export function wipePreview(s: GameState): WipePreview {
  const fo = s.founder ?? newFounder(''), last = s.account?.lastWipeTick, since = last === undefined ? 0 : Math.max(0, last + K.wipeEveryTicks - s.tick), windUp = resetPreview(s, 0, {}, true), full = K.startingPersonalCash;
  let then = trialWorld(s);
  const discarded = s.ai ? 0 : startAgain(then), own = Math.min(Math.max(0, discarded), full), short = s.ai ? 0 : Math.max(0, full - then.ledger.cash - then.personal.cash), covered = short ? grantWait(s, windUp.grantBack, full - own) : 0, wait = Math.max(since, covered);
  if (wait && !s.ai && s.account?.grants) { // the same with the reserve as it will be by then. One that was never drawn is full now and then.
    const { grants } = s.account;
    then = trialWorld(s);
    then.account = { ...s.account, grants: { ...grants, tick: grants.tick - wait } };
    startAgain(then);
  }
  return {
    refusal: s.ai ? 'Only a player can wipe an account'
      : covered > since ? `Starting over completely needs the full $${(full / 100).toLocaleString('en-US')} start. ${own > 0 ? 'The money you give up and your reserve cover' : 'Your reserve covers'} it in ${weeks(covered)}.`
      : since > 0 ? `An account can be wiped once in ${weeks(K.wipeEveryTicks)}: ${weeks(since)} left` : null,
    wait, possibleTick: s.tick + wait, waitReserve: covered, waitBetween: since, refusalKind: s.ai || !wait ? null : covered > since ? 'reserve' : 'between', short, company: companyNameOf(s), windUp, buildings: s.facilities.length,
    cash: s.personal.cash, investments: portfolioWorth(s), discarded,
    skills: { ...fo.skills }, speed: { ...fo.speed }, expertise: { ...fo.expertise }, education: structuredClone(fo.education ?? {}), ...(fo.study ? { study: { ...fo.study } } : {}), clearances: [...(fo.clearances ?? [])],
    resets: fo.resets.length, history: s.history.length,
    start: { company: then.ledger.cash, personal: then.personal.cash, welcome: K.welcomeTicks },
    grant: s.ai ? 0 : then.ledger.cash + then.personal.cash - own, reserve: reserveChange(s, then),
  };
}
/**
 * Wipes the account: the company is wound up, the founder's investments go back to the investors, their money leaves the game, and a new
 * founder joins the same world as anyone new would, with the full start or not at all. `confirmName` has to be the company's name, letter for letter.
 */
export function wipeAccount(s: GameState, opts: { confirmName: string }): Result {
  const bad = badFields(opts, {});
  if (bad) return bad;
  const { refusal, company, grant } = wipePreview(s), founder = founderOf(s).id;
  if (refusal) return refusal;
  if (opts.confirmName !== company) return 'Type the name of your company exactly as it is to confirm';
  startAgain(s);
  noteDeal(s, { kind: 'wipe', tick: s.tick, founder, next: founderOf(s).id, grant });
  s.account = { wipes: (s.account?.wipes ?? 0) + 1, lastWipeTick: s.tick, ...(s.account?.grants ? { grants: s.account.grants } : {}) };
  return null;
}
