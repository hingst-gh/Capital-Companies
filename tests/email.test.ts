/** Sending emails through a provider, with a stand-in for the network. Nothing here asks the real service. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { signInFrom } from '../src/server/http/auth.ts';
import { emailFrom, htmlOf, resendSender } from '../src/server/http/email.ts';

const KEY = 're_dummy_only_for_tests', FROM = 'Game <game@example.com>', TO = 'ann@example.com', CODE = '123456';
const EMAIL = { to: TO, subject: 'Your code', text: `Your code is ${CODE}\n\nIt works once.` };
const PROD = { NODE_ENV: 'production', EMAIL_API_KEY: KEY, EMAIL_FROM: FROM };

type Call = { url: string; init: RequestInit; headers: Headers };
/** Answers in turn with what is given: a status, a whole answer or an error. */
function network(...answers: (number | Response | Error)[]) {
  const calls: Call[] = [];
  const ask = (async (url: string, init: RequestInit) => {
    calls.push({ url, init, headers: new Headers(init.headers) });
    const a = answers[calls.length - 1];
    if (a === undefined) throw new Error('asked too often');
    if (a instanceof Error) throw a;
    return typeof a === 'number' ? Response.json(a < 300 ? { id: 'x' } : { statusCode: a, name: 'some_error', message: `${KEY} ${TO} ${CODE}` }, { status: a }) : a;
  }) as typeof fetch;
  return { ask, calls };
}
/** What sending throws. It never tells the key, the code or the address. */
async function fault(sending: Promise<void>): Promise<string> {
  const e = await sending.then(() => { throw new Error('it was sent'); }, (x: unknown) => x as Error);
  const all = `${e.stack} ${JSON.stringify(e)} ${String(e.cause)}`;
  for (const secret of [KEY, CODE, TO]) expect(all).not.toContain(secret);
  return e.message;
}
afterEach(() => { vi.restoreAllMocks(); });

describe('sending through Resend', () => {
  it('makes one request with everything in it, and logs nothing', async () => {
    const logs = (['log', 'info', 'warn', 'error'] as const).map((m) => vi.spyOn(console, m).mockImplementation(() => {})), { ask, calls } = network(200);
    await emailFrom(PROD, ask)(EMAIL);
    expect(calls).toHaveLength(1);
    const [{ url, init, headers }] = calls;
    expect([url, init.method]).toEqual(['https://api.resend.com/emails', 'POST']);
    expect(Object.fromEntries(headers)).toEqual({ authorization: `Bearer ${KEY}`, 'content-type': 'application/json', 'user-agent': expect.stringMatching(/./), 'idempotency-key': expect.stringMatching(/^[0-9a-f-]{36}$/) });
    expect(JSON.parse(String(init.body))).toEqual({ from: FROM, to: [TO], subject: EMAIL.subject, text: EMAIL.text, html: expect.stringContaining(`<p>Your code is ${CODE}</p><p>It works once.</p>`) });
    for (const l of logs) expect(l).not.toHaveBeenCalled();
  });
  it('gives each email a key of its own', async () => {
    const { ask, calls } = network(200, 200), send = emailFrom(PROD, ask);
    await send(EMAIL);
    await send(EMAIL);
    expect(calls[0].headers.get('idempotency-key')).not.toBe(calls[1].headers.get('idempotency-key'));
  });
  it('does not try again when it is refused', async () => {
    for (const status of [400, 401, 403, 409, 422, 429]) {
      const { ask, calls } = network(status, 200);
      expect(await fault(emailFrom(PROD, ask)(EMAIL))).toBe(`The email was not sent: Resend answered ${status} (some_error)`);
      expect(calls).toHaveLength(1);
    }
  });
  it('says no more than the status when the answer is not as expected', async () => {
    for (const body of ['<html>', 'null', JSON.stringify({ name: `${KEY} ${TO}` })]) expect(await fault(emailFrom(PROD, network(new Response(body, { status: 403 })).ask)(EMAIL))).toBe('The email was not sent: Resend answered 403');
  });
  it('tries once more after a 5xx or a fault of the network, as the same email', async () => {
    for (const first of [503, new TypeError('fetch failed')]) {
      const { ask, calls } = network(first, 200);
      await emailFrom(PROD, ask)(EMAIL);
      expect(calls).toHaveLength(2);
      expect(calls[1].headers.get('idempotency-key')).toBe(calls[0].headers.get('idempotency-key'));
      expect(calls[1].init.body).toBe(calls[0].init.body);
    }
  });
  it('gives up after the second try', async () => {
    const down = network(500, 502, 200);
    expect(await fault(emailFrom(PROD, down.ask)(EMAIL))).toContain('answered 502');
    expect(down.calls).toHaveLength(2);
    const lost = new TypeError(`fetch failed for ${KEY} ${TO} ${CODE}`, { cause: { code: 'ECONNREFUSED' } }), gone = network(lost, lost, 200);
    expect(await fault(emailFrom(PROD, gone.ask)(EMAIL))).toBe('The email was not sent: Resend cannot be reached (ECONNREFUSED)');
    expect(gone.calls).toHaveLength(2);
  });
  it('gives up when no answer comes in time, without another try', async () => {
    let asked = 0;
    const never = ((_: string, { signal }: RequestInit) => { asked++; return new Promise((_, no) => { signal!.addEventListener('abort', () => no(signal!.reason)); }); }) as unknown as typeof fetch;
    expect(await fault(resendSender({ apiKey: KEY, from: FROM }, never, 20)(EMAIL))).toBe('The email was not sent: Resend did not answer within 0.02 seconds');
    expect(asked).toBe(1);
  });
  it('waits ten seconds in all, less than the page does', async () => {
    const timeout = vi.spyOn(AbortSignal, 'timeout');
    await emailFrom(PROD, network(503, 200).ask)(EMAIL);
    expect(timeout.mock.calls).toEqual([[10_000]]);
  });
  it('shows text as text in the web version', () => {
    expect(htmlOf('<b> & "c"\nd')).toContain('<p>&lt;b&gt; &amp; &quot;c&quot;<br>d</p>');
  });
});

