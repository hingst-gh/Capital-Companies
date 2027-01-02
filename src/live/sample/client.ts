/** The server's place in the preview with sample data: it answers from what was recorded, and nothing leaves the page. See `docs/live-app.md`. */
import { LiveError } from '../client.ts';
import type { Client } from '../client.ts';
import type { Ranks } from '../ranks.ts';
import type { Account, Catalog, Clock, CompanyStatements, Me, Order, PastStatements } from '../types.ts';
import { kept, keyOf, shifted } from './recording.ts';
import type { Kept } from './recording.ts';

export interface World { recordedAt: string; clock: Clock; me: Me; orders: Order[]; account: Account; info: Record<string, unknown>; catalog: Catalog; /** Our earlier periods, by report. */ past: Record<PastStatements['report'], PastStatements> }
export interface Recording { world: World; statements: Record<string, CompanyStatements>; previews: Record<string, Kept>; /** Made by hand, with the companies of the recording. */ ranks: Ranks }

export const ONLY = 'This is a preview with sample data. Nothing is sent.', NO_FIGURES = 'This is a preview with sample data. It has no figures for this choice.';
const MINUTE = 60_000, /** What is left of the week when the page opens, and when it is given that much again. */ LEFT = 288 * MINUTE, LEAST = 60 * MINUTE;

export function sampleClient({ world, statements, previews, ranks }: Recording, now: () => number = Date.now): Client {
  const moved = now() - Date.parse(world.recordedAt), me = shifted(world.me, moved), orders = shifted(world.orders, moved), account = shifted(world.account, moved);
  let ends = now() + LEFT, signedIn = true, given = false;
  const clock = (): Clock => {
    if (ends - now() < LEAST) ends = now() + LEFT;
    return { ...world.clock, status: 'open', serverTime: new Date(now()).toISOString(), ordersCloseAt: new Date(ends - MINUTE).toISOString(), resolvesAt: new Date(ends).toISOString() };
  };
  // Neither code makes the app try again or sign anybody out.
  const only = async (): Promise<never> => { throw new LiveError('bad_arguments', ONLY); };
  const own = async <T>(answer: () => T): Promise<T> => { if (!signedIn) throw new LiveError('not_signed_in', 'You are not signed in.'); return answer(); };
  return {
    clock: () => own(clock),
    me: (had = true) => own(() => { if (had && given) return 'unchanged'; given = true; return me; }),
    orders: () => own(() => orders),
    account: () => own(() => account),
    catalog: async () => world.catalog,
    statements: (id) => own(() => { const found = Object.hasOwn(statements, id) ? statements[id] : null; if (!found) throw new LiveError('not_found', NO_FIGURES); return found; }),
    pastStatements: (report) => own(() => world.past[report]),
    ranks: () => own(() => ranks),
    preview: (body) => own(() => { const result = kept(previews, keyOf(body)); if (result === undefined) throw new LiveError('preview_failed', NO_FIGURES); return { result }; }),
    send: only, cancel: only, startTestCompany: only, signInCode: only,
    signsInByEmail: async () => true,
    offersTestCompany: async () => false,
    signIn: async () => { signedIn = true; given = false; },
    signOut: async () => { signedIn = false; },
    /** Nobody is asked who they are: whoever comes in is the player of the sample company. */
    actAs() { signedIn = true; given = false; },
    request: async <T>(method: string, path: string) => (method === 'GET' && path === '/info' ? { ...world.info, clock: clock() } : method === 'GET' && path === '/passkeys' ? { passkeys: [] } : await only()) as T,
    address: () => '#',
  };
}
