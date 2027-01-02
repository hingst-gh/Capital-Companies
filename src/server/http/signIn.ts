/**
 * Sign-in by a code sent to one's email address, and the sessions of every way in. The library Better Auth makes and checks both, in the
 * schema `auth`. Its own HTTP routes are not opened: only the few functions called here can be reached from outside.
 */
import { createHmac } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { createAuthEndpoint, isAPIError } from 'better-auth/api';
import { bearer, emailOTP } from 'better-auth/plugins';
import { createAccount } from '../../db/accounts.ts';
import type { Db } from '../../db/client.ts';
import { countAttempt, emailOf, sweepSignIn, uncountAttempt } from '../../db/signIn.ts';
import type { SendEmail } from './email.ts';
import { ApiError } from './errors.ts';
import type { GoogleSignIn } from './google.ts';
import { notInvited } from './invited.ts';
import type { Passkeys } from './passkeys.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const CODE_MINUTES = 10;
/** Wrong guesses before a code is worth nothing. */
export const CODE_ATTEMPTS = 5;
/** A session ends when it has not been used for this long, on a device that is to stay signed in. */
export const SESSION_DAYS = 30;
/** On any other device it ends with the browser, and on the server after this many hours without a visit. */
export const SHORT_HOURS = 24;
/** How long a session of either kind lasts, and how long after it was last prolonged a visit prolongs it again. */
const lasts = (remember: boolean): { ms: number; renewMs: number } => (remember ? { ms: SESSION_DAYS * DAY, renewMs: DAY } : { ms: SHORT_HOURS * HOUR, renewMs: HOUR });
/** How often: [times, in how long]. With 10 codes a day and 5 guesses each, guessing one's way into an account takes decades on average. */
export const SIGN_IN_LIMITS = {
  /** Codes to one email address, whoever asks. */
  emailHour: [5, HOUR], emailDay: [10, DAY],
  /** Codes asked for, and codes tried, from one network address. */
  addressCodes: [20, HOUR], addressTries: [30, 10 * MINUTE],
  /** Sign-ins begun and finished with a passkey and with Google, from one network address. */
  passkeyStarts: [30, 10 * MINUTE], passkeyTries: [30, 10 * MINUTE], googleStarts: [30, 10 * MINUTE], googleReturns: [30, 10 * MINUTE],
} as const satisfies Record<string, readonly [number, number]>;

export type Method = 'email' | 'google' | 'passkey';
export interface Session { /** For a program that keeps no cookies: sent as `Authorization: Bearer`. */ token: string; /** The `Set-Cookie` lines for a browser. */ cookies: string[] }
export interface EmailSignIn {
  /** Whether codes are sent at all. Without it the two functions below are never called. */
  byEmail: boolean;
  /** Throws when there is a list of who may sign in and this address is not on it. */
  admit(email: string): void;
  /** Sends a code. What happens is the same whether or not the address has an account. An `ApiError` with the fault as its `cause` when the email could not be sent. */
  requestCode(email: string, address: string, now: Date): Promise<void>;
  /** Turns a code into a session. The first time, it makes the account too. */
  verify(email: string, code: string, remember: boolean, address: string, now: Date): Promise<Session>;
  /** A session for somebody who has shown in another way who they are. Throws as `admit` does when the address of the account is not on the list. */
  open(userId: string, remember: boolean): Promise<Session>;
  /** Who a request is from, by its cookie or token (nobody, once their address is taken off the list), and the renewed cookie if it is time for one. `session` is the session's id. */
  who(request: Request): Promise<{ accountId: string; session: string; cookies: string[] } | null>;
  /** Both end sessions and give the `Set-Cookie` lines that remove the cookie. */
  signOut(request: Request): Promise<string[]>;
  signOutEverywhere(request: Request): Promise<string[]>;
}

/** Every way in, over HTTP. */
export interface SignIn extends EmailSignIn { limit: Limit; /** Null where a method is not set up. */ google: GoogleSignIn | null; passkeys: Passkeys | null }

/** A keyed hash, for what the tables should not hold as it is. */
export const keyed = (secret: string, text: string): string => createHmac('sha256', secret).update(text).digest('base64url');
/** Counts a try, and throws when there were too many. */
export type Limit = (rule: keyof typeof SIGN_IN_LIMITS, who: string, now: Date) => Promise<void>;
export const limiter = (db: Db, secret: string): Limit => async (rule, who, now) => {
  const [max, windowMs] = SIGN_IN_LIMITS[rule], seconds = await countAttempt(db, keyed(secret, `${rule}:${who}`), max, windowMs, now);
  if (seconds) throw new ApiError('too_many_requests', 'Too many tries. Wait before you try again', { retryAfter: seconds });
};

