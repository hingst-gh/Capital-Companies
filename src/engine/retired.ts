/**
 * Products that were merged into another one (src/data/retired.ts). A save that still names one is put right here before its numbered upgrades, because the
 * engine functions they call know only the products there are. Nothing is posted: goods and buildings keep what they stand at in the books, so every
 * ledger is the same to the cent before and after. Quantities are restated by value, and prices a unit the other way round.
 */
import { RECIPES } from '../data/recipes.ts';
import type { ProductId } from '../data/recipes.ts';
import { RETIRED } from '../data/retired.ts';
import type { Retired } from '../data/retired.ts';
import { machineRoom, normalMachines, poolMachines } from './company.ts';
import { addLot } from './lots.ts';
import { sitePnlOf, takeBackBatches } from './state.ts';
import type { Facility, Flow, GameState, Holding, LicenceTotal, ProductPolicy } from './state.ts';

type Book = Record<string, any>;
export const isRetired = (id: string): boolean => Object.hasOwn(RETIRED, id);

/**
 * Merges every retired product a save still names into the one that took its place. Gives the players' buildings that made one: they take the premium
 * inputs of the new product, once the upgrades are through.
 */
export function mergeRetired(s: GameState): Facility[] {
  return Object.entries(RETIRED).flatMap(([old, r]) => merge(s, old as ProductId, r));
}

