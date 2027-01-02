/** Licences on research on the real server: the orders of two players through the API, the tick job, and what each of them then reads. What a licence does is in `tests/licences.test.ts`. */
import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pgliteDb } from '../src/db/client.ts';
import type { Db } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld } from '../src/db/worldRows.ts';
import * as E from '../src/engine/index.ts';
import { createApp } from '../src/server/http/app.ts';
import { DEV_HEADER, signInFrom } from '../src/server/http/auth.ts';
import { runTick } from '../src/server/tick/run.ts';
import type { TickRun } from '../src/server/tick/run.ts';

const ORIGIN = 'https://play.example.com', T0 = Date.parse('2030-01-01T06:00:00Z'), LIMITS = { read: 1e6, order: 1e6, trade: 1e6, join: 1e6, signedOut: 1e6 };
const GOOD = 'M17', LAB = 'T14';
let lite: PGlite, db: Db, dir: string, clock: number;
const now = (): Date => new Date(clock);
async function ask(method: string, path: string, as: string, body?: unknown): Promise<any> {
  const app = createApp({ db, worldId: 1, allowedOrigin: ORIGIN, now, limits: LIMITS, log: (_, e) => { throw e; }, ...signInFrom({ DEV_SIGN_IN: '1' }).connect(db, 1) });
  const r = await app.request(path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { origin: ORIGIN, [DEV_HEADER]: as, ...(body === undefined ? {} : { 'content-type': 'application/json' }) } });
  const got = await r.json();
  if (r.status !== 200) throw new Error(JSON.stringify(got));
  return got;
}
const send = (as: string, name: string, args: object): Promise<any> => ask('POST', '/orders', as, { name, args, clientId: randomUUID() });
const view = async (as: string): Promise<any> => (await ask('GET', '/me', as)).view;
async function week(): Promise<Extract<TickRun, { status: 'published' }>> {
  const r = await runTick(db, now, { worldId: 1, snapshotDir: dir, engineSha: 'abc', waitUntil: null });
  if (r.status !== 'published') throw new Error(JSON.stringify(r));
  clock = +r.next.cutoffAt - 60_000;
  return r;
}
async function player(name: string): Promise<string> {
  const as = (await db.query<{ id: string }>('insert into game.accounts default values returning id'))[0].id;
  await ask('POST', '/join', as, { name });
  return as;
}
const taken = async (as: string): Promise<any> => (await view(as)).me.licences.taken[GOOD];
const offered = async (as: string): Promise<any> => (await view(as)).me.licences.offered[GOOD];

beforeAll(async () => {
  lite = await PGlite.create(); db = pgliteDb(lite); dir = mkdtempSync(join(tmpdir(), 'licence-'));
  await migrate(db);
  await createWorld(db, 1, E.newGame(4));
  await openFirstTick(db, 1, { cutoffAt: new Date(T0 - 30_000), resolvesAt: new Date(T0) });
  clock = T0 - 5 * 60_000;
}, 120_000);
afterAll(async () => { await lite.close(); rmSync(dir, { recursive: true }); });

describe('two players with ordinary starting money', () => {
  it('license from the first week after the orders until the lab fails, and both pages say why not in the other weeks', async () => {
    const ann = await player('Lab One'), cat = await player('Maker One');
    for (const [as, recipe] of [[ann, LAB], [cat, GOOD]]) await send(as, 'build', { recipe, city: 0, tenure: 'rent' });
    expect((await week()).rejected).toEqual([]);
    const site = async (as: string) => (await view(as)).me.facilities[0], lab = await site(ann), mill = await site(cat);
    await send(ann, 'setResearch', { id: lab.id, product: GOOD }); await send(ann, 'setExecLevel', { role: 'CTO', level: 1 });
    await send(ann, 'setMachineWant', { id: lab.id, want: Math.round(lab.machines.normal) }); await send(cat, 'setMachineWant', { id: mill.id, want: Math.round(mill.machines.normal) });
    await week();
    expect(await offered(ann)).toMatchObject({ ready: false, why: 'noWork' }); // it is still being built
    expect(await taken(cat)).toMatchObject({ units: 0, why: 'noLimit', last: null, total: { units: 0, paid: 0 } });
    expect((await send(ann, 'setRoyalty', { product: GOOD, cents: 300 })).wouldRefuse).toMatchObject({ text: expect.stringContaining('lab that worked on') });
    while (!(await offered(ann)).ready) await week();
    expect(await offered(ann)).toMatchObject({ royalty: null, why: 'notOffered' });
    // Both orders wait, and the week that then ends is licensed already: the price is in force as it begins, the limits as it is resolved.
    await send(ann, 'setRoyalty', { product: GOOD, cents: 300 }); await send(cat, 'setLicenceLimits', { product: GOOD, maxRoyalty: 500, minQuality: 1 });
    expect((await taken(cat)).units).toBe(0);
    let units = 0, paid = 0, last = 0, weeks = 0;
    for (;;) {
      const r = await week(), t = await taken(cat), o = await offered(ann);
      expect(r.rejected).toEqual([]);
      if (!o) { expect((await view(ann)).me.facilities).toEqual([]); if (t.units) { units += t.units; paid += t.paid; last = r.tick; await week(); } break; } // the lab company was wound up
      weeks++; last = r.tick; units += t.units; paid += t.paid;
      expect(t.units).toBeGreaterThan(0); expect(t.paid).toBeGreaterThan(0);
      expect(t).toMatchObject({ why: null, maxRoyalty: 500, minQuality: 1, made: t.units, offers: [{ company: { name: 'Lab One' }, royalty: 300 }], from: [{ company: { name: 'Lab One' }, units: t.units, paid: t.paid }] });
      expect(t.last).toEqual({ tick: r.tick, units: t.units, paid: t.paid }); expect(t.total).toEqual({ units, paid });
      expect(o).toMatchObject({ royalty: 300, ready: true, why: null, lastWeek: { units: t.units, income: t.paid }, total: { units, income: paid } });
      expect(weeks).toBeLessThan(60);
    }
    expect(weeks).toBeGreaterThan(5);
    // Nobody offers any more. The page says so, and keeps what there was.
    await week(); await week();
    expect(await taken(cat)).toMatchObject({ units: 0, paid: 0, offers: [], why: 'ended', last: { tick: last }, total: { units, paid } });
    expect((await taken(cat)).last.units).toBeGreaterThan(0);
  }, 300_000);
});
