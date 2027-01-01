/**
 * Sign-in by a code sent to one's email address. The library Better Auth makes and checks the codes and sessions, in the schema `auth`.
 * Its own HTTP routes are not opened: only the few functions called here can be reached from outside.
 */
import { createHmac } from 'node:crypto';
import { betterAuth } from 'better-auth';
import { isAPIError } from 'better-auth/api';
import { bearer, emailOTP } from 'better-auth/plugins';
import { createAccount } from '../../db/accounts.ts';
import type { Db } from '../../db/client.ts';
import { countAttempt, sweepSignIn } from '../../db/signIn.ts';
import type { SendEmail } from './email.ts';
import { ApiError } from './errors.ts';

const MINUTE = 60_000, HOUR = 60 * MINUTE, DAY = 24 * HOUR;
export const CODE_MINUTES = 10;
/** Wrong guesses before a code is worth nothing. */
export const CODE_ATTEMPTS = 5;
/** A session ends when it has not been used for this long. */
export const SESSION_DAYS = 30;
/** How often: [times, in how long]. With 10 codes a day and 5 guesses each, guessing one's way into an account takes decades on average. */
export const SIGN_IN_LIMITS = {
  /** Codes to one email address, whoever asks. */
  emailHour: [5, HOUR], emailDay: [10, DAY],
  /** Codes asked for, and codes tried, from one network address. */
  addressCodes: [20, HOUR], addressTries: [30, 10 * MINUTE],
} as const satisfies Record<string, readonly [number, number]>;

export interface Session { /** For a program that keeps no cookies: sent as `Authorization: Bearer`. */ token: string; /** The `Set-Cookie` lines for a browser. */ cookies: string[] }
export interface SignIn {
  /** Sends a code. What happens is the same whether or not the address has an account. */
  requestCode(email: string, address: string, now: Date): Promise<void>;
  /** Turns a code into a session. The first time, it makes the account too. */
  verify(email: string, code: string, address: string, now: Date): Promise<Session>;
  /** Who a request is from, by its cookie or token, and the renewed cookie if it is time for one. */
  who(request: Request): Promise<{ accountId: string; cookies: string[] } | null>;
  /** Both end sessions and give the `Set-Cookie` lines that remove the cookie. */
  signOut(request: Request): Promise<string[]>;
  signOutEverywhere(request: Request): Promise<string[]>;
}

/** An address as it is stored, or null when it cannot be one. */
export function normalEmail(sent: string): string | null {
  const email = sent.trim().toLowerCase();
  return email.length <= 254 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$/.test(email) ? email : null;
}
/** The faults of databases and email providers can quote what they were given, and faults are logged. */
const discreet = async <T>(work: () => Promise<T>): Promise<T> => {
  try { return await work(); } catch (e) {
    if (e instanceof ApiError || isAPIError(e)) throw e;
    throw new Error(`Sign-in failed: ${(e instanceof Error ? e.message : String(e)).replace(/[^\s"'(),:;<=>]+@[^\s"'(),:;<=>]+/g, '[email address]')}`);
  }
};

export function betterAuthOptions(db: Db, secret: string, origin: string) {
  if (!db.dialect) throw new Error('Sign-in needs a database opened by src/db/client.ts');
  return {
    secret,
    baseURL: origin,
    database: { dialect: db.dialect, type: 'postgres' as const, schemaName: 'auth' },
    telemetry: { enabled: false },
    logger: { disabled: true }, // it would log addresses; what goes wrong is thrown and logged by the server
    session: { expiresIn: (SESSION_DAYS * DAY) / 1000, updateAge: DAY / 1000 },
    verification: { storeIdentifier: 'hashed' as const },
    advanced: {
      cookiePrefix: 'capital',
      useSecureCookies: true, // browsers make an exception for http://localhost
      defaultCookieAttributes: { httpOnly: true, secure: true, sameSite: 'lax' as const, path: '/' },
      database: { generateId: 'uuid' as const },
      ipAddress: { disableIpTracking: true },
    },
    plugins: [
      emailOTP({
        otpLength: 6, expiresIn: (CODE_MINUTES * MINUTE) / 1000, allowedAttempts: CODE_ATTEMPTS,
        // There are only a million codes, so a plain hash could be undone by trying them all.
        storeOTP: { hash: async (code) => createHmac('sha256', secret).update(`code:${code}`).digest('base64url') },
        sendVerificationOTP: async () => { throw new Error('Codes are sent by requestCode'); },
      }),
      bearer({ requireSignature: true }),
    ],
  };
}