/** An address as it is stored, or null when it cannot be one. */
export function normalEmail(sent: string): string | null {
  const email = sent.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(email) ? email : null;
}
/** The faults of databases and email providers can quote what they were given, and faults are logged. */
export const discreet = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work(); } catch (e) {
    if (e instanceof ApiError || isAPIError(e)) throw e;
    throw new Error(`Sign-in failed: ${(e instanceof Error ? e.message : String(e)).replace(/[^\s"'(),:;<=>]+@[^\s"'(),:;<=>]+/g, '[email address]')}`);
  }
};

/**
 * The library makes every session of an emailed code last 30 days, and has no function of its own for one that begins in another way. This one,
 * added to the library so that it signs the cookie, does both: it makes a session or changes the one with `token`, and sets its cookie.
 */
const keeper = {
  id: 'keeper',
  endpoints: {
    keepSession: createAuthEndpoint({ method: 'POST', metadata: { $Infer: { body: {} as { remember: boolean; userId?: string; token?: string } } } }, async (c) => {
      const { remember, userId, token } = c.body, { internalAdapter, authCookies: { sessionToken }, secret } = c.context, { ms } = lasts(remember);
      const fields = { remember, expiresAt: new Date(Date.now() + ms), updatedAt: new Date() };
      const session = token ? await internalAdapter.updateSession(token, fields) : userId ? await internalAdapter.createSession(userId, false, fields, true) : null;
      if (!session) return { kept: false }; // ended in the meantime
      await c.setSignedCookie(sessionToken.name, session.token, secret, { ...sessionToken.attributes, maxAge: remember ? ms / 1000 : undefined });
      return { kept: true };
    }),
  },
};

/** `cookieDomain`: the domain whose hosts all get the session cookie. Without it, only the server's own host does. */
export function betterAuthOptions(db: Db, secret: string, origin: string, cookieDomain?: string) {
  if (!db.dialect) throw new Error('Sign-in needs a database opened by src/db/client.ts');
  return {
    secret,
    baseURL: origin,
    database: { dialect: db.dialect, type: 'postgres' as const, schemaName: 'auth' },
    telemetry: { enabled: false },
    logger: { disabled: true }, // it would log addresses; what goes wrong is thrown and logged by the server
    session: { expiresIn: (SESSION_DAYS * DAY) / 1000, additionalFields: { remember: { type: 'boolean' as const, required: true, defaultValue: true, input: false } } },
    verification: { storeIdentifier: 'hashed' as const },
    advanced: {
      cookiePrefix: 'capital',
      useSecureCookies: true, // browsers make an exception for http://localhost
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/', ...(cookieDomain ? { domain: cookieDomain } : {}) },
      database: { generateId: 'uuid' as const },
      ipAddress: { disableIpTracking: true },
    },
    plugins: [
      emailOTP({
        otpLength: 6, expiresIn: (CODE_MINUTES * MINUTE) / 1000, allowedAttempts: CODE_ATTEMPTS,
        // There are only a million codes, so a plain hash could be undone by trying them all.
        storeOTP: { hash: async (code) => keyed(secret, `code:${code}`) },
        sendVerificationOTP: async () => { throw new Error('Codes are sent by requestCode'); },
      }),
      bearer({ requireSignature: true }),
      keeper,
    ],
  };
}

