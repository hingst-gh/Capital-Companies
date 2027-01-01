/** The passkeys people sign in with. */
import type { Queryable } from './client.ts';

export interface StoredPasskey { id: string; userId: string; credentialId: string; publicKey: string; counter: number; transports: string[] }

export const passkeysOf = (q: Queryable, userId: string): Promise<{ id: string; credentialId: string; transports: string[]; addedAt: Date; usedAt: Date | null }[]> => q.query(
  'select id, credential_id as "credentialId", transports, added_at as "addedAt", used_at as "usedAt" from auth.passkeys where user_id = $1 order by added_at, id', [userId]);
export async function passkeyByCredential(q: Queryable, credentialId: string): Promise<StoredPasskey | undefined> {
  return (await q.query<StoredPasskey>(
    'select id, user_id as "userId", credential_id as "credentialId", public_key as "publicKey", counter::float8 as counter, transports from auth.passkeys where credential_id = $1', [credentialId]))[0];
}
/** Gives its id, or undefined when the credential is registered already. */
export async function addPasskey(q: Queryable, k: Omit<StoredPasskey, 'id'>, now: Date): Promise<string | undefined> {
  return (await q.query<{ id: string }>(
    `insert into auth.passkeys (user_id, credential_id, public_key, counter, transports, added_at) values ($1, $2, $3, $4, $5, $6)
     on conflict (credential_id) do nothing returning id`, [k.userId, k.credentialId, k.publicKey, k.counter, k.transports, now]))[0]?.id;
}
/** Writes down a use. False when the passkey is gone or was used in the meantime, so that of two answers with one count only one counts. */
export async function usePasskey(q: Queryable, id: string, from: number, to: number, now: Date): Promise<boolean> {
  return (await q.query('update auth.passkeys set counter = $3, used_at = $4 where id = $1 and counter = $2 returning id', [id, from, to, now])).length > 0;
}
/** False when that person has no such passkey. */
export async function removePasskey(q: Queryable, userId: string, id: string): Promise<boolean> {
  return (await q.query('delete from auth.passkeys where id = $1 and user_id = $2 returning id', [id, userId])).length > 0;
}