function merge(s: GameState, old: ProductId, r: Retired): Facility[] {
  const now = r.now, many = (n: number): number => Math.floor(n * r.units), each = (cents: number): number => Math.max(1, Math.round(cents / r.units));
  /** Moves what a book holds under the old id, joined to what it holds under the new one: `join` gets both and the first is undefined when there is none. */
  const move = <T>(book: object | null | undefined, join: (has: T | undefined, was: T) => T | undefined, from: string = old, to: string = now): void => {
    const b = book as Book | null | undefined;
    if (!b || !Object.hasOwn(b, from)) return;
    const was = b[from] as T;
    delete b[from];
    const x = join(b[to] as T | undefined, was);
    if (x !== undefined) b[to] = x;
  };
  const units = (has: number | undefined, was: number): number => (has ?? 0) + many(was), money = (has: number | undefined, was: number): number => (has ?? 0) + was;
  const sales = (has: { units: number; revenue: number } | undefined, was: { units: number; revenue: number }) => ({ units: units(has?.units, was.units), revenue: money(has?.revenue, was.revenue) });
  const keep = <T>(has: T | undefined, was: T): T => has ?? was, drop = <T>(has: T | undefined): T | undefined => has;
  const rows = (has: number[] | undefined, was: number[]): number[] => was.map((n, i) => (has?.[i] ?? 0) + many(n));
  /** The same for keys with the id in them, as `C4:M19`. */
  const moveKeys = <T>(book: object | null | undefined, join: (has: T | undefined, was: T, key: string) => T | undefined): void => {
    for (const key of Object.keys(book ?? {})) if (key.split(':').includes(old)) move<T>(book, (has, was) => join(has, was, key), key, key.split(':').map((x) => (x === old ? now : x)).join(':'));
  };
  const flow = (has: Flow | undefined, was: Flow): Flow => {
    const x = { ...was } as Flow & Book, h = (has ?? {}) as Book;
    for (const k of Object.keys(x)) x[k] = ['revenue', 'freightIn', 'norm', 'retailRevenue'].includes(k) ? x[k] : many(x[k]);
    for (const k of Object.keys(h)) x[k] = (x[k] ?? 0) + h[k];
    const sold = (has?.sold ?? 0) + many(was.sold);
    x.avgPrice = sold > 0 ? Math.round(((has?.avgPrice ?? 0) * (has?.sold ?? 0) + (was.avgPrice / r.units) * many(was.sold)) / sold) : has?.avgPrice ?? each(was.avgPrice);
    return x;
  };
  const lot = (h: Holding): Holding => ({ ...h, qty: h.cost > 0 && h.qty > 0 ? Math.max(1, many(h.qty)) : many(h.qty) });
  const joined = (has: Holding | undefined, was: Holding): Holding => { const add = lot(was); if (!has || has.qty <= 0) return { ...add, cost: add.cost + (has?.cost ?? 0) }; addLot(has, add); return has; };
  const made: Facility[] = [];

  for (const c of [s, ...(s.rivals ?? [])]) {
    // Goods made ahead go back into what they were made of, as they do when the week begins anyway.
    if (c.ahead?.some((b) => b.product === old || b.used.some((u) => u.id === old))) takeBackBatches(c);
    const makesNew = c.facilities.some((f) => f.recipe === now), makesOld = c.facilities.some((f) => f.recipe === old);

    for (const f of c.facilities) {
      if (f.retool && (f.retool.to as string) === old) {
        if (f.recipe === now) { delete f.retool; f.lastNote = ''; } // it makes that already
        else f.retool = { ...f.retool, to: now, level: levelNow(f.retool.level, r) };
      }
      if (f.recipe === old) {
        const gone = f.retool?.to === now;
        turn(f, r, gone ? f.retool!.level : levelNow(f.level, r));
        if (gone) { delete f.retool; f.lastNote = ''; }
        if (!c.ai) made.push(f);
      }
      if (f.researching === old) f.researching = now;
      if (f.workedOn === old) f.workedOn = now;
    }
    if (c.ai) c.facilities = oneBlockACity(c.facilities, now);

    for (const id of [old, now]) if (c.inv[id] && c.invAt && !c.invAt[id]) c.invAt[id] = [c.inv[id]!.qty];
    const before = c.inv[now]?.qty ?? 0, moved = c.inv[old];
    move<Holding>(c.inv, joined);
    move<Holding>(c.wip, joined);
    move<number[]>(c.invAt, (has, was) => {
      const row = was.map((n) => many(n)), short = (c.inv[now]?.qty ?? 0) - before - row.reduce((a, n) => a + n, 0);
      if (moved) row[was.indexOf(Math.max(...was))] += short; // what was lost in rounding each place down
      return Array.from({ length: Math.max(row.length, has?.length ?? 0) }, (_, i) => (has?.[i] ?? 0) + (row[i] ?? 0));
    });

    move<ProductPolicy>(c.policy, (has, was) => settings(has, priced(was, each), makesNew || !makesOld));
    move(c.flows, flow);
    move(c.parByType, keep);
    moveKeys<Book>(c.buyLimits, (has, was, key) => {
      if (has) return has;
      if (key.startsWith(`${old}:`)) return was; // what goes into the product is counted as it was
      return { ...was, ...(was.maxPrice === undefined ? {} : { maxPrice: each(was.maxPrice) }), ...(was.maxValue === undefined ? {} : { maxValue: each(was.maxValue) }) };
    });
    moveKeys<{ min: number; max: number }>(c.stockTargets, (has, was) => ({ min: units(has?.min, was.min), max: units(has?.max, was.max) }));
    moveKeys<{ sold: number[]; out: number[] }>(c.stockLog, (has, was) => {
      const n = Math.max(has?.sold.length ?? 0, was.sold.length), back = (x: number[] | undefined, i: number): number => x?.[x.length - n + i] ?? 0;
      return { sold: Array.from({ length: n }, (_, i) => back(has?.sold, i) + many(back(was.sold, i))), out: Array.from({ length: n }, (_, i) => Math.max(back(has?.out, i), back(was.out, i))) };
    });
    move<NonNullable<GameState['salesLog']>[ProductId] & object>(c.salesLog, (has, was) => {
      const weeks = new Map(was.map((w) => [w.tick, { ...w, price: each(w.price), market: each(w.market), made: many(w.made), sold: many(w.sold), ...(w.cost ? { cost: each(w.cost) } : {}) }]));
      for (const w of has ?? []) { const x = weeks.get(w.tick); weeks.set(w.tick, x ? { ...w, made: w.made + x.made, sold: w.sold + x.sold } : w); }
      return [...weeks.values()].sort((a, b) => a.tick - b.tick);
    });
    move(c.brand, money);
    moveKeys(c.lastLocal, units);
    if (c.early) { move(c.early.flows, flow); moveKeys(c.early.soldLocal, units); move<{ spare: number; units: number }>(c.early.took, (has, was) => ({ spare: units(has?.spare, was.spare), units: units(has?.units, was.units) })); }
    for (const t of [...(c.early?.trades ?? []), ...(c.trades ?? [])]) if (t.product === old) Object.assign(t, { product: now, units: many(t.units), price: each(t.price), market: each(t.market) });

    // Research that changes hands. An offer is for all there is to know of a product, so the one that stands is that of the higher level. What was paid and spent adds up: no cent of it goes.
    const knew = c.research?.[old] ?? 0, knows = c.research?.[now] ?? 0;
    if (knew > knows) delete c.researchOffers?.[now]; else if (knows > 0) delete c.researchOffers?.[old];
    move<number>(c.researchOffers, keep);
    if (c.researchOffers && !Object.keys(c.researchOffers).length) delete c.researchOffers;
    move<{ cost: number; book: number }>(c.researchBook, (has, was) => ({ cost: money(has?.cost, was.cost), book: money(has?.book, was.book) }));
    move<number>(c.researchSpent, money);
    // As when one company takes over another: the higher level of the two.
    move<number>(c.research, (has, was) => Math.max(has ?? 0, was));
    move<NonNullable<GameState['researchLog']>[ProductId] & object>(c.researchLog, (has, was) => {
      const weeks = new Map(was.map((w) => [w.tick, w]));
      for (const w of has ?? []) { const x = weeks.get(w.tick); if (!x || w.own >= x.own) weeks.set(w.tick, w); }
      return [...weeks.values()].sort((a, b) => a.tick - b.tick);
    });
    move<NonNullable<GameState['licences']>[ProductId] & object>(c.licences, (has, was) => {
      const x = { ...was, made: many(was.made), used: was.used.map((u) => ({ ...u, units: many(u.units), royalty: each(u.royalty) })) };
      if (!has || has.tick < x.tick) return x;
      if (has.tick > x.tick) return has;
      const both = has.made + x.made;
      return { tick: x.tick, made: both, quality: both > 0 ? (has.quality * has.made + x.quality * x.made) / both : x.quality, used: [...has.used, ...x.used] };
    });
    move<LicenceTotal>(c.licensedIn, (has, was) => {
      const last = { ...was.last, units: many(was.last.units) }, h = has?.last;
      return { units: units(has?.units, was.units), paid: money(has?.paid, was.paid), last: !h || h.tick < last.tick ? last : h.tick > last.tick ? h : { tick: h.tick, units: h.units + last.units, paid: h.paid + last.paid } };
    });
    move<NonNullable<GameState['royalties']>[ProductId] & object>(c.royalties, (has, was) => {
      const week = was.week && { ...was.week, units: many(was.week.units) }, h = has?.week, x = { ...(week ? { week } : {}), units: units(has?.units, was.units), income: money(has?.income, was.income) };
      if (!h || (week && h.tick < week.tick)) return x;
      return { ...x, week: week && week.tick === h.tick ? { tick: h.tick, cover: Math.max(h.cover, week.cover), used: h.used + week.used, units: h.units + week.units, income: h.income + week.income } : h };
    });

    move(c.monthSales, sales);
    move(c.monthBought, units);
    for (const h of c.history) { move(h.sales, sales); move(h.bought, units); }
    for (const x of [...c.exceptions, ...(c.researchNews ?? [])]) {
      if (x.product === old) x.product = now;
      for (const k of ['text', 'note'] as const) if (typeof x[k] === 'string') x[k] = x[k].replaceAll(r.building, RECIPES[now].facilityName).replaceAll(r.name, RECIPES[now].name);
    }
  }

  for (const x of s.researchLots ?? []) if (x.product === old) x.product = now; // bids go by the number of the lot
  // What belongs to the realm. The new product's own prices stand: they are for a unit of it at standard quality.
  const m = s.market as Book;
  for (const book of [m.pressure, m.price, m.history, m.cityPrice, m.runRate, s.shelf, s.adLift]) move(book, drop);
  for (const book of [s.firstSale, s.orphaned, s.researched, s.realmMakers]) move(book, keep);
  for (const book of [s.offered, s.wanted, s.realmNeeds, s.monthTraded?.now, ...(s.monthTraded?.closes ?? []).map((x) => x.units)]) move(book, units);
  move(s.realmSites, rows);
  for (const e of s.econ ?? []) {
    for (const book of [e.budget, e.spent, e.govBought, ...(e.groups ?? []).map((g) => g.budget)]) move(book, money);
    for (const book of [e.demand, e.sold]) move(book, units);
  }
  move<{ qty: number; paid: number; freight: number }>(s.gov?.week, (has, was) => ({ qty: units(has?.qty, was.qty), paid: money(has?.paid, was.paid), freight: money(has?.freight, was.freight) }));
  return made;
}