describe('the settings in production', () => {
  const why = (more: Record<string, string | undefined>): string => {
    try { emailFrom({ ...PROD, ...more }, network().ask); } catch (e) { expect(String((e as Error).stack)).not.toContain(KEY); return (e as Error).message; }
    return 'starts';
  };
  it('are enough with a key and an address, and Resend can be named', () => {
    for (const more of [{}, { EMAIL_PROVIDER: '' }, { EMAIL_PROVIDER: 'resend' }, { EMAIL_PROVIDER: ' Resend ' }, { EMAIL_FROM: 'game@mail.example.com' }, { EMAIL_API_KEY: `${KEY}\n` }]) expect(why(more)).toBe('starts');
  });
  it('do not let the server start when one is missing or a provider is unknown', () => {
    expect(why({ EMAIL_API_KEY: '' })).toMatch(/set EMAIL_API_KEY/);
    expect(why({ EMAIL_FROM: ' ' })).toMatch(/set EMAIL_FROM/);
    for (const name of ['pigeon', 'constructor', KEY]) expect(why({ EMAIL_PROVIDER: name })).toMatch(/EMAIL_PROVIDER names no .*: resend\.$/);
    expect(why({ EMAIL_API_KEY: `${KEY}\n${KEY}` })).toMatch(/EMAIL_API_KEY has characters/);
    const signIn = { ...PROD, AUTH_SECRET: 'only-for-tests-0123456789-abcdefghijk', ALLOWED_ORIGIN: 'https://play.example.com' };
    expect(() => signInFrom({ ...signIn, EMAIL_PROVIDER: 'pigeon' })).toThrow(/EMAIL_PROVIDER/);
    expect(signInFrom(signIn).development).toBe(false);
  });
  it('take only an email address to send from', () => {
    for (const from of ['game', 'game@', '@example.com', 'game@localhost', '<sender>@<sending domain>', 'Game game@example.com', 'Game <game>', 'a@example.com, b@example.com', 'Game\nBcc: x <game@example.com>', 'Game <game@example.com> x']) expect(why({ EMAIL_FROM: from }), from).toMatch(/EMAIL_FROM has to be an email address/);
  });
  it('are not used in development, which writes emails to the log', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => {}), { ask, calls } = network();
    await emailFrom({ EMAIL_PROVIDER: 'pigeon', EMAIL_API_KEY: KEY, EMAIL_FROM: FROM }, ask)(EMAIL);
    expect(calls).toEqual([]);
    expect(log.mock.calls.join()).toContain(CODE);
    expect(log.mock.calls.join()).not.toContain(TO);
  });
});
