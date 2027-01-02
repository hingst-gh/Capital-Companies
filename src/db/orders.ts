/** The order queue: what players want done when the next week is resolved. */
import { keyOf } from '../engine/credit.ts';
import type { GameState } from '../engine/index.ts';
import { companyById, isSealed, tryOn } from '../engine/realm.ts';
import { makersOf, resolveHandles, withHandles } from '../server/orders/handles.ts';
import type { Made } from '../server/orders/handles.ts';
import { applyOrder, orderType, ORDER_TYPES, readArgs, replaceKey, SYSTEM_ORDERS } from '../server/orders/registry.ts';
import type { Args, OrderType, Registry } from '../server/orders/registry.ts';
import { settingNow } from '../server/orders/settings.ts';
import type { SettingValue } from '../server/orders/settings.ts';
import type { Db, Queryable } from './client.ts';

/** How many orders a company can have waiting. */
export const MAX_WAITING = 500;
/** The longest an order's arguments may be, as JSON text. */
export const MAX_ARGS = 4096;
/** The first number of the advisory lock that lets a company's orders in one by one. (The world's own lock is 4201.) */
const COMPANY_LOCK = 4202;

export interface Order {
  seq: number; worldId: number; founderId: string; companyId: string; clientId: string; forTick: number; type: string; args: Args;
  source: 'player' | 'system'; status: 'queued' | 'applied' | 'rejected' | 'cancelled' | 'replaced'; reason: string | null; receivedAt: Date; appliedTick: number | null;
  /** With `replaced`: the order that took its place. */
  replacedBy: number | null;
  /** Which of the founder's companies it was written for: how many they had closed before it (`lifeOf`). Null for an order of the system and for old ones. */
  life?: number | null;
}
export interface NewOrder {
  worldId: number; founderId: string; companyId: string; clientId: string; type: string; args: unknown;
  /** The only week the player wants it for. Without it, an order that comes after the cutoff is for the next week. */
  week?: number;
}
/** Why an order was not taken, in a word that never changes. */
export type RefusalCode =
  | 'unknown_order' | 'bad_client_id' | 'bad_arguments' | 'order_too_long' | 'client_id_taken' | 'not_your_company' | 'too_many_waiting' | 'week_closed'
  | 'order_not_found' | 'order_settled' | 'market_paused' | 'order_refused' | 'order_failed' | 'frozen';
export interface Refusal {
  ok: false; code: RefusalCode;
  /** The same as a sentence for the player. */
  error: string;
  /** With `market_paused`: when trading goes on, if that is known. */
  reopensAt?: Date | null;
  /** With `order_failed`: what the engine threw. For the owner, never for the player. */
  cause?: unknown;
}
/** Either the order as it is stored, or why it was not taken. */
export type Taken = { ok: true; order: Order } | Refusal;
export const refuse = (code: RefusalCode, error: string, more: Pick<Refusal, 'reopensAt' | 'cause'> = {}): Refusal => ({ ok: false, code, error, ...more });

const COLUMNS = `seq, world_id as "worldId", founder_id as "founderId", company_id as "companyId", client_id as "clientId", for_tick as "forTick", type,
  args::text as args, source, status, reason, received_at as "receivedAt", applied_tick as "appliedTick", replaced_by as "replacedBy", life`;
/** `pg` gives a bigint as text. */
const asOrder = (r: Omit<Order, 'seq' | 'args' | 'replacedBy'> & { seq: unknown; args: string; replacedBy: unknown }): Order => ({ ...r, seq: Number(r.seq), args: JSON.parse(r.args) as Args, replacedBy: r.replacedBy === null ? null : Number(r.replacedBy) });
/** Orders in the order they came in, those of the system first. */
async function select(q: Queryable, where: string, params: unknown[]): Promise<Order[]> {
  return (await q.query<Parameters<typeof asOrder>[0]>(`select ${COLUMNS} from game.orders where ${where} order by source = 'player', seq`, params)).map(asOrder);
}
/** The orders waiting for a week. */
export const ordersFor = (q: Queryable, worldId: number, tick: number): Promise<Order[]> => select(q, `world_id = $1 and for_tick = $2 and status = 'queued'`, [worldId, tick]);
/** What a player reads about an order whose company ended before it was carried out, or never came to be: it was to follow a close that was refused. */
export const GONE = 'This order was for another company, not the one you have now';
/** Tells a founder's companies apart. The id of a company does not: after a close, a takeover or a failure the founder's next company has the same one. Only a wipe gives a new id. */
export const lifeOf = (c: GameState): number => c.founder?.resets.length ?? 0;
/** The same for a page to send back with an order that ends the company (`life` in the registry). With the company's id in it, as no two players have that and a wipe gives a new one. `storeOrder` puts it together in SQL. */
export const lifeMark = (c: GameState): string => `${keyOf(c)}-${lifeOf(c)}`;
/**
 * Lets orders through only to the company they were written for. Made once for each week, from the company as it is before the first order. An order
 * given for that week has the number that company had; those that follow the player's own close in the week are for the company it starts. When the company ends in
 * another way, before the week or in it, every order that is left dies with it.
 */