export function emailSignIn(db: Db, o: { secret: string; origin: string; sendEmail: SendEmail }): SignIn {
  const auth = betterAuth(betterAuthOptions(db, o.secret, o.origin));
  const limit = async (rule: keyof typeof SIGN_IN_LIMITS, who: string, now: Date): Promise<void> => {
    const [max, windowMs] = SIGN_IN_LIMITS[rule], key = createHmac('sha256', o.secret).update(`${rule}:${who}`).digest('base64url'), seconds = await countAttempt(db, key, max, windowMs, now);
    if (seconds) throw new ApiError('too_many_requests', 'Too many tries. Wait before you try again', { retryAfter: seconds });
  };
  /** Only what says who is asking. The library needs no more, and stores what it sees of the rest. */
  const only = (request: Request): Headers => new Headers(['cookie', 'authorization'].flatMap((name) => { const v = request.headers.get(name); return v === null ? [] : [[name, v] as [string, string]]; }));
  const signOut = async (request: Request): Promise<string[]> => (await auth.api.signOut({ headers: only(request), returnHeaders: true })).headers.getSetCookie();

  /** Whether the code an address was sent last has had all its wrong tries. The library keeps their number behind the code, and the code until it runs out. */
  const spent = async (email: string, now: Date): Promise<boolean> => {
    const row = await (await auth.$context).internalAdapter.findVerificationValue(`sign-in-otp-${email}`);
    return !!row && row.expiresAt > now && Number(row.value.slice(row.value.lastIndexOf(':') + 1)) >= CODE_ATTEMPTS;
  };
  const usedUp = (): ApiError => new ApiError('code_used_up', 'This code has been tried too often. Ask for a new one');

  return {
    requestCode: (email, address, now) => discreet(async () => {
      // The network address goes first, so that one caller cannot use up what many people may ask for.
      await limit('addressCodes', address, now);
      await limit('emailHour', email, now);
      await limit('emailDay', email, now);
      await sweepSignIn(db, now);
      const code = await auth.api.createVerificationOTP({ body: { email, type: 'sign-in' } });
      await o.sendEmail({
        to: email, subject: 'Your Operating Capital sign-in code',
        text: `Your code is ${code}\n\nIt works once, for ${CODE_MINUTES} minutes. If you did not ask for it, you can ignore this email. Never give the code to anyone.`,
      });
    }),
    verify: (email, code, address, now) => discreet(async () => {
      await limit('addressTries', address, now);
      if (await spent(email, now)) throw usedUp();
      try {
        const { response, headers } = await auth.api.signInEmailOTP({ body: { email, otp: code }, returnHeaders: true }), token = headers.get('set-auth-token');
        if (!token) throw new Error('no token');
        // Before the person hears of the session. Should it fail, signing in again makes up for it.
        await createAccount(db, response.user.id);
        return { token: decodeURIComponent(token), cookies: headers.getSetCookie() };
      } catch (e) {
        // The last try says so. It tells only that a code was asked for, never whether the address has an account.
        if (isAPIError(e) && await spent(email, now)) throw usedUp();
        // One answer for all of these: which one it was is only of use to somebody who guesses.
        if (isAPIError(e) && ['INVALID_OTP', 'OTP_EXPIRED', 'TOO_MANY_ATTEMPTS'].includes(String(e.body?.code))) throw new ApiError('wrong_code', 'This code is wrong or no longer works. Try again, or ask for a new one');
        throw e;
      }
    }),
    who: (request) => discreet(async () => {
      const headers = only(request);
      if (![...headers.keys()].length) return null;
      const { response, headers: answer } = await auth.api.getSession({ headers, returnHeaders: true });
      return response && { accountId: response.user.id, cookies: headers.has('authorization') ? [] : answer.getSetCookie() };
    }),
    signOut: (request) => discreet(() => signOut(request)),
    signOutEverywhere: (request) => discreet(async () => { await auth.api.revokeSessions({ headers: only(request) }); return signOut(request); }),
  };
}
