/** The server's routes. Nothing here opens a socket or reads the environment: `main.ts` does, and tests call `app.request`. */
import { Hono } from 'hono';
import type { Context, MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getCookie, setCookie } from 'hono/cookie';
import { cors } from 'hono/cors';
import { createAccount, founderOf, joinStateOf, markSeen, ownAccount, SEEN_EVERY_MS } from '../../db/accounts.ts';
import type { Db } from '../../db/client.ts';
import { cancelOrder, GONE, lifeMark, madeBefore, ordersOf, submitOrder, THREW, waitingRefusal } from '../../db/orders.ts';
import type { Order, Taken } from '../../db/orders.ts';
import { migrationRefusal, shippedMigrations } from '../../db/migrate.ts';
import { accountForGoogle, unlinkGoogle } from '../../db/signIn.ts';
import { currentWeek } from '../../db/ticks.ts';
import { dateOf } from '../../engine/ledger.ts';
import { companyById, runningOf, tryOn, worldOf } from '../../engine/realm.ts';
import type { World } from '../../engine/realm.ts';
import { K } from '../../data/constants.ts';
import { SAVE_SCHEMA } from '../../engine/state.ts';
import { catalogOf } from '../catalog.ts';
import { claimCompany, joinAccount, nameReserved, opensAt } from '../join.ts';
import { rejoin } from '../rejoin.ts';
import { resolveHandles } from '../orders/handles.ts';
import { heldTo } from '../orders/settings.ts';
import type { Held } from '../orders/settings.ts';
import { orderType, ORDER_TYPES, readArgs } from '../orders/registry.ts';
import type { Registry } from '../orders/registry.ts';
import { tradeNow } from '../orders/trade.ts';
import { AWAY_TICKS } from '../tick/absence.ts';
import { WEEK_MS } from '../tick/run.ts';
import { orderEffect, PREVIEWS, runPreview, wrongArgs } from '../previews.ts';
import type { RefusalKind } from '../previews.ts';
import { companyStatements, fullRanks, PAST, pastStatements, ranksFor } from '../views/index.ts';
import { isUnplayed } from '../views/played.ts';
import { DEV_HEADER, GOOGLE_CALLBACK, UUID } from './auth.ts';
import type { Asker, ResolveAccount } from './auth.ts';
import { ApiError, STATUS } from './errors.ts';
import { GOOGLE_MINUTES } from './google.ts';
import { LIMITS, rateLimiter } from './limits.ts';
import type { Kind, Limits } from './limits.ts';
import { mePages, packedOf, pageOf } from './me.ts';
import type { Page } from './me.ts';
import { PASSKEY_MINUTES } from './passkeys.ts';
import type { PasskeyRow } from './passkeys.ts';
import { reader } from './reader.ts';
import { discreet, normalEmail } from './signIn.ts';
import type { Method, SignIn } from './signIn.ts';

/** The largest body taken, in bytes. */
export const MAX_BODY = 16 * 1024;

