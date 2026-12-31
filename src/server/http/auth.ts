/**
 * Who is asking. The rest of the server knows only `ResolveAccount`; how a person proves who they are stays behind it. Real sign-in (an
 * emailed code) is still to be built: add it to `signInFrom`, reading its session and looking the account up with `accountById`.
 */
import { accountById } from '../../db/accounts.ts';
import type { Queryable } from '../../db/client.ts';

/** `companyId` is null for a person who has no company in this world. */
export interface Asker { accountId: string; companyId: string | null }
export type ResolveAccount = (request: Request) => Promise<Asker | null>;
export type Env = Readonly<Record<string, string | undefined>>;

export const isProduction = (env: Env): boolean => env.NODE_ENV?.trim().toLowerCase() === 'production';
/** Names the account that is asking, for development. Whoever sends it is believed. */
export const DEV_HEADER = 'x-dev-account';
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/** The sign-in the environment asks for. Throws when there is none that may be used: a server that lets nobody in, or anybody, must not start. */
export function signInFrom(env: Env): { development: boolean; resolver: (db: Queryable, worldId: number) => ResolveAccount } {
  if (isProduction(env)) throw new Error('No sign-in is set up. The development sign-in is never used when NODE_ENV is production.');
  if (env.DEV_SIGN_IN !== '1') throw new Error('No sign-in is set up. On your own machine, set DEV_SIGN_IN=1 to take the account from a header.');
  return {
    development: true,
    resolver: (db, worldId) => async (request) => {
      const id = request.headers.get(DEV_HEADER);
      return id && UUID.test(id) ? (await accountById(db, id, worldId)) ?? null : null;
    },
  };
}
