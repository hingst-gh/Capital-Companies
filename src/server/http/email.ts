/** Sending email. Everything that sends one is given a `SendEmail`, so changing the provider changes this file only. */
import { randomUUID } from 'node:crypto';
import { isProduction } from './env.ts';
import type { Env } from './env.ts';
import { normalEmail } from './signIn.ts';

export interface Email { to: string; subject: string; text: string }
/** Resolves once the email is on its way, and throws when it could not be sent. */
export type SendEmail = (email: Email) => Promise<void>;

/** Enough of an address to tell one from another in a log. */
export const maskEmail = (email: string): string => email.replace(/^(.).*@/, '$1…@');

/** For development: writes the email to the log instead of sending it. */
export const logEmail = (log: (line: string) => void = console.log): SendEmail => async ({ to, subject, text }) => { log(`Email to ${maskEmail(to)}, not sent: ${subject}\n${text}`); };

/** What every provider needs: the key it gave us, and the address emails come from, as `game@example.com` or `Name <game@example.com>`. */
export interface SenderSettings { apiKey: string; from: string }
/** One provider: makes a way of sending from its settings. `ask` stands in for the network in tests. */
export type EmailSender = (settings: SenderSettings, ask?: typeof fetch, timeoutMs?: number) => SendEmail;

/** For both tries together. The game's page gives up after 15 seconds, and should hear before that what happened. */
const TIMEOUT_MS = 10_000, TRIES = 2;
const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
/** The text as a plain web page, a paragraph for each block of it. */
export const htmlOf = (text: string): string =>
  `<!DOCTYPE html><html><body style="font-family:sans-serif;font-size:16px;line-height:1.5">${text.split(/\n{2,}/).map((p) => `<p>${escaped(p).replace(/\n/g, '<br>')}</p>`).join('')}</body></html>`;

/** The short name of a fault, if it is one. Never its message: that can quote the key, the address or the code. */
const nameOf = (name: unknown, like: RegExp): string => (typeof name === 'string' && like.test(name) ? ` (${name})` : '');

/**
 * Resend, https://resend.com/docs/api-reference/emails/send-email. Tries once more after a fault of the network or of Resend (5xx), under the same
 * `Idempotency-Key`, by which Resend sends one email at most. It refuses requests without a `User-Agent`.
 */
export const resendSender: EmailSender = ({ apiKey, from }, ask = (...a) => fetch(...a), timeoutMs = TIMEOUT_MS) => async ({ to, subject, text }) => {
  const signal = AbortSignal.timeout(timeoutMs), init: RequestInit = {
    method: 'POST', redirect: 'error', signal, body: JSON.stringify({ from, to: [to], subject, text, html: htmlOf(text) }),
    headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json', 'user-agent': 'operating-capital-server', 'idempotency-key': randomUUID() },
  };
  let fault = '';
  for (let i = 0; i < TRIES && !signal.aborted; i++) {
    let r: Response;
    try { r = await ask('https://api.resend.com/emails', init); } catch (e) {
      fault = signal.aborted ? `Resend did not answer within ${timeoutMs / 1000} seconds` : `Resend cannot be reached${nameOf((e as { cause?: { code?: unknown } } | null)?.cause?.code, /^[A-Z_]{1,40}$/)}`;
      continue;
    }
    if (r.ok) { await r.body?.cancel().catch(() => {}); return; }
    const said = (await r.json().catch(() => null)) as { name?: unknown } | null;
    fault = `Resend answered ${r.status}${nameOf(said?.name, /^[a-z_]{1,40}$/)}`;
    if (r.status < 500) break;
  }
  throw new Error(`The email was not sent: ${fault}`);
};

/** The providers `EMAIL_PROVIDER` can name. To add one, write its `EmailSender` above and name it here. */
const PROVIDERS = new Map<string, EmailSender>([['resend', resendSender]]);
const DEFAULT_PROVIDER = 'resend';

/** The way of sending that the environment asks for. Throws when there is none. What is wrong with a setting is said without quoting it. */
export function emailFrom(env: Env, ask?: typeof fetch): SendEmail {
  if (!isProduction(env)) return logEmail();
  const [provider, apiKey, from] = ['EMAIL_PROVIDER', 'EMAIL_API_KEY', 'EMAIL_FROM'].map((name) => env[name]?.trim() ?? '');
  const sender = PROVIDERS.get(provider.toLowerCase() || DEFAULT_PROVIDER);
  if (!sender) throw new Error(`Emails cannot be sent: EMAIL_PROVIDER names no email provider built in here. It can be: ${[...PROVIDERS.keys()].join(', ')}.`);
  for (const [name, value] of [['EMAIL_API_KEY', apiKey], ['EMAIL_FROM', from]]) if (!value) throw new Error(`Emails cannot be sent: set ${name}.`);
  // Anything else cannot go in a header, and `fetch` would quote it in its complaint.
  if (!/^[\x21-\x7e]+$/.test(apiKey)) throw new Error('Emails cannot be sent: EMAIL_API_KEY has characters that no key has, such as a space or a line break.');
  const named = /^[^<>"(),:;@\\\p{Cc}]*<([^<>]+)>$/u.exec(from);
  if (!normalEmail(named ? named[1] : from)) throw new Error('Emails cannot be sent: EMAIL_FROM has to be an email address, such as game@example.com or Game <game@example.com>.');
  return sender({ apiKey, from }, ask);
}