export class Lives {
  private first = new Map<string, number>();
  private last = new Map<string, number>();
  /** Whether the order may still be carried out on this company. */
  has(o: Pick<Order, 'companyId' | 'source' | 'life'>, c: GameState): boolean {
    const now = lifeOf(c);
    if (!this.first.has(o.companyId)) { this.first.set(o.companyId, now); this.last.set(o.companyId, now); }
    return o.source === 'system' || ((o.life ?? null) === null || o.life === this.first.get(o.companyId)) && now === this.last.get(o.companyId);
  }
  /** After an order of the company itself has been carried out. */
  done(o: Pick<Order, 'companyId'>, c: GameState): void { this.last.set(o.companyId, lifeOf(c)); }
}
/** What orders carried out before have made, of those that `orders` refer to by a handle. A company finds only its own. */
export async function madeBefore(q: Queryable, worldId: number, orders: { type: string | Pick<OrderType, 'refers'>; args: Args }[], registry: Registry = ORDER_TYPES): Promise<(companyId: string, seq: number) => Made | undefined> {
  const seqs = [...new Set(orders.flatMap((o) => makersOf(typeof o.type === 'string' ? orderType(o.type, registry) : o.type, o.args)))];
  const rows = seqs.length ? await q.query<{ seq: unknown; companyId: string; created: string }>(
    `select seq, company_id as "companyId", created::text as created from game.orders where world_id = $1 and seq = any($2::bigint[]) and status = 'applied' and created is not null`, [worldId, seqs]) : [];
  const made = new Map(rows.map((r) => [`${Number(r.seq)}:${r.companyId}`, JSON.parse(r.created) as Made]));
  return (companyId, seq) => made.get(`${seq}:${companyId}`);
}
/** Writes down what became of a week's orders, and what those carried out have made. */
export async function settleOrders(q: Queryable, tick: number, applied: number[], rejected: { seq: number; reason: string }[], created: ReadonlyMap<number, Made> = new Map()): Promise<void> {
  const made = [...created].filter(([, m]) => Object.keys(m).length);
  if (made.length) await q.query('update game.orders o set created = m.created::json from unnest($1::bigint[], $2::text[]) as m (seq, created) where o.seq = m.seq', [made.map(([seq]) => seq), made.map(([, m]) => JSON.stringify(m))]);
  if (applied.length) await q.query(`update game.orders set status = 'applied', applied_tick = $1 where seq = any($2::bigint[])`, [tick, applied]);
  if (rejected.length) {
    await q.query(`update game.orders o set status = 'rejected', reason = r.reason from unnest($1::bigint[], $2::text[]) as r (seq, reason) where o.seq = r.seq`,
      [rejected.map((r) => r.seq), rejected.map((r) => r.reason)]);
  }
}

/**
 * The week that an order given now is for: the open one, or the one after it once its cutoff has passed. The week's row stays locked
 * until the transaction ends, so the week cannot be closed under the order. `now` stands in for the database's clock, in tests.
 */
