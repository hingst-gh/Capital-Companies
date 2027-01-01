/** Who is asking. The rest of the server knows only `ResolveAccount`; how a person proves who they are stays behind it. */
import { accountById } from '../../db/accounts.ts';
import type { Db } from '../../db/client.ts';
import { emailFrom } from './email.ts';
import type { SendEmail } from './email.ts';
import { isProduction } from './env.ts';
import type { Env } from './env.ts';
import { emailSignIn } from './signIn.ts';
import type { SignIn } from './signIn.ts';

/** `companyId` is null for a person who has no company in this world. `cookies` are `Set-Cookie` lines to send along with the answer. */
export interface Asker { accountId: string; companyId: string | null; cookies?: string[] }
export type ResolveAccount = (request: Request) => Promise<Asker | null>;
/** `signIn` is null when there is nothing to sign in to: development sign-in, which `development` stands for. */
export interface Connected { resolveAccount: ResolveAccount; signIn: SignIn | null; development: boolean }

/** Names the account that is asking, for development. Whoever sends it is believed. */
export const DEV_HEADER = 'x-dev-account';
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isLoopback = (host: string): boolean => ['127.0.0.1', '::1', 'localhost'].includes(host);

/**
 * The sign-in the environment asks for. Throws when there is none that may be used: a server that lets nobody in, or anybody, must not start.
 * `sendEmail` stands in for the way of sending that the environment names, in tests.
 */
export function signInFrom(env: Env, sendEmail?: SendEmail): { development: boolean; connect: (db: Db, worldId: number) => Connected } {
  const production = isProduction(env);
  if (!production && env.DEV_SIGN_IN === '1') {
    if (env.HOST && !isLoopback(env.HOST)) throw new Error('With DEV_SIGN_IN=1 anybody can be anyone, so HOST has to stay 127.0.0.1.');
    return {
      development: true,
      connect: (db, worldId) => ({
        signIn: null, development: true,
        resolveAccount: async (request) => {
          const id = request.headers.get(DEV_HEADER);
          return id && UUID.test(id) ? (await accountById(db, id, worldId)) ?? null : null;
        },
      }),
    };
  }
  const { AUTH_SECRET: secret, ALLOWED_ORIGIN: origin } = env;
  if (!secret) throw new Error(`No sign-in is set up. Set AUTH_SECRET to sign in by emailed code${production ? '' : ', or on your own machine DEV_SIGN_IN=1 to take the account from a header'}.`);
  if (production && env.DEV_SIGN_IN) throw new Error('DEV_SIGN_IN must not be set when NODE_ENV is production.');
  if (secret.length < 32) throw new Error('AUTH_SECRET is too short. Make one: openssl rand -base64 32');
  if (!origin) throw new Error('Set ALLOWED_ORIGIN to the address of the game: sign-in takes requests from its pages only.');
  const send = sendEmail ?? emailFrom(env);
  return {
    development: false,
    connect: (db, worldId) => {
      const signIn = emailSignIn(db, { secret, origin, sendEmail: send });
      return {
        signIn, development: false,
        resolveAccount: async (request) => {
          const who = await signIn.who(request), account = who && (await accountById(db, who.accountId, worldId));
          return account ? { ...account, cookies: who.cookies } : null;
        },
      };
    },
  };
}
