/** The landing page and the sign-in pages, without a browser: what shows when, what they say, and what is sent. */
import { describe, expect, it } from 'vitest';
import { createClient, LiveError } from '../src/live/client.ts';
import { createAuth, fromBase64url, toBase64url, toCreateOptions, toGetOptions } from '../src/live/door/auth.ts';
import { codeLeft, dayText, GOOGLE_FAILED, googleReturn, googleRow, keyNote, newCodeWait, readInfo, sayAdd, sayDoor, sayWhy, stayNote, waysIn, weekGone, worldCells, wrongCode } from '../src/live/door/rules.ts';
import type { Clock } from '../src/live/types.ts';

const T = Date.parse('2030-01-01T06:00:00Z'), at = (ms: number): string => new Date(T + ms).toISOString(), M = 60_000, H = 60 * M;
const clock = (o: Partial<Clock> = {}): Clock => ({ week: 105, status: 'open', ordersCloseAt: at(-30_000), resolvesAt: at(0), serverTime: at(-H), ...o });

describe('what the server says about itself', () => {
  it('is taken only where it is whole, and never made up', () => {
    for (const raw of [null, undefined, 'no', [], {}, { signIn: 4, date: 'Mar', baseRate: '4%', companies: -1, clock: {} }, { date: { month: 13, year: 1 }, companies: 1.5 }]) {
      expect(readInfo(raw), JSON.stringify(raw)).toEqual({ clock: null, date: null, baseRate: null, companies: null, methods: null, remember: false, freezeAfterDays: null });
    }
    const c = clock();
    expect(readInfo({ clock: c, date: { month: 3, year: 3, week: 1 }, baseRate: 0.0425, companies: 41, signIn: { methods: ['email', 'passkey', 'telepathy', 3], remember: true }, freezeAfterDays: 10 }))
      .toEqual({ clock: c, date: { month: 3, year: 3 }, baseRate: 0.0425, companies: 41, methods: ['email', 'passkey'], remember: true, freezeAfterDays: 10 });
    for (const freezeAfterDays of ['10', 0, -1, 2.5, NaN]) expect(readInfo({ freezeAfterDays }).freezeAfterDays).toBeNull();
    expect(readInfo({ signIn: { methods: [], remember: 1 } })).toMatchObject({ methods: [], remember: false });
  });
});

describe('the ways in', () => {
  const able = { supported: true, registered: true }, info = (...methods: string[]) => readInfo({ signIn: { methods } });
  it('shows the fingerprint only where it can work', () => {
    expect(waysIn(info('email', 'google', 'passkey'), null, able, false)).toEqual({ passkey: true, google: true, email: true, dev: false });
    expect(waysIn(info('email', 'passkey'), null, { ...able, registered: false }, false)?.passkey).toBe(false);
    expect(waysIn(info('email', 'passkey'), null, { ...able, supported: false }, false)?.passkey).toBe(false);
    expect(waysIn(info('email'), null, able, false)).toEqual({ passkey: false, google: false, email: true, dev: false });
  });
  it('without a list, offers email only, if the server has it', () => {
    expect(waysIn(readInfo(null), true, able, false)).toEqual({ passkey: false, google: false, email: true, dev: false });
    expect(waysIn(readInfo(null), false, able, false)).toEqual({ passkey: false, google: false, email: false, dev: true });
    expect(waysIn(readInfo(null), true, able, true)).toMatchObject({ email: true, dev: true });
    expect(waysIn(readInfo(null), null, able, false)).toBeNull(); // not known yet
  });
  it('the list wins over what was found out by asking', () => {
    expect(waysIn(info('google'), true, able, false)).toEqual({ passkey: false, google: true, email: false, dev: false });
    expect(waysIn(info(), null, able, false)).toMatchObject({ email: false, dev: true });
  });
});

