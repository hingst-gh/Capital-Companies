/**
 * Passkeys (WebAuthn): signing in with a fingerprint, a face or the device's PIN. The library SimpleWebAuthn checks what devices send; here are
 * the challenges, each good for one answer, and whose passkey is whose.
 */
import { randomBytes } from 'node:crypto';
import { generateAuthenticationOptions, generateRegistrationOptions, verifyAuthenticationResponse, verifyRegistrationResponse } from '@simplewebauthn/server';
import type { AuthenticationResponseJSON, PublicKeyCredentialCreationOptionsJSON, PublicKeyCredentialRequestOptionsJSON, RegistrationResponseJSON } from '@simplewebauthn/server';
import type { Db } from '../../db/client.ts';
import { addPasskey, passkeyByCredential, passkeysOf, removePasskey, usePasskey } from '../../db/passkeys.ts';
import { putPending, sweepSignIn, takePending } from '../../db/signIn.ts';
import { ApiError } from './errors.ts';
import { keyed } from './signIn.ts';

export interface PasskeyRow { id: string; addedAt: string; usedAt: string | null }
/** A challenge is bound to whoever asked for it: to `session`, the id of the session that adds a passkey, or to `ticket`, a secret in a cookie. */
export interface Passkeys {
  registerStart(who: { accountId: string; email: string; session: string }, now: Date): Promise<PublicKeyCredentialCreationOptionsJSON>;
  registerFinish(who: { accountId: string; session: string }, response: object, now: Date): Promise<{ id: string }>;
  signInStart(now: Date): Promise<{ options: PublicKeyCredentialRequestOptionsJSON; ticket: string }>;
  /** Gives the account whose passkey it was. */
  signInFinish(ticket: string | undefined, response: object, now: Date): Promise<string>;
  list(accountId: string): Promise<PasskeyRow[]>;
  remove(accountId: string, id: string): Promise<void>;
}

/** What the device shows beside the passkey. */
const RP_NAME = 'Operating Capital';
/** How long a person may take with the finger on the reader. */
export const PASSKEY_MINUTES = 5;
export const MAX_PASSKEYS = 10;
/** EdDSA, ES256 and RS256: between them every device has one. */
const ALGORITHMS = [-8, -7, -257];
const TIMEOUT = PASSKEY_MINUTES * 60_000;
/** The same for every reason, as the reason helps only somebody who tries. */
const refused = (): ApiError => new ApiError('passkey_refused', 'This fingerprint or face sign-in was not accepted. Try again, or use your email address');
const notAdded = (): ApiError => new ApiError('passkey_refused', 'Fingerprint or face sign-in could not be added. Try again');
/** The id a passkey holds for its account: the account's own, as bytes. */
const handleOf = (accountId: string): Buffer => Buffer.from(accountId.replace(/-/g, ''), 'hex');

/** Passkeys belong to a name, not to a number. */
export const takesPasskeys = (origin: string): boolean => !/^(\[.*\]|[\d.]+)$/.test(new URL(origin).hostname);

/** `origin` is where the pages are, `rpId` the domain the passkeys belong to: its host, or one above it. */
export function passkeys(db: Db, { secret, origin, rpId }: { secret: string; origin: string; rpId: string }): Passkeys {
  const expect = { expectedOrigin: origin, expectedRPID: rpId, requireUserVerification: true };
  const registering = (session: string): string => keyed(secret, `register:${session}`), signingIn = (ticket: string): string => keyed(secret, `passkey:${ticket}`);
  const keep = async (key: string, challenge: string, now: Date): Promise<void> => { await sweepSignIn(db, now); await putPending(db, key, { challenge }, new Date(+now + TIMEOUT)); };
  const challengeOf = async (key: string, now: Date): Promise<string | undefined> => (await takePending<{ challenge: string }>(db, key, now))?.challenge;

  return {
    async registerStart({ accountId, email, session }, now) {
      const had = await passkeysOf(db, accountId);
      if (had.length >= MAX_PASSKEYS) throw new ApiError('too_many_passkeys', `You have fingerprint or face sign-in on ${MAX_PASSKEYS} devices, the most there can be. Remove one first`);
      const options = await generateRegistrationOptions({
        rpName: RP_NAME, rpID: rpId, userName: email, userDisplayName: email, userID: new Uint8Array(handleOf(accountId)), timeout: TIMEOUT, attestationType: 'none', supportedAlgorithmIDs: ALGORITHMS,
        authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, excludeCredentials: had.map((k) => ({ id: k.credentialId, transports: k.transports })),
      });
      await keep(registering(session), options.challenge, now);
      return options;
    },
    async registerFinish({ accountId, session }, response, now) {
      const expectedChallenge = await challengeOf(registering(session), now);
      if (!expectedChallenge) throw notAdded();
      // The library throws on everything that is not as it should be, and reads nothing but what it is given.
      const r = await verifyRegistrationResponse({ ...expect, expectedChallenge, response: response as RegistrationResponseJSON, supportedAlgorithmIDs: ALGORITHMS }).catch(() => null);
      if (!r?.verified) throw notAdded();
      const { credential } = r.registrationInfo, said: unknown = credential.transports;
      const transports = Array.isArray(said) ? said.filter((t): t is string => typeof t === 'string' && /^[a-z-]{1,20}$/.test(t)).slice(0, 8) : [];
      const id = await addPasskey(db, { userId: accountId, credentialId: credential.id, publicKey: Buffer.from(credential.publicKey).toString('base64url'), counter: credential.counter, transports }, now);
      if (!id) throw notAdded();
      return { id };
    },
    async signInStart(now) {
      // No passkeys are named: the device offers what it has for this site. So the answer tells nothing about who has an account.
      const ticket = randomBytes(32).toString('base64url'), options = await generateAuthenticationOptions({ rpID: rpId, timeout: TIMEOUT, userVerification: 'required' });
      await keep(signingIn(ticket), options.challenge, now);
      return { options, ticket };
    },
    async signInFinish(ticket, sent, now) {
      const response = sent as AuthenticationResponseJSON, expectedChallenge = ticket ? await challengeOf(signingIn(ticket), now) : undefined;
      if (!expectedChallenge || typeof response.id !== 'string') throw refused();
      const mine = await passkeyByCredential(db, response.id), handle: unknown = response.response?.userHandle;
      if (!mine || typeof handle !== 'string' || !Buffer.from(handle, 'base64url').equals(handleOf(mine.userId))) throw refused();
      const r = await verifyAuthenticationResponse({
        ...expect, expectedChallenge, response, credential: { id: mine.credentialId, publicKey: new Uint8Array(Buffer.from(mine.publicKey, 'base64url')), counter: mine.counter },
      }).catch(() => null);
      if (!r?.verified || !(await usePasskey(db, mine.id, mine.counter, r.authenticationInfo.newCounter, now))) throw refused();
      return mine.userId;
    },
    list: async (accountId) => (await passkeysOf(db, accountId)).map((k) => ({ id: k.id, addedAt: k.addedAt.toISOString(), usedAt: k.usedAt?.toISOString() ?? null })),
    async remove(accountId, id) {
      if (!(await removePasskey(db, accountId, id))) throw new ApiError('not_found', 'You have no such device');
    },
  };
}
