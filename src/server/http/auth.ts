/** Who is asking. The rest of the server knows only `ResolveAccount`; how a person proves who they are stays behind it. */
import { accountById } from '../../db/accounts.ts';
import type { Db } from '../../db/client.ts';
import { emailFrom } from './email.ts';
import type { SendEmail } from './email.ts';
import { isProduction } from './env.ts';
import type { Env } from './env.ts';
import { GOOGLE, googleSignIn } from './google.ts';
import type { GoogleConfig, Provider } from './google.ts';
import { invitedFrom } from './invited.ts';
import { passkeys, takesPasskeys } from './passkeys.ts';
import { emailSignIn, limiter } from './signIn.ts';
import type { SignIn } from './signIn.ts';

/** `companyId` is null for a person who has no company in this world. `cookies` are `Set-Cookie` lines to send along with the answer, `session` the id of the session. */
export interface Asker { accountId: string; companyId: string | null; cookies?: string[]; session?: string }
export type ResolveAccount = (request: Request) => Promise<Asker | null>;
/** `signIn` is null when there is nothing to sign in to: development sign-in, which `development` stands for. */
export interface Connected { resolveAccount: ResolveAccount; signIn: SignIn | null; development: boolean }

/** Names the account that is asking, for development. Whoever sends it is believed. */
export const DEV_HEADER = 'x-dev-account';
export const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export const isLoopback = (host: string): boolean => ['127.0.0.1', '::1', 'localhost'].includes(host);

/** Our route that Google sends people back to. */
export const GOOGLE_CALLBACK = '/sign-in/google/callback';
const hostOf = (address: string): string => new URL(address).hostname;
/** Whether a domain is a host itself or one that the host is under. A bare ending such as `app` belongs to everybody, so it does not count. */
const covers = (domain: string, host: string): boolean => domain === host || (domain.includes('.') && !domain.startsWith('.') && host.endsWith(`.${domain}`));
/** The addresses sign-in goes by. All of them come from the settings and none from a request. */
function addressesFrom(env: Env): { origin: string; api: string | null; rpId: string; cookieDomain?: string } {
  const { ALLOWED_ORIGIN: origin, PASSKEY_RP_ID, COOKIE_DOMAIN: cookieDomain } = env, production = isProduction(env);
  if (!origin) throw new Error('Set ALLOWED_ORIGIN to the address of the game: sign-in takes requests from its pages only.');
  if (!URL.canParse(origin)) throw new Error('ALLOWED_ORIGIN takes one address without a path, such as https://play.example.com.');
  const api = env.API_ADDRESS || (production ? null : `http://localhost:${env.PORT || 8787}`), rpId = PASSKEY_RP_ID || hostOf(origin);
  if (api && (!URL.canParse(api) || new URL(api).origin !== api)) throw new Error('API_ADDRESS takes one address without a path, such as https://api.example.com.');
  if (api && production && !api.startsWith('https:')) throw new Error('API_ADDRESS has to start with https:// in production.');
  if (!covers(rpId, hostOf(origin))) throw new Error('PASSKEY_RP_ID has to be the host of ALLOWED_ORIGIN or a domain above it, such as example.com for https://play.example.com.');
  // A browser throws away a cookie for a domain the server is not under, and nobody could sign in.
  if (cookieDomain && ![origin, ...(env.API_ADDRESS ? [env.API_ADDRESS] : [])].every((a) => covers(cookieDomain, hostOf(a)))) throw new Error('COOKIE_DOMAIN has to be a domain that the hosts of ALLOWED_ORIGIN and API_ADDRESS are both under, such as example.com.');
  return { origin, api, rpId, ...(cookieDomain ? { cookieDomain } : {}) };
}
/** Google sign-in is there when it has both its settings. */
function googleFrom(env: Env, api: string | null, provider: Provider): GoogleConfig | null {
  const { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: clientSecret } = env;
  if (!clientId || !clientSecret) return null;
  if (!api) throw new Error('Set API_ADDRESS to the address of this server, such as https://api.example.com: Google sends people back to it.');
  return { clientId, clientSecret, callback: api + GOOGLE_CALLBACK, provider };
}

/**
 * The sign-in the environment asks for. Throws when there is none that may be used: a server that lets nobody in, or anybody, must not start.
 * In tests `sendEmail` stands in for the way of sending that the environment names, and `provider` for Google.
 */
export function signInFrom(env: Env, sendEmail?: SendEmail, provider: Provider = GOOGLE): { development: boolean; connect: (db: Db, worldId: number) => Connected } {
  const production = isProduction(env);
  if (!production && env.DEV_SIGN_IN === '1') {
    if (env.HOST && !isLoopback(env.HOST)) throw new Error('With DEV_SIGN_IN=1 anybody can be anyone, so HOST has to stay localhost.');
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
  const { AUTH_SECRET: secret } = env;
  if (!secret) throw new Error(`No sign-in is set up. Set AUTH_SECRET to sign in by emailed code${production ? '' : ', or on your own machine DEV_SIGN_IN=1 to take the account from a header'}.`);
  if (production && env.DEV_SIGN_IN) throw new Error('DEV_SIGN_IN must not be set when NODE_ENV is production.');
  if (secret.length < 32) throw new Error('AUTH_SECRET is too short. Make one: openssl rand -base64 32');
  const { origin, api, rpId, cookieDomain } = addressesFrom(env), google = googleFrom(env, api, provider), invited = invitedFrom(env), { EMAIL_SIGN_IN: byEmail = '' } = env;
  if (!['', 'on', 'off'].includes(byEmail)) throw new Error('EMAIL_SIGN_IN is off, or on or empty.');
  // A passkey is only ever added by somebody who has signed in another way.
  if (byEmail === 'off' && !google) throw new Error('With EMAIL_SIGN_IN=off nobody could sign in. Set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET.');
  // Without emails their settings are not needed.
  const send = byEmail === 'off' ? null : sendEmail ?? emailFrom(env);
  return {
    development: false,
    connect: (db, worldId) => {
      const signIn: SignIn = {
        ...emailSignIn(db, { secret, origin, cookieDomain, sendEmail: send, invited }), limit: limiter(db, secret),
        google: google && googleSignIn(db, secret, google), passkeys: takesPasskeys(origin) ? passkeys(db, { secret, origin, rpId }) : null,
      };
      return {
        signIn, development: false,
        resolveAccount: async (request) => {
          const who = await signIn.who(request), account = who && (await accountById(db, who.accountId, worldId));
          return account ? { ...account, cookies: who.cookies, session: who.session } : null;
        },
      };
    },
  };
}