describe('the world now', () => {
  const none = readInfo(null);
  it('reads the clock between the cutoff and the resolving too', () => {
    const closed = clock({ status: 'closed', ordersCloseAt: null });
    expect(readInfo({ clock: closed }).clock).toEqual(closed);
  });
  it('shows a cell only for a figure it was given', () => {
    expect(worldCells(none, null, T)).toEqual([]);
    expect(worldCells(none, clock(), T - 2 * H - 14 * M).map((c) => [c.label, c.value, c.sub])).toEqual([['Week', '105', 'since the start'], ['Resolves', '2 h 14 m', 'every 6 h']]);
    const all = readInfo({ date: { month: 3, year: 3 }, baseRate: 0.0425, companies: 41 });
    expect(worldCells(all, clock(), T - 2 * H - 14 * M).map((c) => [c.label, c.value, c.sub])).toEqual([['Date', 'Mar Y3', 'week 105'], ['Resolves', '2 h 14 m', 'every 6 h'], ['Base rate', '4.25%', 'a year'], ['Companies', '41', 'one world']]);
    expect(worldCells(all, null, T).map((c) => [c.label, c.sub])).toEqual([['Date', undefined], ['Base rate', 'a year'], ['Companies', 'one world']]);
  });
  it('measures the week', () => {
    expect(weekGone(clock(), T - 2 * H - 14 * M)).toEqual({ text: "3 h 46 m of this week's 6 h gone", share: 226 / 360 });
    expect(weekGone(clock(), T - 10 * M)).toMatchObject({ text: "5 h 50 m of this week's 6 h gone" });
    expect(weekGone(clock(), T - 6 * H)).toMatchObject({ text: "0 m of this week's 6 h gone", share: 0 });
    expect(weekGone(clock(), T)).toEqual({ text: 'resolving the week', share: 1 });
    expect(weekGone(clock({ status: 'held', ordersCloseAt: null, resolvesAt: null }), T)).toEqual({ text: 'paused while a problem is fixed', share: null });
    // Longer to go than a week lasts, as in a world that has not begun: there is nothing to measure.
    expect(weekGone(clock(), T - 7 * H)).toBeNull();
    expect(worldCells(none, clock({ status: 'held', resolvesAt: null }), T).map((c) => c.label)).toEqual(['Week']);
    expect(worldCells(none, clock(), T + 5).map((c) => c.value)).toEqual(['105', 'now']);
  });
});

