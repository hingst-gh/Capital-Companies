/** Who may sign in, when the owner has given a list (`ALLOWED_EMAILS`). Its addresses are never logged or quoted. */
import type { Env } from './env.ts';
import { ApiError } from './errors.ts';
import { normalEmail } from './signIn.ts';

/** Null without a list: then anybody may. Throws a sentence on a list that is not as it should be, as a slip must not let everybody in. */
export function invitedFrom(env: Env): ReadonlySet<string> | null {
  const { ALLOWED_EMAILS: text = '', LIMIT_SIGN_IN: limited } = env;
  if (!text) {
    if (limited === '1') throw new Error('LIMIT_SIGN_IN is 1, but ALLOWED_EMAILS is empty. Put the addresses that may sign in there.');
    return null;
  }
  const sent = text.split(/[,\n]/).map((s) => s.trim()).filter(Boolean);
  if (!sent.length) throw new Error('ALLOWED_EMAILS has no email address in it.');
  return new Set(sent.map((s, i) => { const email = normalEmail(s); if (!email) throw new Error(`ALLOWED_EMAILS takes email addresses with commas or line breaks between them. Entry ${i + 1} is not one.`); return email; }));
}
export const notInvited = (): ApiError => new ApiError('not_invited', 'This test is by invitation. Ask the owner to add your address');
