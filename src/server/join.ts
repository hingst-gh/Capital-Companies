/** How an account comes to play a company. */
import { joinStateOf, keepJoin, linkFounder, recallAccounts, waitingJoins } from '../db/accounts.ts';
import type { WaitingJoin } from '../db/accounts.ts';
import type { Db, Queryable } from '../db/client.ts';
import { THREW } from '../db/orders.ts';
import { currentWeek, lockNames, lockWorld } from '../db/ticks.ts';
import type { TickRow } from '../db/ticks.ts';
import { readWorld, writeWorld } from '../db/worldRows.ts';
import { K } from '../data/constants.ts';
import { assertSound } from '../engine/guard.ts';
import { companyById, humanNameRefusal, nameOf } from '../engine/realm.ts';
import { companyNameRefusal } from '../engine/state.ts';
import type { GameState } from '../engine/state.ts';
import { joinWorld } from '../engine/world.ts';
import { betweenWeeks } from './orders/trade.ts';
import { nameClaimed } from './starter.ts';

/** Starts a founder's first days: at joining, and again after a complete wipe. `tick` is the last week published. `accounts.welcome_until` has the same number. */
export function giveWelcome(c: GameState, tick: number): number { return (c.founder!.welcomeUntil = tick + K.welcomeTicks); }

export type Joined =
  | { ok: true; waiting: false; companyId: string; name: string; /** The first week the company takes part in. */ week: number }
  /** Taken and written down: the company opens when the week is published. `opensAt` is the time announced for that, null while a week is held. */
  | { ok: true; waiting: true; name: string; opensAt: Date | null }
  | { ok: false; code: 'already_playing' | 'bad_name' | 'name_taken' | 'order_failed'; error: string; cause?: unknown };
const TAKEN = { ok: false, code: 'name_taken', error: 'Another company already has this name' } as const;
const PLAYING = { ok: false, code: 'already_playing', error: 'You have a company already' } as const;

/** A name as the engine compares it (`sameName` in `realm.ts`, which it keeps to itself; `tests/join.test.ts` holds the two together). */
export const nameKey = (name: string): string => name.normalize('NFC').trim().toLowerCase().toUpperCase().toLowerCase().replaceAll('\u0307', '');
/** Whether somebody who waits for their company has this name. `but` is the account that asks. */
export async function nameReserved(q: Queryable, worldId: number, name: string, but?: string): Promise<boolean> {
  return (await waitingJoins(q, worldId)).some((w) => w.accountId !== but && nameKey(w.name) === nameKey(name));
}
/** When waiting companies open, as far as it is announced. The same time as `resolvesAt` of `GET /clock`. */
export const opensAt = (week: Pick<TickRow, 'status' | 'resolvesAt'>): Date | null => (week.status === 'held' ? null : week.resolvesAt);

/** The name somebody waited with. Only a wipe in the same week can have given it to another company: then the first number that makes it free is added. */
function nameKept(w: GameState, name: string): string {
  for (let n = 1; ; n++) {
    const end = n === 1 ? '' : ` ${n}`, next = end ? [...name].slice(0, 32 - end.length).join('').trimEnd() + end : name;
    if (humanNameRefusal(w, next) === null) return next;
  }
}

interface Founded { opened: Map<string, { companyId: string; name: string; week: number }>; refused: Map<string, { code: 'name_taken' | 'order_failed'; error: string; cause?: unknown }> }
/** Founds companies in the world as it is stored, and ties the accounts to them. The caller holds the world's lock. Who cannot be let in is left out, and nobody else notices. */
async function found(q: Queryable, worldId: number, asked: (WaitingJoin & { kept: boolean })[], at: Date): Promise<Founded> {
  const refused: Founded['refused'] = new Map();
  again: for (;;) {
    const { state, saved } = await readWorld(q, worldId), opened: Founded['opened'] = new Map(), links: [WaitingJoin, { id: string; welcomeUntil: number }][] = [];
    await recallAccounts(q, worldId, state);
    for (const a of asked) {
      if (refused.has(a.accountId)) continue;
      try {
        const joined = joinWorld(state, { name: a.kept ? nameKept(state, a.name) : a.name });
        if (typeof joined === 'string') { refused.set(a.accountId, { code: 'name_taken', error: joined }); continue; }
        const c = companyById(state, joined.companyId)!, welcomeUntil = giveWelcome(c, state.tick);
        assertSound(state);
        opened.set(a.accountId, { companyId: c.id, name: nameOf(c), week: state.tick + 1 });
        links.push([a, { id: joined.founderId, welcomeUntil }]);
      } catch (cause) {
        // The world may be half changed: begin again without them.
        refused.set(a.accountId, { code: 'order_failed', error: THREW, cause });
        continue again;
      }
    }
    if (links.length) await writeWorld(q, state, saved);
    for (const [a, founder] of links) await linkFounder(q, worldId, a, founder, state.tick, at);
    return { opened, refused };
  }
}