describe('what the pages say', () => {
  it('counts the tries and the time left', () => {
    expect([1, 3, 4, 5, 6].map((n) => wrongCode(n, false))).toEqual(['That code is not right. 4 tries left.', 'That code is not right. 2 tries left.', 'That code is not right. 1 try left.', ...Array(2).fill('That was the last try for this code. Ask for a new one.')]);
    expect(wrongCode(1, true)).toBe('That code no longer works. Ask for a new one.');
    expect([30_000, 29_001, 1, 0, -5].map(newCodeWait)).toEqual(['available in 30 s', 'available in 30 s', 'available in 1 s', '', '']);
    expect(newCodeWait(12 * M)).toBe('available in 12 m');
    expect([codeLeft(T, T + 10 * M - 1), codeLeft(T, T + 10 * M)]).toEqual([true, false]);
  });
  it('has a sentence for every refusal', () => {
    const say = (code: string, more = {}) => sayDoor(new LiveError(code as never, 'From the server.', more));
    expect(say('bad_email')).toBe('That is not a full email address. It looks like name@example.com.');
    expect(say('too_many_requests', { retryAfter: 720 })).toBe('Too many tries. You can go on in 12 m.');
    expect(say('origin_not_allowed')).toMatch(/usual address/);
    expect(say('offline')).toBe('From the server.');
    expect(say('passkey_refused')).toBe('That fingerprint or face sign-in was not accepted. Use your email instead.');
    expect(say('too_many_passkeys')).toBe('You have 10 already. Remove one first.');
    const dom = (name: string) => sayDoor(new DOMException('NotAllowed: see w3.org', name));
    expect(dom('NotAllowedError')).toBe('Nothing was checked. Try again, or use your email address.');
    expect(dom('InvalidStateError')).toMatch(/already/);
    expect(dom('SecurityError')).toBe('This device could not do that. Use your email address.');
    expect(sayDoor(new Error('x is undefined'))).toBe('Something went wrong in the app. Try again.');
    // Where an emailed code is not a way in, the advice to use one is left out.
    for (const e of [new LiveError('passkey_refused' as never, 'x'), new DOMException('x', 'NotAllowedError'), new DOMException('x', 'OperationError')]) expect(sayDoor(e, false)).not.toMatch(/email/i);
  });
  it('does not send somebody who is signed in to their email when adding a fingerprint fails', () => {
    const add = (code: string) => sayAdd(new LiveError(code as never, 'From the server.'));
    expect(add('passkey_refused')).toBe('It was not added. You can try again.');
    expect(add('too_many_passkeys')).toBe('You have 10 already. Remove one first.');
    expect(add('offline')).toBe('From the server.');
    expect(sayAdd(new DOMException('', 'NotAllowedError'))).toBe('It was not added. You can try again.');
    expect(sayAdd(new DOMException('', 'InvalidStateError'))).toMatch(/already/);
  });
  it('says for the Google row what is linked and what can be done', () => {
    const account = (google?: unknown, email: string | null = 'a@b.co') => ({ email, joinedAt: at(0), passkeys: 2, ...(google === undefined ? {} : { google }) });
    expect(googleRow(account(true), true)).toEqual({ note: 'Linked, a@b.co', act: 'UNLINK' });
    expect(googleRow(account(true), false)).toEqual({ note: 'Linked, a@b.co', act: 'UNLINK' }); // the server unlinks even after Google was turned off
    expect(googleRow(account(true, null), true)).toEqual({ note: 'Linked', act: 'UNLINK' });
    expect(googleRow(account(false), true)).toEqual({ note: 'Not linked. Use the Google account for a@b.co.', act: 'LINK' });
    expect(googleRow(account(false, null), true)).toEqual({ note: 'Not linked', act: 'LINK' });
    expect(googleRow(account(false), false)).toEqual({ note: 'Not linked', act: null });
    for (const unknown of [null, account(), account('a@b.co'), account(null)]) expect(googleRow(unknown, true)).toBeNull();
  });
  it('promises about staying signed in only what /info says the server does', () => {
    const note = (on: boolean, signIn: object) => stayNote(on, readInfo({ signIn }).remember), methods = ['email'];
    expect([note(true, { methods, remember: true }), note(false, { methods, remember: true })]).toEqual(['Ends after 30 days away. Not for shared devices.', 'Left off, you are signed out when the browser closes.']);
    for (const signIn of [{ methods }, { methods, remember: false }]) expect(note(false, signIn)).toBe('For now, you stay signed in until you sign out.');

    expect(stayNote(true, true)).toBe('Ends after 30 days away. Not for shared devices.');
    expect(stayNote(false, true)).toBe('Left off, you are signed out when the browser closes.');
    expect(stayNote(true, false)).toBe('Ends after 30 days away. Not for shared devices.');
    expect(stayNote(false, false)).toBe('For now, you stay signed in until you sign out.');
  });
  it('dates a device', () => {
    const now = new Date(2026, 11, 30, 15).getTime(), day = (d: number, m = 11, y = 2026) => new Date(y, m, d, 9).toISOString();
    expect(keyNote({ addedAt: day(3), usedAt: day(30) }, now)).toBe('added 3 Dec 2026, used today');
    expect(keyNote({ addedAt: day(12), usedAt: day(28) }, now)).toBe('added 12 Dec 2026, used 28 Dec');
    expect(keyNote({ addedAt: day(12, 1, 2025), usedAt: day(28, 4, 2025) }, now)).toBe('added 12 Feb 2025, used 28 May 2025');
    expect(keyNote({ addedAt: day(30), usedAt: null }, now)).toBe('added today, not used yet');
    expect(dayText('nonsense', now)).toBe('');
  });
});

describe('coming back from Google', () => {
  it('reads how it went, and takes only that out of the address', () => {
    expect(googleReturn('http://localhost:5173/?signin=ok')).toEqual({ came: 'ok', address: '/' });
    expect(googleReturn('https://play.example.com/?signin=failed')).toEqual({ came: 'failed', address: '/' });
    expect(googleReturn('https://play.example.com/?signin=mismatch')).toEqual({ came: 'mismatch', address: '/' });
    expect(googleReturn('https://play.example.com/?signin=uninvited')).toEqual({ came: 'uninvited', address: '/' });
    expect(googleReturn('https://play.example.com/live.html?a=1&signin=ok&b=2#x')).toEqual({ came: 'ok', address: '/live.html?a=1&b=2#x' });
  });
  it('names email as another way only where there is one', () => {
    const ways = { passkey: false, google: true, email: true, dev: false };
    expect(sayWhy(GOOGLE_FAILED, ways)).toBe('Google sign-in did not finish. Try again, or use your email.');
    for (const w of [{ ...ways, email: false }, null]) expect(sayWhy(GOOGLE_FAILED, w)).toBe('Google sign-in did not finish. Try again.');
    expect(sayWhy('Something else.', ways)).toBe('Something else.');
  });
  it('leaves every other address alone', () => {
    for (const href of ['http://localhost:5173/', 'http://localhost:5173/?signin=', 'http://localhost:5173/?signin=maybe', 'http://localhost:5173/?signing=ok', 'http://localhost:5173/#signin=ok']) expect(googleReturn(href), href).toBeNull();
  });
});

