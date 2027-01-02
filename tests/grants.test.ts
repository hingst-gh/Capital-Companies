/** The restart grant comes out of a reserve that each account has for itself: `src/engine/grants.ts`. */
import { readFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { K } from '../src/data/constants.ts';
import { F } from '../src/data/finance.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const FULL = F.restartWealth;
const copy = (s: GameState): GameState => { const c = JSON.parse(JSON.stringify(E.packState(s))) as GameState; E.linkRealm(c); return c; };
/** Takes all the company and the founder have, off the books of both. */
function ruin(s: GameState): void {
  const c = s.ledger.cash;
  if (c > 0) E.post(s.ledger, { disposal: c, cash: -c }, s.cf, 'operating');
  // A grant that is lost is not there to go back.
  s.personal.cash = 0;
}
const broke = (): GameState => { const s = E.newGame(1); ruin(s); return s; };
/** Only the clock, for the curve. */
const clock = (): GameState => ({ account: { wipes: 0 }, tick: 0 }) as GameState;
const drawAt = (s: GameState, tick: number, need = FULL): number => { s.tick = tick; return E.drawGrant(s, need); };
const view = (s: GameState) => E.grantOffer(s, 0, 0).reserve;

describe('the curve of the grant reserve', () => {
  it('pays the first grant in full, and each further one only what has come back since', () => {
    const s = clock();
    expect(view(s)).toEqual({ now: FULL, fullIn: 0, after: FULL, fullInAfter: 0 });
    expect(drawAt(s, 0)).toBe(FULL);
    expect(view(s)).toMatchObject({ now: 0, fullIn: K.grantRefillTicks });
    expect(drawAt(s, 0)).toBe(0);
    expect(drawAt(s, 30)).toBe(FULL / 4);
    const third = drawAt(s, 60);
    expect(third).toBeGreaterThan(0);
    expect(third).toBeLessThan(FULL / 4);
  });

  it('fills in thirty days after one grant, and is then no record at all once it is forgotten', () => {
    const s = clock();
    drawAt(s, 0);
    s.tick = K.grantRefillTicks - 1;
    expect(E.grantReserve(s)).toBeLessThan(FULL);
    expect(view(s).fullIn).toBe(1);
    s.tick = K.grantRefillTicks;
    expect(view(s)).toMatchObject({ now: FULL, fullIn: 0 });
    s.tick = K.grantForgetTicks;
    E.repayGrant(s, 1);
    expect(s.account).toEqual({ wipes: 0 });
  });

  it('tells the tick at which it is full, whatever was drawn before', () => {
    const s = clock();
    for (const [tick, need] of [[0, FULL], [50, 100_000_00], [51, FULL], [140, 123_456_78], [300, FULL]]) {
      drawAt(s, tick, need);
      const { fullIn } = view(s);
      s.tick = tick + fullIn - 1;
      expect(E.grantReserve(s)).toBeLessThan(FULL);
      s.tick = tick + fullIn;
      expect(E.grantReserve(s)).toBe(FULL);
      s.tick = tick;
    }
  });

  it('takes longer to fill the more was drawn lately, so that in the long run nobody draws more than a full grant in ninety days', () => {
    for (const every of [1, 7, 30, 60, 120, 150, 240, 360, 480]) {
      const s = clock();
      let sum = 0;
      for (let t = 0; t < 20 * K.grantForgetTicks; t += every) { const n = drawAt(s, t); if (t >= 8 * K.grantForgetTicks) sum += n; }
      expect(sum / 12, `every ${every}`).toBeLessThanOrEqual(FULL * 1.1);
    }
  });

  it('takes back what is repaid, and never holds more than full', () => {
    const s = clock();
    drawAt(s, 0);
    E.repayGrant(s, 300_000_00);
    expect(view(s)).toMatchObject({ now: 300_000_00 });
    E.repayGrant(s, FULL);
    expect(E.grantReserve(s)).toBe(FULL);
    expect(s.account).toEqual({ wipes: 0 });
    // What was never drawn cannot be paid back.
    E.repayGrant(s, FULL);
    expect(E.grantReserve(s)).toBe(FULL);
  });
});

describe('restarts from the reserve', () => {
  it('shows before a reset what the grant will be and what is left, and the reset does just that', () => {
    const s = broke(), shown = E.resetView(s);
    expect(shown).toMatchObject({ grant: FULL, reserve: { now: FULL, fullIn: 0, after: 0, fullInAfter: 120 } });
    const before = JSON.stringify(s);
    E.resetPreview(s);
    expect(JSON.stringify(s)).toBe(before);
    expect(E.resetCompany(s)).toBeNull();
    expect([s.ledger.cash, E.founderOf(s).run.grant, s.gov!.grantsPaid]).toEqual([FULL, FULL, FULL]);
    // Broke again ten days later: a third has come back.
    E.advance(s, 40);
    ruin(s);
    const again = E.resetPreview(s);
    expect(again.grantBack).toBe(0);
    expect(again.grant).toBe(Math.floor(FULL / 3));
    E.windUpPlayer(s);
    expect(E.founderOf(s).run.grant).toBe(again.grant);
    expect(E.grantOffer(s, 0, 0).reserve).toMatchObject({ now: again.reserve.after, fullIn: again.reserve.fullInAfter });
    E.assertSound(s);
  });

  it('still starts a company when the reserve is empty', () => {
    const s = broke();
    E.resetCompany(s); ruin(s);
    expect(E.resetPreview(s).grant).toBe(0);
    expect(E.resetCompany(s)).toBeNull();
    expect(E.founderOf(s).run.grant).toBeUndefined();
    E.advance(s, 4);
    E.assertSound(s);
  });

  it('refills with the grant that goes back at the next exit, so closing again at once costs nothing', () => {
    const s = broke();
    E.resetCompany(s);
    for (let i = 0; i < 3; i++) {
      expect(E.resetPreview(s)).toMatchObject({ grantBack: FULL, grant: FULL, reserve: { now: 0, after: 0 } });
      expect(E.resetCompany(s)).toBeNull();
      expect(s.ledger.cash).toBe(FULL);
      expect(s.gov!.grantsPaid).toBe(FULL);
    }
  });

  it('gives no more than is needed, and leaves the rest in the reserve', () => {
    const s = broke();
    s.personal.cash = 500_000_00;
    expect(E.resetPreview(s)).toMatchObject({ grant: 200_000_00, reserve: { after: 500_000_00 } });
    E.resetCompany(s);
    expect(E.grantReserve(s)).toBe(500_000_00);
  });

  it('keeps one player\'s reserve apart from another\'s', () => {
    const s = E.newWorld(7), r = E.joinWorld(s, { name: 'Second' });
    expect(typeof r).not.toBe('string');
    const [a, b] = E.humansOf(s);
    ruin(a);
    E.resetCompany(a);
    expect([E.grantReserve(a), E.grantReserve(b)]).toEqual([0, FULL]);
    for (const c of s.rivals ?? []) if (c.ai) expect(c.account).toBeUndefined();
  });
});

describe('a wipe and the reserve', () => {
  const wipe = (s: GameState) => { const p = E.wipePreview(s); expect(E.wipeAccount(s, { confirmName: E.companyNameOf(s) })).toBeNull(); return p; };

  it('starts in full when the money that is given up covers it, and draws nothing then', () => {
    const s = E.newGame(1), p = wipe(s);
    expect(p).toMatchObject({ discarded: K.startingPersonalCash, grant: 0, start: { company: K.startingInjection, personal: K.startingPersonalCash - K.startingInjection } });
    expect(s.ledger.cash + s.personal.cash).toBe(K.startingPersonalCash);
    expect(s.account).toEqual({ wipes: 1, lastWipeTick: 0 });
  });

  it('draws what it hands out beyond that, and the record goes on with the new founder', () => {
    const s = broke(), p = wipe(s);
    expect(p).toMatchObject({ discarded: 0, grant: FULL, reserve: { now: FULL, after: 0, fullInAfter: 120 } });
    expect(s.account).toEqual({ wipes: 1, lastWipeTick: 0, grants: { missing: FULL, recent: FULL, tick: 0 } });
    ruin(s);
    expect(E.resetPreview(s).grant).toBe(0);
  });

  const refused = (s: GameState): string | null => { const before = JSON.stringify(s), r = E.wipeAccount(s, { confirmName: E.companyNameOf(s) }); if (r !== null) expect(JSON.stringify(s)).toBe(before); return r; };
  const WEEKS = (n: number): string => `${n} week${n === 1 ? '' : 's'}.`;

  it('is refused until the reserve covers the whole start, and says when', () => {
    const s = broke();
    E.resetCompany(s);
    E.advance(s, 60); ruin(s);
    expect(E.grantReserve(s)).toBe(FULL / 2);
    const p = E.wipePreview(s);
    expect(p).toMatchObject({ refusal: 'Starting over completely needs the full $700,000 start. Your reserve covers it in 60 weeks.', wait: 60, waitReserve: 60, waitBetween: 0, refusalKind: 'reserve', possibleTick: 120, short: FULL / 2 });
    // The figures are those of that week: the full start, all of it from the reserve.
    expect(p).toMatchObject({ grant: FULL, start: { company: K.startingInjection, personal: FULL - K.startingInjection }, reserve: { now: FULL / 2, after: 0 } });
    expect(refused(s)).toBe(p.refusal);
    E.advance(s, 59); ruin(s);
    expect(refused(s)).toBe(`Starting over completely needs the full $700,000 start. Your reserve covers it in ${WEEKS(1)}`);
    E.advance(s, 1); ruin(s);
    expect(E.wipePreview(s)).toMatchObject({ refusal: null, refusalKind: null, wait: 0, waitReserve: 0, waitBetween: 0, possibleTick: 120, short: 0 });
    expect(refused(s)).toBeNull();
    expect(s.ledger.cash + s.personal.cash).toBe(FULL);
    E.advance(s, 4);
    E.assertSound(s);
  });

  it('counts the money that is given up, and a grant that goes back', () => {
    const s = broke();
    E.resetCompany(s);
    E.advance(s, 60); ruin(s);
    s.personal.cash = FULL / 2 - 1;
    expect(refused(s)).toBe('Starting over completely needs the full $700,000 start. The money you give up and your reserve cover it in 1 week.');
    s.personal.cash = FULL / 2;
    expect(E.wipePreview(s)).toMatchObject({ refusal: null, grant: FULL / 2 });
    expect(refused(s)).toBeNull();
    expect(s.ledger.cash + s.personal.cash).toBe(FULL);
    // With the whole grant still in the company it goes back first, so closing and starting over the same day is fine.
    const t = broke();
    E.resetCompany(t);
    expect(E.grantReserve(t)).toBe(0);
    expect(refused(t)).toBeNull();
    expect(t.ledger.cash + t.personal.cash).toBe(FULL);
  });

  it('tells the exact week whatever was drawn, given up and owed back', () => {
    for (const [draws, own, held] of [[[0], 0, 0], [[0, 0], 1, 0], [[0, 33], 123_456_78, 0], [[0, 120, 240], 0, 0], [[0, 40, 80], 200_000_01, 50_000_00], [[7, 90, 91], 0, 300_000_00]] as const) {
      const s = broke(); let t = 0;
      for (const at of draws) { t = at; s.tick = at; E.drawGrant(s, FULL); }
      s.tick = t + 3; s.personal.cash = own; s.founder!.run.grant = held || undefined;
      if (held) E.post(s.ledger, { cash: held, paidIn: -held }, s.cf, 'financing');
      const { wait, possibleTick, short } = E.wipePreview(s);
      expect([short > 0, possibleTick]).toEqual([true, s.tick + wait]);
      s.tick = possibleTick - 1; expect(E.wipePreview(s).wait).toBe(1);
      s.tick = possibleTick; expect(E.wipePreview(s)).toMatchObject({ refusal: null, short: 0 });
      expect(refused(s)).toBeNull();
      expect(s.ledger.cash + s.personal.cash).toBe(FULL);
    }
  });

  it('keeps the wait between two wipes beside it, and names the one that takes longer', () => {
    const s = broke(); wipe(s); ruin(s);
    expect(refused(s)).toBe(`An account can be wiped once in 120 weeks: 120 weeks left`);
    E.advance(s, 20); ruin(s); E.resetCompany(s); ruin(s);
    const p = E.wipePreview(s);
    expect(p.refusal).toMatch(/^Starting over completely needs the full \$700,000 start\. Your reserve covers it in/);
    expect(p).toMatchObject({ refusalKind: 'reserve', waitBetween: 100, wait: p.waitReserve, possibleTick: s.tick + p.waitReserve });
    expect(p.waitReserve).toBeGreaterThan(100);
  });

  it('shows the week it becomes possible also when only the time between two wipes is in the way', () => {
    const s = broke(); wipe(s); ruin(s); E.advance(s, 30); ruin(s);
    s.personal.cash = FULL * 0.9; // enough with what the reserve holds, so only the time is left
    const had = E.grantReserve(s), p = E.wipePreview(s);
    expect(had).toBe(FULL / 4);
    expect(p).toMatchObject({ refusal: 'An account can be wiped once in 120 weeks: 90 weeks left', refusalKind: 'between', wait: 90, waitReserve: 0, waitBetween: 90, short: 0, possibleTick: 120 });
    expect(p.reserve).toMatchObject({ now: had, after: FULL - p.grant }); // full again by then, less the grant
    expect([p.grant, p.start.company + p.start.personal]).toEqual([FULL - s.personal.cash, FULL]);
    s.tick = p.possibleTick;
    const then = E.wipePreview(s);
    expect(then).toMatchObject({ refusal: null, refusalKind: null, grant: p.grant, start: p.start, reserve: { now: FULL, after: p.reserve.after, fullInAfter: p.reserve.fullInAfter } });
  });

  it('leaves a reset and a failure as they were: both work with an empty reserve', () => {
    for (const end of [(s: GameState) => { expect(E.resetCompany(s)).toBeNull(); }, E.windUpPlayer]) {
      const s = broke(); end(s); E.advance(s, 30); ruin(s);
      const had = E.grantReserve(s);
      expect(had).toBe(FULL / 4);
      end(s);
      expect([s.ledger.cash, E.founderOf(s).run.grant]).toEqual([had, had]);
    }
  });
});

describe('saves', () => {
  const read = (): GameState => JSON.parse(gunzipSync(readFileSync(new URL('./fixtures/saves/v16-restart.json.gz', import.meta.url))).toString()) as GameState;

  it('starts an old account in full, less the grant in its company, counted from the week it was paid', () => {
    const old = read(), run = old.founder!.run, grant = run.grant!;
    expect(grant).toBeGreaterThan(0);
    const s = E.upgradeSave(read());
    expect(s.account!.grants).toEqual({ missing: grant, recent: grant, tick: run.startTick });
    expect(E.grantReserve(s)).toBe(FULL - grant + Math.floor((FULL * (s.tick - run.startTick)) / K.grantRefillTicks));
    const none = read();
    delete none.founder!.run.grant;
    expect(E.grantReserve(E.upgradeSave(none))).toBe(FULL);
  });

  it('keeps the record in a save', () => {
    const s = broke();
    E.resetCompany(s);
    E.advance(s, 7);
    expect(copy(s).account).toEqual(s.account);
    expect(E.grantReserve(copy(s))).toBe(E.grantReserve(s));
  });
});
