/** The server's routes. Nothing here opens a socket or reads the environment: `main.ts` does, and tests call `app.request`. */
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { cors } from 'hono/cors';
import { founderOf, markSeen, ownAccount, SEEN_EVERY_MS } from '../../db/accounts.ts';
import type { Db } from '../../db/client.ts';
import { cancelOrder, ordersOf, submitOrder } from '../../db/orders.ts';
import type { Order, Taken } from '../../db/orders.ts';
import { currentWeek } from '../../db/ticks.ts';
import { orderType, ORDER_TYPES } from '../orders/registry.ts';
import type { Registry } from '../orders/registry.ts';
import { tradeNow } from '../orders/trade.ts';
import type { Asker, ResolveAccount } from './auth.ts';
import { ApiError, STATUS } from './errors.ts';
import { LIMITS, rateLimiter } from './limits.ts';
import type { Kind, Limits } from './limits.ts';
import { mePages } from './me.ts';
import { normalEmail } from './signIn.ts';
import type { SignIn } from './signIn.ts';

/** The largest body taken, in bytes. */
export const MAX_BODY = 16 * 1024;

export interface AppOptions {
  db: Db;
  worldId: number;
  resolveAccount: ResolveAccount;
  /** Without it there are no routes for signing in. */
  signIn?: SignIn | null;
  allowedOrigin: string | null;
  /** Where a request comes from, for limiting callers who are not signed in. */
  addressOf?: (c: Context) => string;
  /** Stands in for the clock, in tests. The cutoff goes by the database's clock otherwise. */
  now?: () => Date;
  limits?: Partial<Limits>;
  /** Told about everything that is the server's fault. The player only reads that something went wrong. */
  log?: (what: string, error: unknown) => void;
  registry?: Registry;
}
type Vars = { Variables: { asker: Asker } };
type Ctx = Context<Vars>;