const levelNow = (level: number, r: Retired): number => Math.max(1, Math.round(level * r.sites));

/** A building that made the old product makes the new one. Its land, age, upgrades and worth stay. What it had of a full machine set it has of the new one, so that it makes
 * about as much as before. All of them together stand at what they did, so each at less. */
function turn(f: Facility, r: Retired, level: number): void {
  const old = r.machines[f.level - 1], block = f.count !== undefined;
  f.recipe = r.now;
  if (block) f.count = Math.max(1, Math.round(f.count! * r.sites)); else f.level = level;
  if (f.machines) {
    const scale = old ? normalMachines(r.now, f.level) / old : 1;
    for (const m of f.machines) { m.n *= scale; if (m.v !== undefined) m.v /= scale; }
    poolMachines(f);
    f.machineWant = Math.min(machineRoom(f), (f.machineWant ?? 0) * scale);
  }
}
/** A computer-run company runs what it makes of a product in a city as one block. */
function oneBlockACity(all: Facility[], id: ProductId): Facility[] {
  const first = new Map<number, Facility>();
  return all.filter((f) => {
    if (f.recipe !== id) return true;
    const city = f.city ?? 0, a = first.get(city);
    if (!a) { first.set(city, f); return true; }
    const n = a.count ?? 1, k = f.count ?? 1, mix = (x: number, y: number): number => (x * n + y * k) / (n + k);
    for (const key of ['condition', 'site', 'lastUtil', 'lastQuality'] as const) a[key] = mix(a[key], f[key]);
    a.count = n + k; a.book += f.book; a.accumDep += f.accumDep;
    const p = sitePnlOf(a) as unknown as Book, q = sitePnlOf(f) as unknown as Book;
    for (const key of Object.keys(q)) p[key] = (p[key] ?? 0) + (q[key] ?? 0);
    if (a.pnlPrev && f.pnlPrev) for (const key of Object.keys(f.pnlPrev)) (a.pnlPrev as unknown as Book)[key] = ((a.pnlPrev as unknown as Book)[key] ?? 0) + (f.pnlPrev as unknown as Book)[key]; else delete a.pnlPrev;
    return false;
  });
}

