/** The one way to the server. Every other file asks this one, and gets plain answers or a `LiveError` with a sentence for the player. */
import { timeText } from './clock.ts';
import { timeOfDay } from './format.ts';
import { FROZEN } from './frozen.ts';
import type { Ranks } from './ranks.ts';
import type { Account, Args, Catalog, Claimed, Clock, CompanyStatements, ErrorCode, Me, Order, PastStatements, Sent } from './types.ts';

export class LiveError extends Error {
  readonly code: ErrorCode;
  /** Seconds to wait before asking again, when the server says so. */
  readonly retryAfter: number | null;
  /** When trading goes on, with `market_paused`. */
  readonly reopensAt: string | null;
  constructor(code: ErrorCode, message: string, more: { retryAfter?: number | null; reopensAt?: string | null } = {}) {
    super(message); this.code = code; this.retryAfter = more.retryAfter ?? null; this.reopensAt = more.reopensAt ?? null;
  }
}
/** What went wrong, for the player, with the time to wait or to come back if the server named one. */
export function sayError(e: unknown): string {
  if (!(e instanceof LiveError)) return 'Something went wrong in the app. Try again.';
  if (e.reopensAt) return `${e.message} Trading goes on around ${timeOfDay(Date.parse(e.reopensAt), Date.now())}.`;
  return e.retryAfter ? `${e.message} You can go on in ${timeText(e.retryAfter * 1000)}.` : e.message;
}
/** Trying again later may help, and nothing is wrong with what was asked. */
export const passing = (e: unknown): boolean => e instanceof LiveError && ['offline', 'server_down', 'internal'].includes(e.code);

export interface Client {
  clock(): Promise<Clock>;
  /** The player's view. With `had`, for a caller who still has the one given last: "unchanged" when that one still holds. */
  me(had?: boolean): Promise<Me | 'unchanged'>;
  orders(): Promise<Order[]>;
  /** Sends one order. If the answer gets lost it is sent again under the same id, which the server takes as the same order. `id` is for a caller who may have to try again later. */
  send(name: string, args?: Args, id?: string): Promise<Sent>;
  /** What something would do. The body names a preview or an order; see `preview.ts`. */
  preview(body: unknown): Promise<{ result: unknown }>;
  cancel(id: number): Promise<Order>;
  account(): Promise<Account>;
  /** The names and public rules of the game. The server lets the browser keep them for a day, so this may answer without asking it. */
  catalog(): Promise<Catalog>;
  /** The closed statements of a listed company. */
  statements(companyId: string): Promise<CompanyStatements>;
  /** Our own closed periods before the current one, newest first, as many as the server keeps of them. */
  pastStatements(report: PastStatements['report']): Promise<PastStatements>;
  /** The leaderboards. The last answer is given again while the server says that it still holds. */
  ranks(): Promise<Ranks>;
  /** Whether the server signs people in by email. A development server does not. Sends nothing to anybody. */
  signsInByEmail(): Promise<boolean>;
  signInCode(email: string): Promise<void>;
  /** `remember`: stay signed in after the browser is closed. */
  signIn(email: string, code: string, remember?: boolean): Promise<void>;
  signOut(everywhere?: boolean): Promise<void>;
  /** Whether this is a development server that gives out test companies. Makes nothing. */
  offersTestCompany(): Promise<boolean>;
  /** Development only: gives a test account the company of the world. `had` is the account used here last: if it has the company, it gets it again. */
  startTestCompany(had?: string): Promise<Claimed>;
  /** Development only: the account to be, or null to go by the cookie. */
  actAs(account: string | null): void;
  /** Any other route, for `door/auth.ts`. */
  request<T>(method: string, path: string, body?: unknown): Promise<T>;
  /** The full address of a route, to open as a page. */
  address(path: string): string;
}

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const TIMEOUT_MS = 15_000;
const DOWN = 'The game does not answer right now.';
/** The server's words as a sentence. */
export const sentence = (text: string): string => (/[.!?]$/.test(text) ? text : text + '.');

