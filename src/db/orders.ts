/** The order queue: what players want done when the next week is resolved. */
import type { GameState } from '../engine/index.ts';
import { cloneWorld } from '../engine/realm.ts';
import { applyOrder, orderType, ORDER_TYPES, readArgs } from '../server/orders/registry.ts';
import type { Args, OrderType, Registry } from '../server/orders/registry.ts';
import type { Db, Queryable } from './client.ts';
import { companyById } from './worldRows.ts';

/** How many orders a company can have waiting. */
export const MAX_WAITING = 500;
/** The longest an order's arguments may be, as JSON text. */
export const MAX_ARGS = 4096;
/** The first number of the advisory lock that lets a company's orders in one by one. (The world's own lock is 4201.) */
const COMPANY_LOCK = 4202;

export interface Order {
  seq: number; worldId: number; founderId: string; companyId: string; clientId: string; forTick: number; type: string; args: Args;
  source: 'player' | 'system'; status: 'queued' | 'applied' | 'rejected' | 'cancelled'; reason: string | null; receivedAt: Date; appliedTick: number | null;
}
export interface NewOrder {
  worldId: number; founderId: string; companyId: string; clientId: string; type: string; args: unknown;
  /** The only week the player wants it for. Without it, an order that comes after the cutoff is for the next week. */
  week?: number;
}
/** Why an order was not taken, in a word that never changes. */
export type RefusalCode =
  | 'unknown_order' | 'bad_client_id' | 'bad_arguments' | 'order_too_long' | 'client_id_taken' | 'not_your_company' | 'too_many_waiting' | 'week_closed'
  | 'order_not_found' | 'order_settled' | 'market_paused' | 'order_refused' | 'order_failed';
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
  args::text as args, source, status, reason, received_at as "receivedAt", applied_tick as "appliedTick"`;
/** `pg` gives a bigint as text. */
const asOrder = (r: Omit<Order, 'seq' | 'args'> & { seq: unknown; args: string }): Order => ({ ...r, seq: Number(r.seq), args: JSON.parse(r.args) as Args });
/** Orders in the order they came in, those of the system first. */
async function select(q: Queryable, where: string, params: unknown[]): Promise<Order[]> {
  return (await q.query<Parameters<typeof asOrder>[0]>(`select ${COLUMNS} from game.orders where ${where} order by source = 'player', seq`, params)).map(asOrder);
}
/** The orders waiting for a week. */
export const ordersFor = (q: Queryable, worldId: number, tick: number): Promise<Order[]> => select(q, `world_id = $1 and for_tick = $2 and status = 'queued'`, [worldId, tick]);
/** Writes down what became of a week's orders. */
export async function settleOrders(q: Queryable, tick: number, applied: number[], rejected: { seq: number; reason: string }[]): Promise<void> {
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
async function weekOpen(q: Queryable, worldId: number, now?: Date): Promise<number> {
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
/**
 * Lets the company's orders in one by one from here to the end of the transaction. Gives the answer when there is one already: the order
 * was sent before, or it is for somebody else's company. Null means that it can go on.
 */
export async function admitOrder(q: Queryable, o: NewOrder, text: string): Promise<Taken | null> {
  const { worldId, founderId, companyId, clientId } = o;
  await q.query('select pg_advisory_xact_lock($1::int, hashtext($2::text))', [COMPANY_LOCK, `${worldId}:${companyId}`]);
  const [had] = await select(q, 'founder_id = $1 and client_id = $2::uuid', [founderId, clientId]);
  if (had) {
    const same = had.worldId === worldId && had.companyId === companyId && had.type === o.type && JSON.stringify(had.args) === text;
    return same ? { ok: true, order: had } : refuse('client_id_taken', 'Another order already has this id');
  }
  const [theirs] = await q.query(
    `select 1 from game.founders f join game.companies c on c.world_id = f.world_id and c.id = f.company_id
     where f.world_id = $1 and f.id = $2 and f.company_id = $3 and c.status = 'active'`, [worldId, founderId, companyId]);
  return theirs ? null : refuse('not_your_company', 'This is not your company');
}
/** Writes an order down: as waiting for a week, or as already carried out in it. */
export async function storeOrder(q: Queryable, o: NewOrder, text: string, week: number, status: 'queued' | 'applied', now?: Date): Promise<Order> {
  const [{ seq }] = await q.query<{ seq: unknown }>(
    `insert into game.orders (world_id, founder_id, company_id, client_id, for_tick, type, args, received_at, status, applied_tick)
     values ($1, $2, $3, $4, $5, $6, $7::json, coalesce($8::timestamptz, clock_timestamp()), $9, $10) returning seq`,
    [o.worldId, o.founderId, o.companyId, o.clientId, week, o.type, text, now ?? null, status, status === 'applied' ? week : null]);
  return (await select(q, 'seq = $1', [seq]))[0];
}

/**
 * Takes in an order from a player. Sent again with the same `clientId`, it gives back the order already stored, whatever has become of
 * it. What the order would do is not looked at: the engine decides that when the week is resolved, and `stagedView` shows it before.
 */
export function submitOrder(db: Db, o: NewOrder, now?: Date, registry: Registry = ORDER_TYPES): Promise<Taken> {
  const read = readOrder(o, 'queued', registry);
  if (!read.ok) return Promise.resolve(read);
  return db.tx(async (q) => {
    const answer = await admitOrder(q, o, read.text);
    if (answer) return answer;
    const [{ n }] = await q.query<{ n: number }>(`select count(*)::int as n from game.orders where world_id = $1 and company_id = $2 and status = 'queued' and source = 'player'`, [o.worldId, o.companyId]);
    if (n >= MAX_WAITING) return refuse('too_many_waiting', `A company can have ${MAX_WAITING} orders waiting. Cancel some first`);
    const week = await weekOpen(q, o.worldId, now);
    if (o.week !== undefined && o.week !== week) return refuse('week_closed', `Week ${o.week} is not taking orders. An order sent now applies in week ${week}`);
    return { ok: true, order: await storeOrder(q, o, read.text, week, 'queued', now) };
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
    if (order.status !== 'queued') return refuse('order_settled', 'The order has already been dealt with');
    if (order.forTick < open) return refuse('week_closed', 'The week of this order has closed');
    await q.query(`update game.orders set status = 'cancelled' where seq = $1 and status = 'queued'`, [o.seq]);
    return { ok: true, order: (await select(q, 'seq = $1', [o.seq]))[0] };
  });
}

/** A company with its waiting orders carried out, in a world of its own, and the orders that would be refused as things stand. */
export interface Staged { company: GameState; refused: { seq: number; type: string; error: string }[] }

/**
 * What a company looks like with its own waiting orders carried out, as far as can be told before the week is resolved. Neither the state
 * passed in nor the database changes. The copy knows things the player must not see yet, such as what a survey that has only been
 * ordered will find: views have to leave those out.
 */
export async function stagedView(q: Queryable, state: GameState, o: { worldId: number; companyId: string }, registry: Registry = ORDER_TYPES): Promise<Staged> {
  const c = companyById(state, o.companyId);
  if (!c) throw new Error(`There is no company ${o.companyId}`);
  const orders = await select(q, `world_id = $1 and company_id = $2 and status = 'queued'`, [o.worldId, o.companyId]);
  orders.sort((a, b) => a.forTick - b.forTick); // the sort is stable
  const threw = new Set<number>();
  for (;;) {
    const company = cloneWorld(c), refused: Staged['refused'] = [];
    let again = false;
    for (const { seq, type, args } of orders) {
      let error: string | null = THREW;
      if (!threw.has(seq)) try { error = applyOrder(company, { type, args }, registry); } catch { threw.add(seq); again = true; break; }
      if (error !== null) refused.push({ seq, type, error });
    }
    if (!again) return { company, refused };
  }
}
/** What a player reads about an order that made the engine throw. */
export const THREW = 'This order could not be carried out';