/** Settings that go by money a unit, restated for a unit of the new product. */
function priced(p: ProductPolicy, each: (cents: number) => number): ProductPolicy {
  const x = { ...p } as ProductPolicy & Book;
  for (const k of ['askPrice', 'pendingAskPrice', 'shelfAdd', 'shelfPrice', 'royalty', 'pendingRoyalty', 'maxRoyalty']) if (typeof x[k] === 'number') x[k] = each(x[k]);
  if (x.cityAsk) x.cityAsk = Object.fromEntries(Object.entries(x.cityAsk).map(([k, v]) => [k, each(v)]));
  if (typeof x.pendingRetail?.shelfPrice === 'number') x.pendingRetail = { ...x.pendingRetail, shelfPrice: each(x.pendingRetail.shelfPrice) };
  return x;
}
/** Settings that belong together: a group comes whole from one of the two products, never half from each. */
const GROUPS: readonly (readonly (keyof ProductPolicy)[])[] = [
  ['askOffset', 'pendingAskOffset', 'askPrice', 'pendingAskPrice', 'cityAsk', 'cityOffset', 'pendingCityOffset'], ['stockWeeks'], ['shelfMarkup', 'shelfAdd', 'shelfPrice', 'pendingRetail', 'direct', 'directMarkup'], ['adBudget'], ['royalty', 'pendingRoyalty'], ['maxRoyalty', 'minResearch'],
];
/** One set of settings out of two: the new product's, and the old one's where the new one has none. `first`: whether the new product's come first, which they do not in a company that made only the old one. */
function settings(has: ProductPolicy | undefined, was: ProductPolicy, first: boolean): ProductPolicy {
  if (!has) return was;
  const [a, b] = first ? [has, was] : [was, has], x = { ...a, sell: a.sell || b.sell } as ProductPolicy & Book;
  for (const group of GROUPS) {
    if (group.some((k) => a[k] !== undefined && a[k] !== null && !(k === 'askOffset' && a[k] === 0))) continue;
    for (const k of group) if (b[k] !== undefined) (x as Book)[k] = b[k]; else delete (x as Book)[k];
  }
  return x;
}
