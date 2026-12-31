/** Sending email. Everything that sends one is given a `SendEmail`, so choosing a provider changes this file only. */
import { isProduction } from './env.ts';
import type { Env } from './env.ts';

export interface Email { to: string; subject: string; text: string }
/** Resolves once the email is on its way, and throws when it could not be sent. */
export type SendEmail = (email: Email) => Promise<void>;

/** Enough of an address to tell one from another in a log. */
export const maskEmail = (email: string): string => email.replace(/^(.).*@/, '$1…@');

/** For development: writes the email to the log instead of sending it. */
export const logEmail = (log: (line: string) => void = console.log): SendEmail => async ({ to, subject, text }) => { log(`Email to ${maskEmail(to)}, not sent: ${subject}\n${text}`); };

/** The way of sending that the environment asks for. Throws when there is none. */
export function emailFrom(env: Env): SendEmail {
  if (!isProduction(env)) return logEmail();
  for (const name of ['EMAIL_API_KEY', 'EMAIL_FROM']) if (!env[name]) throw new Error(`Emails cannot be sent: set ${name}.`);
  // STUB. No provider has been chosen. Once one is, return a function here that posts to it with `fetch`, and throws on any answer but success.
  // Until then the server does not start in production, rather than let people wait for codes that never come.
  throw new Error('Emails cannot be sent: no email provider is built in yet. See src/server/http/email.ts.');
}