export function createClient({ base, fetch: ask = (...a) => fetch(...a), newId = () => crypto.randomUUID() }: { base: string; fetch?: typeof fetch; newId?: () => string }): Client {
  const root = base.replace(/\/+$/, '');
  let account: string | null = null, etag: string | null = null, ranked: { etag: string; ranks: Ranks } | null = null;
  /** Somebody else may ask from now on. */
  const forget = (): void => { etag = null; ranked = null; };

  async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}): Promise<Response> {
    let r: Response;
    try {
      r = await ask(root + path, {
        method, credentials: 'include', keepalive: method !== 'GET', // an order sent as the page closes still goes out
        signal: AbortSignal.timeout(TIMEOUT_MS), body: body === undefined ? undefined : JSON.stringify(body),
        headers: { ...(account ? { 'x-dev-account': account } : {}), ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...headers },
      });
    } catch { throw new LiveError('offline', 'The game cannot be reached. Check your connection.'); }
    if (r.ok || r.status === 304) return r;
    const sent = (await r.json().catch(() => null)) as { error?: { code?: unknown; message?: unknown; retryAfter?: unknown; reopensAt?: unknown } } | null, e = sent?.error;
    // What answers without the server's own kind of error is something between it and us.
    if (typeof e?.code !== 'string' || typeof e.message !== 'string') throw new LiveError('server_down', DOWN);
    const wait = Number(r.headers.get('retry-after') ?? e.retryAfter);
    throw new LiveError(e.code as ErrorCode, e.code === 'frozen' ? FROZEN : sentence(e.message), { retryAfter: wait > 0 ? wait : r.status === 429 ? 60 : null, reopensAt: typeof e.reopensAt === 'string' ? e.reopensAt : null });
  }
  const read = async <T>(r: Response): Promise<T> => { try { return (await r.json()) as T; } catch { throw new LiveError('server_down', DOWN); } };
  const get = async <T>(path: string): Promise<T> => read<T>(await call('GET', path));
  const post = async <T>(path: string, body: unknown): Promise<T> => read<T>(await call('POST', path, body));

  return {
    clock: () => get('/clock'),
    async me(had = true) {
      const as = account, r = await call('GET', '/me', undefined, had && etag ? { 'if-none-match': etag } : {});
      if (r.status === 304) return 'unchanged';
      const me = await read<Me>(r);
      if (as === account) etag = r.headers.get('etag');
      return me;
    },
    orders: async () => (await get<{ orders: Order[] }>('/orders')).orders,
    async send(name, args = {}, id = newId()) {
      const order = { name, args, clientId: id };
      try { return await post<Sent>('/orders', order); } catch (e) { if (!passing(e)) throw e; }
      return post<Sent>('/orders', order);
    },
    preview: (body) => post('/preview', body),
    cancel: async (id) => (await read<{ order: Order }>(await call('DELETE', `/orders/${id}`))).order,
    account: () => get('/account'),
    catalog: () => get('/catalog'),
    statements: (companyId) => get(`/companies/${encodeURIComponent(companyId)}/statements`),
    pastStatements: (report) => get(`/me/statements?report=${report}`),
    async ranks() {
      const as = account, had = ranked, r = await call('GET', '/ranks', undefined, had ? { 'if-none-match': had.etag } : {});
      if (r.status === 304 && had) return had.ranks;
      const ranks = await read<Ranks>(r), tag = r.headers.get('etag');
      if (as === account && had === ranked) ranked = tag ? { etag: tag, ranks } : null;
      return ranks;
    },
    async signsInByEmail() {
      // No route tells. Without an address the sign-in route refuses, and a server that has no such route says that instead.
      try { await post('/sign-in/code', {}); } catch (e) {
        if (!(e instanceof LiveError)) throw e;
        if (e.code === 'not_found') return false;
        if (e.code !== 'bad_email') throw e;
      }
      return true;
    },
    async offersTestCompany() {
      // Without an account's id the route refuses, and a server without the route says that instead.
      try { await call('POST', '/dev/claim'); } catch (e) {
        if (!(e instanceof LiveError)) throw e;
        if (e.code === 'not_found') return false;
        if (e.code !== 'not_signed_in') throw e;
      }
      return true;
    },
    startTestCompany: async (had = '') => read(await call('POST', '/dev/claim', undefined, { 'x-dev-account': UUID.test(had) ? had : newId() })),
    signInCode: async (email) => { await post('/sign-in/code', { email }); },
    signIn: async (email, code, remember = false) => { await post('/sign-in', { email, code, remember }); forget(); },
    async signOut(everywhere = false) {
      if (!account) await call('POST', everywhere ? '/sign-out/everywhere' : '/sign-out');
      account = null; forget();
    },
    actAs(id) { account = id; forget(); },
    request: async (method, path, body) => read(await call(method, path, body)),
    address: (path) => root + path,
  };
}