export function emailSignIn(db: Db, o: { secret: string; origin: string; cookieDomain?: string; sendEmail: SendEmail | null; /** The addresses that may sign in, or null for all. */ invited?: ReadonlySet<string> | null }): EmailSignIn {
  const auth = betterAuth(betterAuthOptions(db, o.secret, o.origin, o.cookieDomain));
  const limit = limiter(db, o.secret), { invited = null, sendEmail } = o, may = (email: string): boolean => !invited || invited.has(email.toLowerCase());
  const admit = (email: string): void => { if (!may(email)) throw notInvited(); };
  const keep = async (body: { remember: boolean; userId?: string; token?: string }): Promise<Session | null> => {
    const { response, headers } = await auth.api.keepSession({ body, returnHeaders: true }), token = headers.get('set-auth-token');
    return response.kept && token ? { token: decodeURIComponent(token), cookies: headers.getSetCookie() } : null;
  };
  /** Only what says who is asking. The library needs no more, and stores what it sees of the rest. */
  const only = (request: Request): Headers => new Headers(['cookie', 'authorization'].flatMap((name) => { const v = request.headers.get(name); return v === null ? [] : [[name, v] as [string, string]]; }));
  const signOut = async (request: Request): Promise<string[]> => (await auth.api.signOut({ headers: only(request), returnHeaders: true })).headers.getSetCookie();

  /** Whether the code an address was sent last has had all its wrong tries. The library keeps their number behind the code, and the code until it runs out. */
  const spent = async (email: string, now: Date): Promise<boolean> => {
    const row = await (await auth.$context).internalAdapter.findVerificationValue(`sign-in-otp-${email}`);
    return !!row && row.expiresAt > now && Number(row.value.slice(row.value.lastIndexOf(':') + 1)) >= CODE_ATTEMPTS;
  };
  /** As if the code had never been asked for: it does not work, and does not count for its email address. For the network address it still counts. */
  const takeBack = async (email: string, code: string, now: Date): Promise<void> => {
    const row = await (await auth.$context).internalAdapter.findVerificationValue(`sign-in-otp-${email}`);
    // Another one may have been asked for in the meantime, and that one stays.
    if (row?.value.startsWith(`${keyed(o.secret, `code:${code}`)}:`)) await db.query('delete from auth."verification" where "id" = $1', [row.id]);
    for (const rule of ['emailHour', 'emailDay']) await uncountAttempt(db, keyed(o.secret, `${rule}:${email}`), now);
  };
  const usedUp = (): ApiError => new ApiError('code_used_up', 'This code has been tried too often. Ask for a new one');

  return {
    byEmail: sendEmail !== null, admit,
    requestCode: (email, address, now) => discreet(async () => {
      // The network address goes first, so that one caller cannot use up what many people may ask for.
      await limit('addressCodes', address, now);
      admit(email); // counted first, so that the list cannot be found out by asking for one address after the other
      if (!sendEmail) throw new Error('No codes are sent here');
      await limit('emailHour', email, now);
      await limit('emailDay', email, now);
      await sweepSignIn(db, now);
      const code = await auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } });
      const message = {
        to: email, subject: 'Your Operating Capital sign-in code',
        text: `Your code is ${code}\n\nIt works once, for ${CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email. Never give the code to anyone.`,
      };
      try { await discreet(() => sendEmail(message)); } catch (fault) {
        await takeBack(email, code, now);
        const e = new ApiError('internal', 'The email could not be sent. Try again in a moment');
        e.cause = fault;
        throw e;
      }
    }),
    verify: (email, code, remember, address, now) => discreet(async () => {
      await limit('addressTries', address, now);
      admit(email);
      if (await spent(email, now)) throw usedUp();
      try {
        const { response, headers } = await auth.api.signInEmailOTP({ body: { email, otp: code }, returnHeaders: true }), token = headers.get('set-auth-token');
        if (!token) throw new Error('no token');
        // Before the person hears of the session. Should it fail, signing in again makes up for it.
        await createAccount(db, response.user.id);
        if (remember) return { token: decodeURIComponent(token), cookies: headers.getSetCookie() };
        const short = await keep({ token: response.token, remember });
        if (!short) throw new Error('no session');
        return short;
      } catch (e) {
        // The last try says so. It tells only that a code was asked for, never whether the address has an account.
        if (isAPIError(e) && await spent(email, now)) throw usedUp();
        // One answer for all of these: which one it was is only of use to somebody who guesses.
        if (isAPIError(e) && ['INVALID_OTP', 'OTP_EXPIRED', 'TOO_MANY_ATTEMPTS'].includes(String(e.body?.code))) throw new ApiError('wrong_code', 'This code is wrong or no longer works. Try again, or ask for a new one');
        throw e;
      }
    }),
    open: (userId, remember) => discreet(async () => {
      if (invited) admit(await emailOf(db, userId) ?? '');
      const session = await keep({ userId, remember });
      if (!session) throw new Error('no session');
      return session;
    }),
    who: (request) => discreet(async () => {
      const headers = only(request);
      if (![...headers.keys()].length) return null;
      // The library would prolong every session to 30 days, so that is done here.
      const found = await auth.api.getSession({ headers, query: { disableRefresh: true } });
      if (!found || !may(found.user.email)) return null;
      const { session, user } = found, { ms, renewMs } = lasts(session.remember), due = +session.expiresAt - ms + renewMs <= Date.now();
      const renewed = due ? await keep({ token: session.token, remember: session.remember }) : undefined;
      return renewed === null ? null : { accountId: user.id, session: session.id, cookies: !renewed || headers.has('authorization') ? [] : renewed.cookies };
    }),
    signOut: (request) => discreet(() => signOut(request)),
    signOutEverywhere: (request) => discreet(async () => { await auth.api.revokeSessions({ headers: only(request) }); return signOut(request); }),
  };
}