export async function weekOpen(q: Queryable, worldId: number, now?: Date): Promise<number> {
  const [last] = await q.query<{ number: number }>('select number from game.ticks where world_id = $1 order by number desc limit 1 for share', [worldId]);
  if (!last) throw new Error(`World ${worldId} has no week open`);
  // Read again, and the clock with it, now that the lock is held: getting it can take until the week has closed.
  const [{ open }] = await q.query<{ open: boolean }>(
    `select status = 'open' and (cutoff_at is null or coalesce($3::timestamptz, clock_timestamp()) < cutoff_at) as open from game.ticks where world_id = $1 and number = $2`,
    [worldId, last.number, now ?? null],
  );
  return open ? last.number : last.number + 1;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** What can be told about an order by looking at it alone: its type and arguments, and those as the text that is stored. */
export function readOrder(o: NewOrder, when: OrderType['when'], registry: Registry): { ok: true; type: OrderType; args: Args; text: string } | Refusal {
  const type = typeof o.type === 'string' ? orderType(o.type, registry) : undefined;
  if (!type) return refuse('unknown_order', 'There is no such order');
  if (type.when !== when) return refuse('unknown_order', when === 'queued' ? 'This order happens at once and cannot wait in the queue' : 'This order waits for the week to be resolved');
  if (typeof o.clientId !== 'string' || !UUID.test(o.clientId)) return refuse('bad_client_id', 'The order needs an id of its own');
  const args = readArgs(type, o.args);
  if (typeof args === 'string') return refuse('bad_arguments', args);
  const text = JSON.stringify(args);
  return Buffer.byteLength(text) > MAX_ARGS ? refuse('order_too_long', 'The order is too long') : { ok: true, type, args, text };
}
/** Until the transaction ends, orders and rejoining for this company wait for each other. */
export async function lockCompany(q: Queryable, worldId: number, companyId: string): Promise<void> {
  await q.query('select pg_advisory_xact_lock($1::int, hashtext($2::text))', [COMPANY_LOCK, `${worldId}:${companyId}`]);
}
export const FROZEN = 'The company stands still because you were away. Rejoin the world first';
/** Whether a company stands still in the published week, and the week its player has asked to go on with, if they have. */
export async function standing(q: Queryable, worldId: number, companyId: string): Promise<{ frozen: boolean; back: number | null }> {
  const [r] = await q.query<{ frozen: boolean; back: number | null }>(
    `select coalesce(c.state->>'frozen' = 'true', false) as frozen, (select min(o.for_tick) from game.orders o
       where o.world_id = c.world_id and o.company_id = c.id and o.source = 'system' and o.type = 'wakeCompany' and o.status = 'queued') as back
     from game.companies c where c.world_id = $1 and c.id = $2`, [worldId, companyId]);
  return r ?? { frozen: false, back: null };
}
/**
 * Lets the company's orders in one by one from here to the end of the transaction. Gives the answer when there is one already: the order
 * was sent before, it is for somebody else's company, or the company stands still and its player has not rejoined. Null means that it can go on.
 */
export async function admitOrder(q: Queryable, o: NewOrder, text: string): Promise<Taken | null> {
  const { worldId, founderId, companyId, clientId } = o;
  await lockCompany(q, worldId, companyId);
  const [had] = await select(q, 'founder_id = $1 and client_id = $2::uuid', [founderId, clientId]);
  if (had) {
    const same = had.worldId === worldId && had.companyId === companyId && had.type === o.type && JSON.stringify(had.args) === text;
    return same ? { ok: true, order: had } : refuse('client_id_taken', 'Another order already has this id');
  }
  const [theirs] = await q.query(
    `select 1 from game.founders f join game.companies c on c.world_id = f.world_id and c.id = f.company_id
     where f.world_id = $1 and f.id = $2 and f.company_id = $3 and c.status = 'active'`, [worldId, founderId, companyId]);
  if (!theirs) return refuse('not_your_company', 'This is not your company');
  const { frozen, back } = await standing(q, worldId, companyId);
  return frozen && back === null ? refuse('frozen', FROZEN) : null;
}
/** In SQL: how many companies the founder `$2` has closed in the published world, as `lifeOf` counts them, and whether the waiting order `e` is not for one of those. */
const CLOSED = `(select coalesce(json_array_length(f.state->'founder'->'resets'), 0) from game.founders f where f.world_id = $1 and f.id = $2)`;
const ALIVE = `(e.life is null or e.life >= ${CLOSED})`;
/** Writes an order down, for the company the player has in that week: the published one, or the one that a close from the week before it will have started. As waiting for a week, or as already carried out in it. Null, and nothing written, when the order says it is for another company than the published one: told in the same statement, so that no takeover comes in between. */
export async function storeOrder(q: Queryable, o: NewOrder, text: string, week: number, status: 'queued' | 'applied', now?: Date, key: string | null = null, life: string | null = null): Promise<Order | null> {
  const [row] = await q.query<{ seq: unknown }>(
    `insert into game.orders (world_id, founder_id, company_id, client_id, for_tick, type, args, received_at, status, applied_tick, replace_key, life)
     select $1::int, $2::text, $3::text, $4::uuid, $5::int, $6::text, $7::json, coalesce($8::timestamptz, clock_timestamp()), $9::text, $10::int, $11::text, ${CLOSED} + (
       select count(*)::int from game.orders e where e.world_id = $1 and e.company_id = $3 and e.status = 'queued' and e.source = 'player' and e.type = 'resetCompany' and e.for_tick < $5 and ${ALIVE})
     where $12::text is null or $12 = $3 || '-' || ${CLOSED} returning seq`,
    [o.worldId, o.founderId, o.companyId, o.clientId, week, o.type, text, now ?? null, status, status === 'applied' ? week : null, key, life]);
  return row ? (await select(q, 'seq = $1', [row.seq]))[0] : null;
}

/** Why an order cannot join those of the company that wait, for a player to read, or null (`notAfter`). Between the cutoff and the new week the ones that are being carried out still wait. One for a company that is gone does not count. */
export async function waitingRefusal(q: Queryable, { worldId, founderId, companyId }: Pick<Order, 'worldId' | 'founderId' | 'companyId'>, type: Pick<OrderType, 'notAfter'>): Promise<string | null> {
  if (!type.notAfter) return null;
  const [r] = await q.query<{ type: string }>(
    `select e.type from game.orders e where e.world_id = $1 and e.company_id = $3 and e.status = 'queued' and e.source = 'player' and e.type = any($4::text[]) and ${ALIVE} order by e.seq limit 1`, [worldId, founderId, companyId, Object.keys(type.notAfter)]);
  return r ? type.notAfter[r.type] : null;
}

/**
 * Takes in an order from a player. Sent again with the same `clientId`, it gives back the order already stored, whatever has become of
 * it. What the order would do is not looked at, except that some may not follow others (`notAfter`): the engine decides that when the week is resolved, and `stagedView` shows it before. An order
 * for a setting (`replaceKey`) takes the place of the one that waits for the same setting and the same week.
 */
export function submitOrder(db: Db, o: NewOrder, now?: Date, registry: Registry = ORDER_TYPES): Promise<Taken> {
  const read = readOrder(o, 'queued', registry);
  if (!read.ok) return Promise.resolve(read);
  return db.tx(async (q) => {
    const answer = await admitOrder(q, o, read.text);
    if (answer) return answer;
    const no = await waitingRefusal(q, o, read.type);
    if (no !== null) return refuse('order_refused', no);
    const key = replaceKey(o.type, read.type, read.args), waiting = `world_id = $1 and company_id = $2 and status = 'queued' and source = 'player'`;
    const [{ n }] = await q.query<{ n: number }>(`select count(*)::int as n from game.orders where ${waiting} and (replace_key = $3) is not true`, [o.worldId, o.companyId, key]);
    if (n >= MAX_WAITING) return refuse('too_many_waiting', `A company can have ${MAX_WAITING} orders waiting. Cancel some first`);
    const week = await weekOpen(q, o.worldId, now);
    if (o.week !== undefined && o.week !== week) return refuse('week_closed', `Week ${o.week} is not taking orders. An order sent now applies in week ${week}`);
    const order = await storeOrder(q, o, read.text, week, 'queued', now, key, read.args.life as string | undefined);
    if (!order) return refuse('order_refused', GONE);
    // Only for the same week: an order whose week has closed is being carried out, and this one comes after it.
    if (key !== null) await q.query(`update game.orders set status = 'replaced', replaced_by = $5 where ${waiting} and for_tick = $3 and replace_key = $4 and seq <> $5`, [o.worldId, o.companyId, week, key, order.seq]);
    return { ok: true, order };
  });
}

/** How many of a founder's past orders `ordersOf` gives. */
const PAST_ORDERS = 100;
/** A founder's own orders, oldest first: all that wait, and the last ones that were dealt with. */
export function ordersOf(q: Queryable, worldId: number, founderId: string): Promise<Order[]> {
  const mine = `select seq from game.orders where world_id = $1 and founder_id = $2 and source = 'player'`;
  return select(q, `seq in (${mine} and status = 'queued') or seq in (${mine} and status <> 'queued' order by seq desc limit ${PAST_ORDERS})`, [worldId, founderId]);
}

/** Takes back an order that is still waiting, up to the cutoff of its week. Cancelling twice is fine. */
export function cancelOrder(db: Db, o: { worldId: number; founderId: string; seq: number }, now?: Date): Promise<Taken> {
  if (!Number.isSafeInteger(o.seq)) return Promise.resolve(refuse('order_not_found', 'There is no such order'));
  return db.tx(async (q) => {
    const open = await weekOpen(q, o.worldId, now); // first, so that the week cannot close in between
    const [order] = await select(q, `world_id = $1 and founder_id = $2 and seq = $3 and source = 'player'`, [o.worldId, o.founderId, o.seq]);
    if (!order) return refuse('order_not_found', 'There is no such order');
    if (order.status === 'cancelled') return { ok: true, order };
    if (order.status === 'replaced') return refuse('order_settled', 'A later order has taken the place of this one');
    if (order.status !== 'queued') return refuse('order_settled', 'The order has already been dealt with');
    if (order.forTick < open) return refuse('week_closed', 'The week of this order has closed');
    await q.query(`update game.orders set status = 'cancelled' where seq = $1 and status = 'queued'`, [o.seq]);
    return { ok: true, order: (await select(q, 'seq = $1', [o.seq]))[0] };
  });
}

/** A setting that a waiting order changes: the order, what it is a setting of, and the value it will have under the name of each argument given. `key` tells one setting from another, as `replaceKey` does. */
export interface WaitingSetting { order: number; week: number; name: string; key: string; of: Args; values: Record<string, SettingValue> }
/** A company with its waiting orders carried out, in a world of its own (without any, a sealed world itself), which orders those were, and the ones that would be refused as things stand. */
export interface Staged {
  company: GameState; done: ReadonlySet<number>; refused: { seq: number; type: string; error: string }[];
  /** The same without the settings: every setting has the value in force. */
  inForce: GameState;
  /** The settings that were left out there, in the order they are carried out: where two set the same thing, the later one counts. */
  settings: WaitingSetting[];
}

/**
 * What a company looks like with its own waiting orders carried out, as far as can be told before the week is resolved. Neither the state
 * passed in nor the database changes. A player who has rejoined sees the company as it goes on. The copy knows things the player must not see yet, such as what a survey that has only been
 * ordered will find: views have to leave those out. With `dice: 'fixed'` it does not know them: whatever is rolled comes out the same each
 * time, and not as it will. What waiting orders make has handles for ids (`handles.ts`), which stay when another order is cancelled.
 */
export async function stagedView(q: Queryable, state: GameState, o: { worldId: number; companyId: string }, players: Registry = ORDER_TYPES, { dice = 'real' }: { dice?: 'real' | 'fixed' } = {}): Promise<Staged> {
  const c = companyById(state, o.companyId);
  if (!c) throw new Error(`There is no company ${o.companyId}`);
  const orders = await select(q, `world_id = $1 and company_id = $2 and status = 'queued'`, [o.worldId, o.companyId]);
  if (!orders.length && isSealed(c)) return { company: c, inForce: c, done: new Set(), refused: [], settings: [] }; // nobody can change it, so it needs no copy
  orders.sort((a, b) => a.forTick - b.forTick); // the sort is stable
  const threw = new Set<number>(), waiting = new Set(orders.map((x) => x.seq)), before = await madeBefore(q, o.worldId, orders, { ...players, ...SYSTEM_ORDERS });
  /** Carries out the orders that `some` lets through on a copy. */
  const carry = (some: (o: Order) => boolean): Omit<Staged, 'inForce'> => { for (;;) { const done = tryOn(c, (company, light) => attempt(company, light, some)); if (done) return done; } };
  /** Null when an order made the engine throw: it is left out the next time. On a light copy the throw may only mean that the order needs a full one. */
  const attempt = (company: GameState, light: boolean, some: (o: Order) => boolean): Omit<Staged, 'inForce'> | null => {
    const refused: Staged['refused'] = [], done = new Set<number>(), settings: WaitingSetting[] = [];
    if (dice === 'fixed') company.rng = 1;
    let lives = new Lives(), week = 0;
    for (const o of orders.filter(some)) {
      const { seq, type, args: sent, forTick, source } = o;
      if (forTick !== week) { lives = new Lives(); week = forTick; }
      if (!lives.has(o, company)) { refused.push({ seq, type, error: GONE }); continue; }
      const registry = source === 'system' ? SYSTEM_ORDERS : players;
      const args = resolveHandles(orderType(type, registry), sent, (maker) => (waiting.has(maker) ? (done.has(maker) ? null : undefined) : before(o.companyId, maker)));
      let error: string | null = THREW;
      if (typeof args === 'string') error = args;
      else if (!threw.has(seq)) try { error = withHandles(company, seq, () => applyOrder(company, { type, args }, registry)); } catch (e) { if (light) throw e; threw.add(seq); return null; }
      if (error !== null || typeof args === 'string') { refused.push({ seq, type, error: error ?? THREW }); continue; }
      done.add(seq); lives.done(o, company);
      const t = orderType(type, registry)!, set = settingNow(type, t, company, args);
      if (set) settings.push({ order: seq, week: forTick, name: type, key: replaceKey(type, t, sent)!, ...set });
    }
    return { company, done, refused, settings };
  };
  const all = carry(() => true), set = new Set(all.settings.map((x) => x.order));
  return { ...all, inForce: set.size ? carry((o) => all.done.has(o.seq) && !set.has(o.seq)).company : all.company };
}
/** What a player reads about an order that made the engine throw. */
export const THREW = 'This order could not be carried out';