const orderView = (o: Order) => ({ id: o.seq, clientId: o.clientId, name: o.type, args: o.args, week: o.forTick, status: o.status, reason: o.reason, receivedAt: o.receivedAt.toISOString() });
const iso = (d: Date | null): string | null => d && d.toISOString();
/** Whether the client already has this version. The header can list several, and mark them as weak. */
const matches = (header: string | undefined, etag: string): boolean => (header ?? '').split(',').some((t) => t.trim() === '*' || t.trim().replace(/^W\//, '') === etag);

export function createApp(opts: AppOptions): Hono<Vars> {
  const { db, worldId, resolveAccount, signIn, allowedOrigin, addressOf = () => 'unknown', now, registry = ORDER_TYPES, log = (what, error) => console.error(what, error) } = opts;
  const app = new Hono<Vars>(), time = (): Date => now?.() ?? new Date(), wait = rateLimiter({ ...LIMITS, ...opts.limits }), page = mePages(db, worldId), seen = new Map<string, number>();

  const fail = (c: Ctx, e: ApiError): Response => {
    if (e.more.retryAfter) c.header('Retry-After', String(e.more.retryAfter));
    return c.json({ error: { code: e.code, message: e.message, ...e.more } }, STATUS[e.code]);
  };
  app.onError((e, c) => {
    if (e instanceof ApiError) return fail(c, e);
    log(`${c.req.method} ${c.req.path}`, e);
    return fail(c, new ApiError('internal', 'Something went wrong. Try again in a moment'));
  });
  app.notFound((c) => fail(c, new ApiError('not_found', 'There is nothing here')));

  app.use(async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Content-Type-Options', 'nosniff');
    await next();
  });
  if (allowedOrigin) app.use(cors({ origin: allowedOrigin, credentials: true, allowMethods: ['GET', 'POST', 'DELETE'], exposeHeaders: ['ETag', 'Retry-After'], maxAge: 600 }));
  // Another site's page can make a browser send a request, sign-in and all. The browser then says which site it was. A cookie comes from a
  // browser, so with one it has to say so. Programs that are not browsers send neither.
  app.use(async (c, next) => {
    const from = c.req.header('origin');
    const sure = from === undefined ? c.req.header('cookie') === undefined : from === allowedOrigin;
    if (!sure && c.req.method !== 'GET' && c.req.method !== 'HEAD') throw new ApiError('origin_not_allowed', 'This page may not do that');
    await next();
  });

  const count = (who: string, kind: Kind): void => {
    const seconds = wait(who, kind, +time());
    if (seconds) throw new ApiError('too_many_requests', 'Too many requests. Wait a moment', { retryAfter: seconds });
  };
  const setCookies = (c: Ctx, cookies: string[] = []): void => { for (const cookie of cookies) c.header('Set-Cookie', cookie, { append: true }); };
  const signedIn = (kind: Kind): MiddlewareHandler<Vars> => async (c, next) => {
    const asker = await resolveAccount(c.req.raw);
    if (!asker) { count(addressOf(c), 'signedOut'); throw new ApiError('not_signed_in', 'Sign in first'); }
    count(asker.accountId, kind);
    c.set('asker', asker);
    setCookies(c, asker.cookies);
    await next();
  };
  const noCompany = (): ApiError => new ApiError('no_company', 'You have no company in this world');
  /** The asker's company and founder. Whatever a request says about them is never read. */
  const player = async (c: Ctx): Promise<{ worldId: number; companyId: string; founderId: string }> => {
    const { companyId } = c.get('asker'), founderId = companyId === null ? undefined : await founderOf(db, worldId, companyId);
    if (companyId === null || founderId === undefined) throw noCompany();
    return { worldId, companyId, founderId };
  };
  const taken = (r: Taken): Order => {
    if (r.ok) return r.order;
    if (r.cause !== undefined) log('order_failed', r.cause);
    throw new ApiError(r.code, r.error, r.reopensAt === undefined ? {} : { reopensAt: iso(r.reopensAt) });
  };
  const week = async () => {
    const w = await currentWeek(db, worldId, now?.());
    if (!w) throw new ApiError('world_not_ready', 'The world has not started yet');
    return w;
  };

  app.get('/clock', signedIn('read'), async (c) => {
    const w = await week();
    return c.json({
      week: w.number, status: w.status === 'held' ? 'held' : w.open ? 'open' : 'resolving',
      ordersCloseAt: w.open ? iso(w.cutoffAt) : null, resolvesAt: w.status === 'held' ? null : iso(w.resolvesAt), serverTime: w.now.toISOString(),
    });
  });

  app.get('/me', signedIn('read'), async (c) => {
    const { accountId, companyId } = c.get('asker'), at = time(), mine = companyId === null ? null : await page(companyId);
    if (+at - (seen.get(accountId) ?? -Infinity) >= SEEN_EVERY_MS) {
      if (seen.size >= 10_000) seen.clear(); // the database checks the time as well
      await markSeen(db, accountId, at);
      seen.set(accountId, +at);
    }
    if (!mine) throw noCompany();
    c.header('ETag', mine.etag);
    c.header('Cache-Control', 'private, no-cache'); // to be kept, and asked about every time
    if (matches(c.req.header('if-none-match'), mine.etag)) return c.body(null, 304);
    c.header('Content-Type', 'application/json');
    return c.body(mine.body);
  });

  app.get('/orders', signedIn('read'), async (c) => c.json({ orders: (await ordersOf(db, worldId, (await player(c)).founderId)).map(orderView) }));

  const limitBody = bodyLimit({ maxSize: MAX_BODY, onError: () => { throw new ApiError('body_too_large', 'The request is too large'); } });
  /** What was sent, as an object. `shape` says what it should have been. */
  const sentObject = async (c: Ctx, shape: string): Promise<Record<string, unknown>> => {
    if (!/^application\/json\s*(;|$)/i.test(c.req.header('content-type') ?? '')) throw new ApiError('not_json', 'The server takes application/json');
    const text = await c.req.text();
    let sent: unknown;
    try { sent = JSON.parse(text); } catch { throw new ApiError('bad_json', 'The request cannot be read'); }
    if (typeof sent !== 'object' || sent === null || Array.isArray(sent)) throw new ApiError('bad_request', shape);
    return sent as Record<string, unknown>;
  };

  if (signIn) {
    const anyone: MiddlewareHandler<Vars> = async (c, next) => { count(addressOf(c), 'signedOut'); await next(); };
    const emailIn = (sent: unknown): string => {
      const email = typeof sent === 'string' ? normalEmail(sent) : null;
      if (email === null) throw new ApiError('bad_email', 'This is not an email address');
      return email;
    };
    app.post('/sign-in/code', anyone, limitBody, async (c) => {
      const { email } = await sentObject(c, 'Send an object with "email"');
      await signIn.requestCode(emailIn(email), addressOf(c), time());
      return c.json({ sent: true });
    });
    app.post('/sign-in', anyone, limitBody, async (c) => {
      const { email, code, keep = 'cookie' } = await sentObject(c, 'Send an object with "email" and "code"');
      if (typeof code !== 'string' || (keep !== 'cookie' && keep !== 'token')) throw new ApiError('bad_request', '"code" is text, and "keep" is "cookie" or "token"');
      const { token, cookies } = await signIn.verify(emailIn(email), code.replace(/\s/g, '').slice(0, 20), addressOf(c), time());
      if (keep === 'token') return c.json({ signedIn: true, token }); // for an app; a browser's scripts never see it
      setCookies(c, cookies);
      return c.json({ signedIn: true });
    });
    app.post('/sign-out', anyone, async (c) => { setCookies(c, await signIn.signOut(c.req.raw)); return c.json({ signedIn: false }); });
    app.post('/sign-out/everywhere', signedIn('order'), async (c) => {
      c.header('Set-Cookie', undefined); // a renewed cookie would come before the one that removes it
      setCookies(c, await signIn.signOutEverywhere(c.req.raw));
      return c.json({ signedIn: false });
    });
  }

  /** The one route that shows an email address: the asker's own. */
  app.get('/account', signedIn('read'), async (c) => {
    const own = await ownAccount(db, c.get('asker').accountId);
    if (!own) throw new ApiError('not_signed_in', 'Sign in first');
    return c.json({ email: own.email, joinedAt: iso(own.joinedAt) });
  });

  app.post('/orders', signedIn('order'), limitBody, async (c) => {
    const { name, args = {}, clientId, week: only } = await sentObject(c, 'An order is an object with "name", "args" and "clientId"');
    if (typeof name !== 'string' || typeof clientId !== 'string') throw new ApiError('bad_request', 'An order says "name" and "clientId"');
    if (only !== undefined && !Number.isSafeInteger(only)) throw new ApiError('bad_request', '"week" is the number of a week');
    const order = { ...(await player(c)), clientId, type: name, args, week: only as number | undefined };

    if (orderType(name, registry)?.when === 'immediate') {
      count(c.get('asker').accountId, 'trade');
      return c.json({ order: orderView(taken(await tradeNow(db, order, now, registry))), appliesNextWeek: false });
    }
    const done = taken(await submitOrder(db, order, now?.(), registry)), w = await week(), later = done.status === 'queued' && done.forTick > w.number;
    return c.json({ order: orderView(done), appliesNextWeek: later, ...(later ? { message: `Orders for week ${w.number} have closed. This one applies next week, in week ${done.forTick}` } : {}) });
  });

  app.delete('/orders/:id', signedIn('order'), async (c) => {
    const id = c.req.param('id'), { founderId } = await player(c);
    if (!/^\d{1,15}$/.test(id)) throw new ApiError('order_not_found', 'There is no such order');
    return c.json({ order: orderView(taken(await cancelOrder(db, { worldId, founderId, seq: Number(id) }, now?.()))) });
  });
  return app;
}