export interface AppOptions {
  db: Db;
  worldId: number;
  resolveAccount: ResolveAccount;
  /** Without it there are no routes for signing in. */
  signIn?: SignIn | null;
  /** Whether whoever asks is believed (`signInFrom`). Only then is there a `/dev/claim`. */
  development?: boolean;
  allowedOrigin: string | null;
  /** The game's page, when this server is to give it out at `/` (`gamePage.ts`). */
  gamePage?: Page | null;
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

export const orderView = (o: Order) => ({ id: o.seq, clientId: o.clientId, name: o.type, args: o.args, week: o.forTick, status: o.status, reason: o.reason, receivedAt: o.receivedAt.toISOString(), ...(o.replacedBy === null ? {} : { replacedBy: o.replacedBy }) });
/** An order as its founder sees it. `replacedBy` is there only when a newer one took its place. */
export type OrderRow = ReturnType<typeof orderView>;
export interface OrdersAnswer { orders: OrderRow[] }
/** The engine's sentence on why an order would be refused as things stand. */
export interface WouldRefuse { code: 'order_refused' | 'order_failed'; text: string }
export interface OrderAnswer { order: OrderRow; appliesNextWeek: boolean; wouldRefuse: WouldRefuse | null; /** The numbers of a setting that the server holds to a limit instead of refusing them, and what they become. */ held: Held[]; message?: string }
export interface ClockAnswer { week: number; /** `closed`: the cutoff has passed and resolving has not begun. */ status: 'held' | 'open' | 'closed' | 'resolving'; ordersCloseAt: string | null; resolvesAt: string | null; serverTime: string }
/** What anybody may know of the game before signing in. Without a world, all about it is null and no companies are counted. */
export interface InfoAnswer {
  /** As `GET /clock` gives it. */ clock: ClockAnswer | null;
  /** The date in the game. */ date: { month: number; year: number } | null;
  baseRate: number | null;
  /** Companies in business, those of computer players too. Frozen ones are not counted. */ companies: number;
  /** `remember`: whether staying signed in on a device can be chosen. */ signIn: { methods: (Method | 'dev')[]; remember: boolean };
  /** In cents. `ownCash`: what a founder has to begin with. `forCourses`: the part of it that does not go into the company, and is there for courses. */
  start: { ownCash: number; forCourses: number };
  /** After how many days without its player a company is frozen. */ freezeAfterDays: number;
  /** Changes when the shape of the game or the catalog does, but not with the cities in it. */ version: string | null;
}
/** `google`: whether a Google account is linked. `passkeys`: how many devices have fingerprint or face sign-in. */
export interface AccountAnswer { email: string | null; joinedAt: string; google: boolean; passkeys: number }
export interface PasskeysAnswer { passkeys: PasskeyRow[] }
/** `week`: the first week the company takes part in. */
export interface JoinOpened { waiting?: undefined; companyId: string; name: string; week: number }
/** The company is founded when the week is published. `opensAt`: when that is, as `resolvesAt` of the clock; null while a week is held. */
export interface JoinWaiting { waiting: true; name: string; opensAt: string | null }
export type JoinAnswer = JoinOpened | JoinWaiting;
/** The answer of `GET /me` to somebody who waits for their company. Anybody else without one gets the refusal `no_company`. */
export interface MeWaiting { joining: { name: string; opensAt: string | null } }
/** `resumesAt`: when the company goes on, null when that is not known yet. A company that does not stand still has nothing to rejoin. */
export type RejoinAnswer = { rejoining: true; resumesAt: string | null } | { rejoining: false };
/** How long `GET /ready` waits for the database, and how long its answer holds for whoever asks next. */
const READY_WAIT_MS = 3_000, READY_MS = 1_000;
/** How long a browser may go on using what `GET /info` said. */
const INFO_SECONDS = 5;
/**
 * What `?signin=` says at the game's address after the way to Google and back. `mismatch`: somebody who was signed in chose a Google account
 * with another address than theirs. Nothing was changed, and they are still signed in. `uninvited`: the address is not on the list of who may sign in.
 */
export type SignInReturn = 'ok' | 'failed' | 'mismatch' | 'uninvited';
/** What a browser holds between the two halves of a sign-in. Lax, so that it comes along when Google sends the browser back. */
const TICKET = { google: '__Secure-capital.google', passkey: '__Secure-capital.passkey' } as const;
const iso = (d: Date | null): string | null => d && d.toISOString();
/** Whether the client takes an answer packed with gzip. */
const unpacks = (header: string | undefined): boolean => (header ?? '').split(',').some((e) => /^\s*gzip\s*(;(?!\s*q=0(\.0*)?\s*$).*)?$/i.test(e));
/** Whether the client already has this version. The header can list several, and mark them as weak. */
const matches = (header: string | undefined, etag: string): boolean => (header ?? '').split(',').some((t) => t.trim() === '*' || t.trim().replace(/^W\//, '') === etag);

export function createApp(opts: AppOptions): Hono<Vars> {
  const { db, worldId, resolveAccount, signIn, development = false, allowedOrigin, gamePage = null, addressOf = () => 'unknown', now, registry = ORDER_TYPES, log = (what, error) => console.error(what, error) } = opts;
  const app = new Hono<Vars>(), time = (): Date => now?.() ?? new Date(), wait = rateLimiter({ ...LIMITS, ...opts.limits }), worlds = reader(db, worldId, registry, time), page = mePages(worlds), seen = new Map<string, { at: number; tick: number | null }>();

  const fail = (c: Ctx, e: ApiError): Response => {
    if (e.more.retryAfter) c.header('Retry-After', String(e.more.retryAfter));
    return c.json({ error: { code: e.code, message: e.message, ...e.more } }, STATUS[e.code]);
  };
  app.onError((e, c) => {
    if (!(e instanceof ApiError) || e.cause !== undefined) log(`${c.req.method} ${c.req.path}`, e instanceof ApiError ? e.cause : e);
    if (e instanceof ApiError) return fail(c, e);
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

  /** Writes down that the player is here: at once in a new week, and every few minutes. */
  const noteSeen = async (accountId: string, tick: number | null = null): Promise<void> => {
    const at = time(), had = seen.get(accountId);
    if (had && +at - had.at < SEEN_EVERY_MS && (tick === null || tick === had.tick)) return;
    if (seen.size >= 10_000) seen.clear(); // the database checks the time as well
    await markSeen(db, accountId, at);
    seen.set(accountId, { at: +at, tick });
  };

  const sendPage = (c: Ctx, page: Page, cache: string, type = 'application/json'): Response => {
    const pack = unpacks(c.req.header('accept-encoding'));
    c.header('ETag', pack ? `W/${page.etag}` : page.etag); // the same page, though not the same bytes
    c.header('Cache-Control', cache);
    c.header('Vary', 'Accept-Encoding', { append: true });
    if (matches(c.req.header('if-none-match'), page.etag)) return c.body(null, 304);
    c.header('Content-Type', type);
    if (!pack) return c.body(page.body);
    c.header('Content-Encoding', 'gzip');
    return c.body(packedOf(page));
  };
  const ASK_EVERY_TIME = 'private, no-cache'; // to be kept, and asked about every time
  /** The asker's company, as published and with its waiting orders. */
  const mineOf = async (c: Ctx) => { const { companyId } = c.get('asker'), mine = companyId === null ? null : await worlds.mine(companyId); if (!mine) throw noCompany(); return mine; };

  const clockOf = (w: Awaited<ReturnType<typeof week>>): ClockAnswer => ({
    week: w.number, status: w.status === 'open' && !w.open ? 'closed' : w.status === 'closed' || w.status === 'published' ? 'resolving' : w.status,
    ordersCloseAt: w.open ? iso(w.cutoffAt) : null, resolvesAt: w.status === 'held' ? null : iso(w.resolvesAt), serverTime: w.now.toISOString(),
  });
  app.get('/clock', signedIn('read'), async (c) => c.json<ClockAnswer>(clockOf(await week())));

  app.get('/me', signedIn('read'), async (c) => {
    const { accountId, companyId } = c.get('asker'), mine = companyId === null ? null : await page(companyId);
    await noteSeen(accountId, mine?.tick);
    if (!mine) {
      const { waiting } = await joinStateOf(db, accountId);
      if (companyId !== null || waiting === null) throw noCompany();
      return c.json<MeWaiting>({ joining: { name: waiting, opensAt: iso(opensAt(await week())) } });
    }
    return sendPage(c, mine, ASK_EVERY_TIME);
  });

  /** Earlier closed periods of the asker's own books. `back`: how many, the most there are when left out. It is always the asker's company: nothing in the request names one. */
  app.get('/me/statements', signedIn('read'), async (c) => {
    const { companyId } = await player(c), report = c.req.query('report') ?? '', back = c.req.query('back');
    if (!Object.hasOwn(PAST, report)) throw new ApiError('bad_request', 'The report is month, quarter or year');
    if (back !== undefined && !/^[1-9]\d{0,3}$/.test(back)) throw new ApiError('bad_request', 'How far back is a whole number from 1');
    const mine = companyById((await worlds.world()).state, companyId);
    if (!mine || mine.ai) throw noCompany();
    return sendPage(c, pageOf(pastStatements(mine, report as keyof typeof PAST, back === undefined ? undefined : Number(back))), ASK_EVERY_TIME);
  });

  /** The same until the game itself changes, so it is made once. A browser may use it for a day, and for a week more while it asks for a new one. */
  let catalog: Page | null = null;
  const catalogPage = async (): Promise<Page> => (catalog ??= pageOf(catalogOf((await worlds.world()).state)));
  /** What of the catalog anybody may have a mark of. Not the cities: with the public code, a mark of those would let somebody who never signed in try seeds until one fits. */
  let mark: string | undefined;
  const publicMark = async (): Promise<string> => (mark ??= pageOf({ ...catalogOf((await worlds.world()).state), cities: null }).etag.slice(1, 17));
  app.get('/catalog', signedIn('read'), async (c) => sendPage(c, await catalogPage(), 'private, max-age=86400, stale-while-revalidate=604800'));

  if (gamePage) {
    const host = allowedOrigin && new URL(allowedOrigin).host;
    app.get('/', (c) => {
      count(addressOf(c), 'signedOut');
      // The server can have a second address. Signing in works at one only, so the page is given out at that one.
      if (host && new URL(c.req.url).host !== host) return c.redirect(`${allowedOrigin}/`);
      return sendPage(c, gamePage, 'no-cache', 'text/html; charset=UTF-8');
    });
  }

  const methods: InfoAnswer['signIn']['methods'] = development ? ['dev'] : [...(signIn?.byEmail === false ? [] : ['email' as const]), ...(signIn?.google ? ['google' as const] : []), ...(signIn?.passkeys ? ['passkey' as const] : [])];
  // For the host the server runs on, which asks often and without signing in. Not counted, so that they cost next to nothing and say nothing.
  app.get('/health', (c) => c.text('ok'));
  const shipped = shippedMigrations();
  let ready: { at: number; refusal: Promise<string | null> } | null = null;
  /** Null when the database answers and has had this version's migrations and no others. Asked once a second at most, whoever asks. */
  const notReady = (): Promise<string | null> => {
    const at = +time();
    if (!ready || at - ready.at >= READY_MS) {
      let late: NodeJS.Timeout;
      const refusal = Promise.race([
        migrationRefusal(db, { shipped }).then((why) => why && `not ready: ${why}`, () => 'not ready'), new Promise<string>((done) => { late = setTimeout(() => done('not ready'), READY_WAIT_MS); }),
      ]).finally(() => clearTimeout(late));
      ready = { at, refusal };
    }
    return ready.refusal;
  };
  app.get('/ready', async (c) => { const why = await notReady(); return why === null ? c.text('ok') : c.text(why, 503); });

  /** For a page nobody has signed in to yet. */
  app.get('/info', async (c) => {
    count(addressOf(c), 'signedOut');
    const [there] = await db.query('select 1 from game.worlds where id = $1', [worldId]), read = there ? await worlds.world() : null, s = read && read.state, w = s && await currentWeek(db, worldId, now?.());
    const { month, year } = dateOf((s?.tick ?? 0) + 1);
    c.header('cache-control', `public, max-age=${INFO_SECONDS}`);
    return c.json<InfoAnswer>({
      clock: w ? clockOf(w) : null, date: s && { month, year }, baseRate: s && K.baseRate, companies: read ? runningOf(read.state).filter((c) => !isUnplayed(c, read.played)).length : 0,
      start: { ownCash: K.startingPersonalCash, forCourses: K.startingPersonalCash - K.startingInjection }, freezeAfterDays: (AWAY_TICKS * WEEK_MS) / 86_400_000,
      signIn: { methods, remember: !!signIn }, version: s && `${SAVE_SCHEMA}-${await publicMark()}`,
    });
  });

  app.get('/companies/:id/statements', signedIn('read'), async (c) => {
    const { companyId } = await player(c), { state } = await worlds.world(), asker = companyById(state, companyId);
    if (!asker || asker.ai) throw noCompany();
    const r = companyStatements(state, asker, c.req.param('id'));
    if (r.code) throw new ApiError(r.code, r.refusal);
    return sendPage(c, pageOf(r), ASK_EVERY_TIME);
  });

  /** The whole boards of a published world, worked out once for all who ask and gone with it, like what `/me` shares. They hold figures nobody may see: only `ranksFor` may be sent. */
  const ranked = new WeakMap<World, ReturnType<typeof fullRanks>>();
  /** The leaderboards, as the asker may see them. Somebody without a company sees them as well, without a row of their own. */
  app.get('/ranks', signedIn('read'), async (c) => {
    await week(); // a world without a timetable has not started
    const { state, played } = await worlds.world(), w = worldOf(state);
    let all = ranked.get(w);
    if (!all) ranked.set(w, all = fullRanks(w, played));
    return sendPage(c, pageOf(ranksFor(all, c.get('asker').companyId)), ASK_EVERY_TIME);
  });

  app.get('/orders', signedIn('read'), async (c) => c.json<OrdersAnswer>({ orders: (await ordersOf(db, worldId, (await player(c)).founderId)).map(orderView) }));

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

  if (development && !signIn) {
    /** For development only: gives the account in the header the world's company, and makes the account if there is none with that id. */
    app.post('/dev/claim', async (c) => {
      const id = c.req.header(DEV_HEADER) ?? '';
      count(addressOf(c), 'signedOut');
      if (!UUID.test(id)) throw new ApiError('not_signed_in', `Send an account's id as ${DEV_HEADER}`);
      await createAccount(db, id);
      const r = await claimCompany(db, worldId, id);
      if (!r.ok) throw new ApiError(r.code, r.error);
      return c.json({ accountId: id.toLowerCase(), companyId: r.companyId });
    });
  }

  if (signIn) {
    const anyone: MiddlewareHandler<Vars> = async (c, next) => { count(addressOf(c), 'signedOut'); await next(); };
    const emailIn = (sent: unknown): string => {
      const email = typeof sent === 'string' ? normalEmail(sent) : null;
      if (email === null) throw new ApiError('bad_email', 'This is not an email address');
      return email;
    };
    /** Staying signed in is the default, as it was before there was a choice. */
    const rememberIn = (sent: unknown = true): boolean => {
      if (typeof sent !== 'boolean') throw new ApiError('bad_request', '"remember" is true or false');
      return sent;
    };
    const giveTicket = (c: Ctx, name: string, ticket: string, minutes: number): void => setCookie(c, name, ticket, { path: '/', httpOnly: true, secure: true, sameSite: 'Lax', maxAge: minutes * 60 });
    /** For both routes of the emailed code. */
    const byEmail: MiddlewareHandler<Vars> = async (_, next) => { if (!signIn.byEmail) throw new ApiError('not_found', 'This server sends no sign-in codes. Sign in with Google'); await next(); };
    app.post('/sign-in/code', anyone, byEmail, limitBody, async (c) => {
      const { email } = await sentObject(c, 'Send an object with "email"');
      await signIn.requestCode(emailIn(email), addressOf(c), time());
      return c.json({ sent: true });
    });
    app.post('/sign-in', anyone, byEmail, limitBody, async (c) => {
      const { email, code, keep = 'cookie', remember } = await sentObject(c, 'Send an object with "email" and "code"');
      if (typeof code !== 'string' || (keep !== 'cookie' && keep !== 'token')) throw new ApiError('bad_request', '"code" is text, and "keep" is "cookie" or "token"');
      const { token, cookies } = await signIn.verify(emailIn(email), code.replace(/\s/g, '').slice(0, 20), rememberIn(remember), addressOf(c), time());
      if (keep === 'token') return c.json({ signedIn: true, token }); // for an app; a browser's scripts never see it
      setCookies(c, cookies);
      return c.json({ signedIn: true });
    });

    const { google, passkeys, limit } = signIn;
    if (google) {
      /** Both routes are opened as pages, so whatever happens leads to a page: Google's, or the game's, which is told no more than how it went. */
      const back = (c: Ctx, how: SignInReturn): Response => c.redirect(`${allowedOrigin}/?signin=${how}`);
      const orBack = (work: (c: Ctx) => Promise<Response>) => async (c: Ctx): Promise<Response> => {
        try { count(addressOf(c), 'signedOut'); return await discreet(() => work(c)); } catch (e) {
          if (!(e instanceof ApiError)) log('sign-in with Google', e);
          return back(c, e instanceof ApiError && e.code === 'not_invited' ? 'uninvited' : 'failed');
        }
      };
      app.get('/sign-in/google/start', orBack(async (c) => {
        await limit('googleStarts', addressOf(c), time());
        const who = await signIn.who(c.req.raw), { location, ticket } = await google.start(!['0', 'false'].includes(c.req.query('remember') ?? ''), who?.accountId ?? null, time());
        setCookies(c, who?.cookies);
        giveTicket(c, TICKET.google, ticket, GOOGLE_MINUTES);
        return c.redirect(location);
      }));
      app.get(GOOGLE_CALLBACK, orBack(async (c) => {
        const ticket = getCookie(c, TICKET.google);
        giveTicket(c, TICKET.google, '', 0);
        await limit('googleReturns', addressOf(c), time());
        const { sub, email, remember, account } = await google.finish(ticket, { code: c.req.query('code'), state: c.req.query('state') }, time());
        if (account === null) signIn.admit(email); // before anything is written. Signed in, only the address of that account passes the next line
        const id = await accountForGoogle(db, sub, email, account);
        if (id === null) return back(c, 'mismatch');
        setCookies(c, (await signIn.open(id, remember)).cookies);
        return back(c, 'ok');
      }));
    }
    /** Always allowed: the emailed code remains as a way in. Also there when Google sign-in has been turned off since. */
    app.delete('/account/google', signedIn('order'), async (c) => { await unlinkGoogle(db, c.get('asker').accountId); return c.json({ google: false }); });

    if (passkeys) {
      const responseIn = (sent: unknown): object => {
        if (typeof sent !== 'object' || sent === null) throw new ApiError('bad_request', '"response" is what the browser gave');
        return sent;
      };
      const self = (c: Ctx): { accountId: string; session: string } => { const { accountId, session } = c.get('asker'); return { accountId, session: session! }; };
      app.post('/sign-in/passkey/start', anyone, async (c) => {
        await limit('passkeyStarts', addressOf(c), time());
        const { options, ticket } = await passkeys.signInStart(time());
        giveTicket(c, TICKET.passkey, ticket, PASSKEY_MINUTES);
        return c.json(options);
      });
      app.post('/sign-in/passkey/finish', anyone, limitBody, async (c) => {
        const { response, remember } = await sentObject(c, 'Send an object with "response"'), sent = responseIn(response), stay = rememberIn(remember);
        await limit('passkeyTries', addressOf(c), time());
        const accountId = await passkeys.signInFinish(getCookie(c, TICKET.passkey), sent, time());
        giveTicket(c, TICKET.passkey, '', 0);
        const { cookies } = await signIn.open(accountId, stay); // refuses who is not on the list, so it comes first
        await createAccount(db, accountId);
        setCookies(c, cookies);
        return c.json({ signedIn: true });
      });
      app.post('/passkeys/register/start', signedIn('order'), async (c) => {
        const who = self(c), own = await ownAccount(db, who.accountId);
        if (!own?.email) throw new ApiError('not_signed_in', 'Sign in first');
        return c.json(await passkeys.registerStart({ ...who, email: own.email }, time()));
      });
      app.post('/passkeys/register/finish', signedIn('order'), limitBody, async (c) => {
        const { response } = await sentObject(c, 'Send an object with "response"');
        return c.json(await passkeys.registerFinish(self(c), responseIn(response), time()));
      });
      app.get('/passkeys', signedIn('read'), async (c) => c.json<PasskeysAnswer>({ passkeys: await passkeys.list(self(c).accountId) }));
      app.delete('/passkeys/:id', signedIn('order'), async (c) => {
        const id = c.req.param('id');
        if (!UUID.test(id)) throw new ApiError('not_found', 'You have no such device');
        await passkeys.remove(self(c).accountId, id);
        return c.json({ removed: true });
      });
    }

    app.post('/sign-out', anyone, async (c) => { setCookies(c, await signIn.signOut(c.req.raw)); return c.json({ signedIn: false }); });
    app.post('/sign-out/everywhere', signedIn('order'), async (c) => {
      c.header('Set-Cookie', undefined); // a renewed cookie would come before the one that removes it
      setCookies(c, await signIn.signOutEverywhere(c.req.raw));
      return c.json({ signedIn: false });
    });
  }

  /** Shows the asker's own email address. The only other route that does is the one for adding a passkey, as the device lists those by it. */
  app.get('/account', signedIn('read'), async (c) => {
    const own = await ownAccount(db, c.get('asker').accountId);
    if (!own) throw new ApiError('not_signed_in', 'Sign in first');
    return c.json<AccountAnswer>({ ...own, joinedAt: own.joinedAt.toISOString() });
  });

  /** Founds a company for an account that has none. Not an order: it happens at once, or while a week is resolved, when that is published. */
  app.post('/join', signedIn('join'), limitBody, async (c) => {
    const { name } = await sentObject(c, 'Send an object with "name"');
    await week(); // a world without a timetable has not started
    const r = await joinAccount(db, worldId, c.get('asker').accountId, name, now);
    if (r.ok && r.waiting) return c.json<JoinAnswer>({ waiting: true, name: r.name, opensAt: iso(r.opensAt) });
    if (r.ok) return c.json<JoinAnswer>({ companyId: r.companyId, name: r.name, week: r.week });
    if (r.cause !== undefined) log('join', r.cause);
    throw new ApiError(r.code, r.error);
  });

  /** Ends an absence. Only this does: looking around never lets a frozen company go on. It can be pressed at any time, and waits for the next week like an order. */
  app.post('/rejoin', signedIn('order'), async (c) => {
    const r = await rejoin(db, { ...(await player(c)), accountId: c.get('asker').accountId }, now?.());
    return c.json<RejoinAnswer>(r.rejoining ? { rejoining: true, resumesAt: iso(r.resumesAt) } : { rejoining: false });
  });

  app.post('/orders', signedIn('order'), limitBody, async (c) => {
    const { name, args = {}, clientId, week: only } = await sentObject(c, 'An order is an object with "name", "args" and "clientId"');
    if (typeof name !== 'string' || typeof clientId !== 'string') throw new ApiError('bad_request', 'An order says "name" and "clientId"');
    if (only !== undefined && !Number.isSafeInteger(only)) throw new ApiError('bad_request', '"week" is the number of a week');
    const order = { ...(await player(c)), clientId, type: name, args, week: only as number | undefined };
    await noteSeen(c.get('asker').accountId);
    const called = name === 'renameCompany' ? (args as { name?: unknown } | null)?.name : undefined;
    if (typeof called === 'string' && await nameReserved(db, worldId, called)) throw new ApiError('name_taken', 'Another company already has this name');

    if (orderType(name, registry)?.when === 'immediate') {
      count(c.get('asker').accountId, 'trade');
      return c.json<OrderAnswer>({ order: orderView(taken(await tradeNow(db, order, now, registry, worlds.kept))), appliesNextWeek: false, wouldRefuse: null, held: [] });
    }
    const done = taken(await submitOrder(db, order, now?.(), registry)), w = await week(), later = done.status === 'queued' && done.forTick > w.number;
    // Orders are taken all the time, also while the week is resolved and while it is held. `submitOrder` refuses those of a frozen company until its player rejoins.
    // A look ahead and no more: the order waits whatever this says, because the world may be different when the week is resolved.
    const staged = done.status === 'queued' ? (await worlds.mine(order.companyId))?.staged : undefined, no = staged?.refused.find((r) => r.seq === done.seq), set = staged?.settings.find((x) => x.order === done.seq);
    const wouldRefuse: WouldRefuse | null = no ? { code: no.error === THREW ? 'order_failed' : 'order_refused', text: no.error } : null;
    return c.json<OrderAnswer>({ order: orderView(done), appliesNextWeek: later, wouldRefuse, held: set ? heldTo(done.args, set.values) : [], ...(later ? { message: `Orders for week ${w.number} have closed. This one applies next week, in week ${done.forTick}` } : {}) });
  });

  app.post('/preview', signedIn('read'), limitBody, async (c) => {
    const SHAPE = 'Send "args" with either "preview" or "order", the name of one', { preview: name, order, args: sent = {} } = await sentObject(c, SHAPE), { founderId, companyId } = await player(c);
    if ((typeof name === 'string') === (typeof order === 'string')) throw new ApiError('bad_request', SHAPE);
    const type = typeof name === 'string' ? (Object.hasOwn(PREVIEWS, name) ? PREVIEWS[name] : undefined) : orderType(order as string, registry);
    if (!type) throw name === undefined ? new ApiError('unknown_order', 'There is no such order') : new ApiError('unknown_preview', 'There is no such preview');
    const read = readArgs(type, sent);
    if (typeof read === 'string') throw new ApiError('bad_arguments', read);
    const mine = await mineOf(c), made = await madeBefore(db, worldId, [{ type, args: read }]), staged = 'on' in type ? type.on === 'staged' : type.when === 'queued';
    const from = staged ? mine.staged.company : mine.published, args = resolveHandles(type, read, (seq) => (staged && mine.staged.done.has(seq) ? null : made(companyId, seq)));
    if (typeof args === 'string') return c.json({ result: { refusal: args } });
    let said: { wrong: string } | { result: unknown };
    try {
      said = tryOn(from, (copy) => {
        copy.rng = 1; // the published world knows how the next roll comes out
        const wrong = 'on' in type ? wrongArgs(type, copy, args) : null;
        return wrong ? { wrong } : { result: 'on' in type ? runPreview(type, copy, args, mine.published) : orderEffect(type, copy, args) };
      });
    } catch (e) { log(`preview ${String(name ?? order)}`, e); throw new ApiError('preview_failed', 'This cannot be worked out'); }
    if ('wrong' in said) throw new ApiError('bad_arguments', said.wrong);
    const gone = args.life !== undefined && args.life !== lifeMark(mine.published), no = gone ? GONE : await waitingRefusal(db, { worldId, founderId, companyId }, type);
    return c.json(no === null ? said : { result: { ...(said.result as object), refusal: no, ...('on' in type ? { refusalKind: (gone ? 'life' : 'waiting') satisfies RefusalKind } : {}) } });
  });

  app.delete('/orders/:id', signedIn('order'), async (c) => {
    const id = c.req.param('id'), { founderId } = await player(c);
    if (!/^\d{1,15}$/.test(id)) throw new ApiError('order_not_found', 'There is no such order');
    return c.json({ order: orderView(taken(await cancelOrder(db, { worldId, founderId, seq: Number(id) }, now?.()))) });
  });
  return app;
}
