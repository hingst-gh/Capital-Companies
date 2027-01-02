/**
 * Every way of signing in but the emailed code (`client.ts` has that), and what the server tells about itself.
 *
 * The server has all of these routes (`src/server/http/app.ts`). Only `info` and `unlinkGoogle` are called before GET /info lists the method.
 * `remember` left out means true to the server, so it is always sent.
 *
 *   GET  /info                      { clock?, date?: { month, year }, baseRate?, companies?, signIn?: { methods: [...], remember? } }
 *   GET  /sign-in/google/start      ?remember=0|1, opened as a page; it comes back to the game as /?signin=ok, failed, mismatch or uninvited (`googleReturn`)
 *   DELETE /account/google          -> { google: false }
 *   POST /sign-in/passkey/start     {} -> the options of the browser call, bytes as base64url
 *   POST /sign-in/passkey/finish    { response, remember } -> { signedIn: true }
 *   POST /passkeys/register/start   {} -> the options of the browser call
 *   POST /passkeys/register/finish  { response } -> { id }; ten at most for one account
 *   GET  /passkeys                  { passkeys: [{ id, addedAt, usedAt }] }
 *   DELETE /passkeys/:id            -> { removed: true }
 */
import type { Client } from '../client.ts';
import { googleReturn, readInfo } from './rules.ts';
import type { SignInReturn } from '../types.ts';
import type { Info } from './rules.ts';

export interface Passkey { id: string; addedAt: string; usedAt: string | null }
export interface Auth {
  info(): Promise<Info>;
  googleAddress(remember: boolean): string;
  passkeySignIn(remember: boolean): Promise<void>;
  /** This and the rest are for the account that is signed in. */
  unlinkGoogle(): Promise<void>;
  addPasskey(): Promise<{ id: string }>;
  passkeys(): Promise<Passkey[]>;
  removePasskey(id: string): Promise<void>;
}

// --- bytes as text --------------------------------------------------------------------------
export function toBase64url(bytes: ArrayBuffer | Uint8Array): string {
  let s = '';
  for (const b of new Uint8Array(bytes)) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function fromBase64url(text: string): ArrayBuffer {
  const s = atob(text.replace(/-/g, '+').replace(/_/g, '/').replace(/=+$/, '')), out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out.buffer;
}

// --- the browser's own calls ----------------------------------------------------------------
/** Options as the server sends them: what the browser wants as bytes is text. */
type Sent = { challenge: string } & Record<string, any>;
const listed = (list: { id: string }[]) => list.map((c) => ({ ...c, id: fromBase64url(c.id) }));
export const toGetOptions = (o: Sent): PublicKeyCredentialRequestOptions =>
  ({ ...o, challenge: fromBase64url(o.challenge), ...(o.allowCredentials ? { allowCredentials: listed(o.allowCredentials) } : {}) }) as PublicKeyCredentialRequestOptions;
export const toCreateOptions = (o: Sent): PublicKeyCredentialCreationOptions =>
  ({ ...o, challenge: fromBase64url(o.challenge), user: { ...o.user, id: fromBase64url(o.user.id) }, ...(o.excludeCredentials ? { excludeCredentials: listed(o.excludeCredentials) } : {}) }) as unknown as PublicKeyCredentialCreationOptions;
/** What the browser gave, as it can be sent. */
function toSend(c: PublicKeyCredential, parts: Record<string, unknown>) {
  return { id: c.id, rawId: toBase64url(c.rawId), type: c.type, authenticatorAttachment: c.authenticatorAttachment, clientExtensionResults: c.getClientExtensionResults(), response: { clientDataJSON: toBase64url(c.response.clientDataJSON), ...parts } };
}
const given = (c: Credential | null): PublicKeyCredential => { if (!c) throw new DOMException('none given', 'NotAllowedError'); return c as PublicKeyCredential; };

/** Whether this browser knows fingerprint and face sign-in at all. */
export const supportsPasskeys = (): boolean => typeof window !== 'undefined' && !!window.PublicKeyCredential;
/** Whether this device can read a finger, a face or its PIN. */
export async function canAddPasskey(): Promise<boolean> {
  try { return supportsPasskeys() && (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()); } catch { return false; }
}

/** How signing in with Google went, if this page was opened by coming back from there. It tells once: the address bar then no longer has it. */
export function backFromGoogle(): SignInReturn | null {
  const r = googleReturn(location.href);
  if (r) history.replaceState(history.state, '', r.address);
  return r && r.came;
}

export function createAuth(client: Client, device: () => CredentialsContainer = () => navigator.credentials): Auth {
  return {
    info: async () => readInfo(await client.request('GET', '/info')),
    googleAddress: (remember) => client.address(`/sign-in/google/start?remember=${remember ? 1 : 0}`),
    async passkeySignIn(remember) {
      const c = given(await device().get({ publicKey: toGetOptions(await client.request<Sent>('POST', '/sign-in/passkey/start', {})) })), r = c.response as AuthenticatorAssertionResponse;
      const response = toSend(c, { authenticatorData: toBase64url(r.authenticatorData), signature: toBase64url(r.signature), ...(r.userHandle ? { userHandle: toBase64url(r.userHandle) } : {}) });
      await client.request('POST', '/sign-in/passkey/finish', { response, remember });
    },
    unlinkGoogle: async () => { await client.request('DELETE', '/account/google'); },
    async addPasskey() {
      const c = given(await device().create({ publicKey: toCreateOptions(await client.request<Sent>('POST', '/passkeys/register/start', {})) })), r = c.response as AuthenticatorAttestationResponse;
      return client.request<{ id: string }>('POST', '/passkeys/register/finish', { response: toSend(c, { attestationObject: toBase64url(r.attestationObject), transports: r.getTransports?.() ?? [] }) });
    },
    passkeys: async () => (await client.request<{ passkeys: Passkey[] }>('GET', '/passkeys')).passkeys,
    removePasskey: async (id) => { await client.request('DELETE', `/passkeys/${encodeURIComponent(id)}`); },
  };
}