/** What opening the waiting companies came to. `notes` are for the owner. Who could not be let in goes on waiting. */
export interface Opened { joined: string[]; notes: string[] }
/** Founds the companies of everybody who waits, in the order they asked. For the tick job, in the transaction that publishes the week and after the world is saved. */
export async function openWaiting(q: Queryable, worldId: number, at: Date): Promise<Opened> {
  const waiting = await waitingJoins(q, worldId, true);
  if (!waiting.length) return { joined: [], notes: [] };
  const { opened, refused } = await found(q, worldId, waiting.map((w) => ({ ...w, kept: true })), at);
  return { joined: [...opened.values()].map((o) => o.companyId), notes: [...refused].map(([id, r]) => `The company of account ${id} could not be opened: ${r.cause instanceof Error ? r.cause.message : r.error}`) };
}
/** The same right after publishing, for who was accepted between the tick job's last look and its commit. */
export async function openLate(db: Db, worldId: number, now?: () => Date): Promise<Opened> {
  if (!(await waitingJoins(db, worldId)).length) return { joined: [], notes: [] };
  return db.tx(async (q) => (typeof await betweenWeeks(q, worldId, now) === 'number' ? openWaiting(q, worldId, now?.() ?? new Date()) : { joined: [], notes: [] }));
}

/** Founds the company at once. Null when the week is not open. Like a trade it changes the published world, so it waits its turn with them. */
function joinNow(db: Db, worldId: number, accountId: string, name: string, now?: () => Date): Promise<Joined | null> {
  return db.tx(async (q): Promise<Joined | null> => {
    if (typeof await betweenWeeks(q, worldId, now) !== 'number') return null;
    await lockNames(q, worldId);
    // After the world's lock, like the tick job. Somebody who asks twice at once finds the first company here the second time.
    await q.query('select 1 from game.accounts where id = $1::uuid for update', [accountId]);
    const { founderId, waiting } = await joinStateOf(q, accountId), at = now?.() ?? new Date();
    if (founderId !== null) return PLAYING;
    if (waiting === null && await nameReserved(q, worldId, name, accountId)) return TAKEN;
    const { opened, refused } = await found(q, worldId, [{ accountId, name: waiting ?? name, askedAt: at, kept: waiting !== null }], at), mine = opened.get(accountId);
    return mine ? { ok: true, waiting: false, ...mine } : { ok: false, ...refused.get(accountId)! };
  });
}
/**
 * Accepts a join while the week is resolved. Null when the week is open. It reads what is published and writes only the asker's own row, which
 * the tick job leaves alone until it opens the company, so it does not wait for the job.
 */
function joinLater(db: Db, worldId: number, accountId: string, name: string, now?: () => Date): Promise<Joined | null> {
  return db.tx(async (q): Promise<Joined | null> => {
    await lockNames(q, worldId);
    const week = await currentWeek(q, worldId, now?.());
    if (!week) throw new Error(`World ${worldId} has no week open`);
    if (week.open) return null;
    const { founderId, waiting } = await joinStateOf(q, accountId), opens = opensAt(week);
    if (founderId !== null) return PLAYING;
    if (waiting !== null) return { ok: true, waiting: true, name: waiting, opensAt: opens };
    // Who waits first, then the companies: one that opens in between is among the second. Then the names that companies are about to take.
    if (await nameReserved(q, worldId, name)) return TAKEN;
    const others = await q.query<{ name: string | null }>(
      `select name from game.companies where world_id = $1 and kind = 'human' and status = 'active'
       union all select args->>'name' from game.orders where world_id = $1 and status = 'queued' and type = 'renameCompany'`, [worldId]);
    if (others.some((o) => o.name !== null && nameKey(o.name) === nameKey(name))) return TAKEN;
    return await keepJoin(q, worldId, { accountId, name, askedAt: now?.() ?? new Date() }) ? { ok: true, waiting: true, name, opensAt: opens } : PLAYING;
  });
}
/**
 * Gives an account that has no company one: at once while the week is open, and otherwise when the week is published. Asked again while
 * waiting it changes nothing, and answers with the first name.
 */