describe('what is sent', () => {
  const served = (...answers: unknown[]) => {
    const asked: [string, string, unknown][] = [];
    const fetch = (async (url: string, o: RequestInit) => { asked.push([o.method!, url, o.body ? JSON.parse(o.body as string) : undefined]); return new Response(JSON.stringify(answers.shift() ?? {})); }) as unknown as typeof globalThis.fetch;
    const client = createClient({ base: 'http://game/', fetch });
    return { client, asked };
  };
  it('tells with every way in whether to remember this device', async () => {
    const { client, asked } = served(), auth = createAuth(client);
    await client.signIn('a@b.co', '123456', true);
    await client.signIn('a@b.co', '123456');
    expect(asked.map(([, url, body]) => [url, body])).toEqual([['http://game/sign-in', { email: 'a@b.co', code: '123456', remember: true }], ['http://game/sign-in', { email: 'a@b.co', code: '123456', remember: false }]]);
    expect([auth.googleAddress(true), auth.googleAddress(false)]).toEqual(['http://game/sign-in/google/start?remember=1', 'http://game/sign-in/google/start?remember=0']);
  });
  it('unlinks Google', async () => {
    const { client, asked } = served({ google: false });
    await createAuth(client).unlinkGoogle();
    expect(asked).toEqual([['DELETE', 'http://game/account/google', undefined]]);
  });
  it('signs in with the fingerprint and adds and removes one', async () => {
    const bytes = new Uint8Array([251, 255, 0]).buffer, key = { id: 'cred', rawId: bytes, type: 'public-key', authenticatorAttachment: 'platform', getClientExtensionResults: () => ({}) };
    const got = { ...key, response: { clientDataJSON: bytes, authenticatorData: bytes, signature: bytes, userHandle: null } }, made = { ...key, response: { clientDataJSON: bytes, attestationObject: bytes, getTransports: () => ['internal'] } };
    const seen: any[] = [], device = { get: async (o: unknown) => { seen.push(o); return got; }, create: async (o: unknown) => { seen.push(o); return made; } } as unknown as CredentialsContainer;
    const { client, asked } = served({ challenge: '-_8A' }, { signedIn: true }, { challenge: '-_8A', user: { id: 'AQ', name: 'n', displayName: 'd' }, excludeCredentials: [{ id: 'Ag', type: 'public-key' }] }, { id: 'k1' }, { passkeys: [{ id: 'k1', addedAt: at(0), usedAt: null }] }, { removed: true });
    const auth = createAuth(client, () => device);
    await auth.passkeySignIn(true);
    expect(await auth.addPasskey()).toEqual({ id: 'k1' });
    expect(await auth.passkeys()).toEqual([{ id: 'k1', addedAt: at(0), usedAt: null }]);
    await auth.removePasskey('k/1');
    expect(asked.map(([m, url]) => `${m} ${url.slice(11)}`)).toEqual(['POST /sign-in/passkey/start', 'POST /sign-in/passkey/finish', 'POST /passkeys/register/start', 'POST /passkeys/register/finish', 'GET /passkeys', 'DELETE /passkeys/k%2F1']);
    expect(asked[1][2]).toEqual({ remember: true, response: { id: 'cred', rawId: '-_8A', type: 'public-key', authenticatorAttachment: 'platform', clientExtensionResults: {}, response: { clientDataJSON: '-_8A', authenticatorData: '-_8A', signature: '-_8A' } } });
    expect(asked[3][2]).toMatchObject({ response: { response: { attestationObject: '-_8A', transports: ['internal'] } } });
    expect(new Uint8Array(seen[0].publicKey.challenge)).toEqual(new Uint8Array([251, 255, 0]));
    expect(new Uint8Array(seen[1].publicKey.excludeCredentials[0].id)).toEqual(new Uint8Array([2]));
  });
  it('writes bytes as text for an address, and back', () => {
    for (let n = 0; n < 6; n++) { const b = Uint8Array.from({ length: n }, (_, i) => 255 - i * 3), text = toBase64url(b); expect(text).toMatch(/^[\w-]*$/); expect(new Uint8Array(fromBase64url(text))).toEqual(b); }
    expect(toBase64url(new Uint8Array([251, 255, 0]))).toBe('-_8A');
    expect(new Uint8Array(fromBase64url('_w=='))).toEqual(new Uint8Array([255]));
    expect(toGetOptions({ challenge: 'AA' })).not.toHaveProperty('allowCredentials');
    expect(toCreateOptions({ challenge: 'AA', user: { id: 'AQ' } }).user.id.byteLength).toBe(1);
  });
});