export async function joinAccount(db: Db, worldId: number, accountId: string, sent: unknown, now?: () => Date): Promise<Joined> {
  const name = typeof sent === 'string' ? sent.normalize('NFC').trim() : null, unfit = name === null ? 'Enter a name' : companyNameRefusal(name);
  if (name === null || unfit !== null) return { ok: false, code: 'bad_name', error: unfit! };
  for (let asked = false; ;) {
    const r = await joinNow(db, worldId, accountId, name, now) ?? await joinLater(db, worldId, accountId, name, now);
    // The tick job was quicker, and the company they have is the one they have just asked for.
    if (asked && r && !r.ok && r.code === 'already_playing') return await justOpened(db, worldId, accountId) ?? r;
    // Published while this was written down? Then the tick job may have missed it.
    if (r && !(r.ok && r.waiting && (await currentWeek(db, worldId, now?.()))?.open)) return r;
    asked ||= r !== null;
  }
}
/** The company the tick job has just opened for an account. */
async function justOpened(q: Queryable, worldId: number, accountId: string): Promise<Joined | undefined> {
  const [c] = await q.query<{ companyId: string; name: string; until: number }>(
    `select c.id as "companyId", c.name, a.welcome_until as until from game.accounts a join game.founders f on f.world_id = a.world_id and f.id = a.founder_id
     join game.companies c on c.world_id = f.world_id and c.id = f.company_id where a.id = $1::uuid and a.world_id = $2`, [accountId, worldId]);
  return c && { ok: true, waiting: false, companyId: c.companyId, name: c.name, week: c.until - K.welcomeTicks + 1 };
}

export type Claimed = { ok: true; companyId: string } | { ok: false; code: 'already_playing' | 'no_free_company'; error: string };
/**
 * For development (`POST /dev/claim`): gives the account the first person's company in the world, if nobody plays it yet. A new world has one
 * that nobody joined with. Asked again by an account that has its company, it changes nothing and says which one that is.
 * The company then has the name a wiped one gets, with a number if another player's has it.
 */
export function claimCompany(db: Db, worldId: number, accountId: string): Promise<Claimed> {
  return db.tx(async (q) => {
    await lockWorld(q, worldId); // as the world is saved below; before the account's row, like everybody who takes both
    const [account] = await q.query<{ worldId: number | null; founderId: string | null }>('select world_id as "worldId", founder_id as "founderId" from game.accounts where id = $1::uuid for update', [accountId]);
    if (!account) throw new Error(`There is no account ${accountId}`);
    if ((await joinStateOf(q, accountId)).waiting !== null) return { ok: false, code: 'already_playing', error: 'You wait for a company already' };
    if (account.founderId !== null && account.worldId !== worldId) return { ok: false, code: 'already_playing', error: 'You play in another world already' };
    const [mine] = await q.query<{ companyId: string | null }>('select company_id as "companyId" from game.founders where world_id = $1 and id = $2', [worldId, account.founderId]);
    if (mine?.companyId) return { ok: true, companyId: mine.companyId };
    // Two accounts asking at once: the lock on the founder's row makes the second wait, and it then finds the founder taken.
    const [free] = await q.query<{ id: string; companyId: string }>(
      `select f.id, f.company_id as "companyId" from game.founders f join game.companies c on c.world_id = f.world_id and c.id = f.company_id and c.kind = 'human' and c.status = 'active'
       where f.world_id = $1 order by f.id limit 1 for update of f`, [worldId]);
    const [theirs] = free ? await q.query('select 1 from game.accounts where world_id = $1 and founder_id = $2', [worldId, free.id]) : [];
    if (!free || theirs) return { ok: false, code: 'no_free_company', error: 'Somebody plays the company of this world already' };
    const { state, saved } = await readWorld(q, worldId);
    await recallAccounts(q, worldId, state);
    nameClaimed(companyById(state, free.companyId)!);
    // Saved also when it has its name already: everybody now sees a company that no list had, and what is kept of the world goes by its version (`http/reader.ts`).
    await writeWorld(q, state, saved);
    await q.query('update game.accounts set world_id = $2, founder_id = $3 where id = $1::uuid', [accountId, worldId, free.id]);
    return { ok: true, companyId: free.companyId };
  });
}
