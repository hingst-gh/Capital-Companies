/**
 * Many players at once against the real server and the real tick job, on this machine. Never part of `npm test`.
 *   LOAD_DATABASE_URL=postgres://USER@127.0.0.1:5432/postgres npm run load:test -- [--players 100] [--weeks 8] [--out result.json]
 *   --seconds 120      how long a week is open for orders, instead of six hours
 *   --arrive 180      players come back spread over this many seconds after a week is published, and play on at once. Without it all are waiting when it is
 *   --connections 20   the most the server may hold (DB_CONNECTIONS)
 *   --memory 512       the heap limit of the server and of the tick job, in MB; `none` leaves it to Node
 *   --mature 60        weeks that bots play every company before the test starts
 *   --server <command> starts the server in another way, such as in a container; it gets the settings as environment variables. Its memory and CPU are
 *                      then not measured
 *
 * LOAD_DATABASE_URL is a Postgres on this machine whose user may make databases: the test makes one of its own and drops it. PGlite will
 * not do, because the server and the tick job are two programs. docs/deploy.md says how to start a Postgres as small as the one in the cloud.
 *
 * What a player does is what the live app does (`src/live/store.ts`): the clock every so often and every two seconds while a week is
 * resolved, the own page and the orders after each thing sent and each new week. Players are signed in by the header for development.
 */
import { execFileSync, spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { cpus, tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { accountsForFounders } from '../src/db/accounts.ts';
import { openPg } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';
import { openFirstTick } from '../src/db/ticks.ts';
import { createWorld } from '../src/db/worldRows.ts';
import { strategies } from '../src/engine/bots.ts';
import { companiesOf, humansOf } from '../src/engine/realm.ts';
import { newGame } from '../src/engine/state.ts';
import type { GameState } from '../src/engine/state.ts';
import { advanceTick } from '../src/engine/tick.ts';
import { joinWorld } from '../src/engine/world.ts';
import { DEV_HEADER } from '../src/server/http/auth.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const { values: f } = parseArgs({ options: {
  players: { type: 'string', default: '100' }, weeks: { type: 'string', default: '8' }, seconds: { type: 'string', default: '120' }, connections: { type: 'string', default: '20' },
  memory: { type: 'string', default: '512' }, mature: { type: 'string', default: '60' }, out: { type: 'string' }, server: { type: 'string' }, arrive: { type: 'string', default: '0' },
} });
const fail = (why: string): never => { console.error(why); process.exit(1); };
const whole = (name: 'arrive' | 'players' | 'weeks' | 'seconds' | 'connections' | 'mature', min: number, max: number): number => { const n = Number(f[name]); return Number.isInteger(n) && n >= min && n <= max ? n : fail(`--${name} takes a whole number from ${min} to ${max}`); };
const players = whole('players', 1, 2000), weeks = whole('weeks', 1, 200), seconds = whole('seconds', 10, 3600), connections = whole('connections', 1, 100), mature = whole('mature', 0, 1000), arrive = whole('arrive', 0, 3600);
if (arrive && arrive > seconds * 0.7) fail('--seconds has to be well above --arrive: a visit takes a quarter of a week');
const memory = f.memory === 'none' ? null : Number(f.memory);
if (memory !== null && !(memory >= 64)) fail('--memory takes a number of MB, or none');
const base = process.env.LOAD_DATABASE_URL ?? fail('Set LOAD_DATABASE_URL to a Postgres on this machine, whose user may make databases.');
if (!URL.canParse(base) || !['127.0.0.1', 'localhost', '[::1]'].includes(new URL(base).hostname) || new URL(base).searchParams.has('host')) fail('The load test only runs against a Postgres on this machine: LOAD_DATABASE_URL has to name 127.0.0.1 or localhost.');

const sleep = (ms: number): Promise<void> => new Promise((done) => setTimeout(done, Math.max(0, ms)));
const log = (...a: unknown[]): void => console.log(...a);
const MB = 2 ** 20, round = (n: number, d = 0): number => Number(n.toFixed(d));
const part = (sorted: number[], p: number): number => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(p * sorted.length) - 1)] : 0);

// --- the world --------------------------------------------------------------------------------------
/** A world that has gone on for a while, with everybody's company run by a bot. */
function grown(): GameState {
  const s = newGame(42, { stockBySales: true }), bot = strategies.manager(true);
  for (let i = 2; i <= players; i++) { const r = joinWorld(s, { name: `Company ${i}` }); if (typeof r === 'string') throw new Error(r); }
  for (const c of humansOf(s)) c.stockBySales = true; // bots do not set stock targets
  for (let i = 0; i < mature; i++) { for (const c of humansOf(s)) bot(c); advanceTick(s); }
  return s;
}

// --- measuring --------------------------------------------------------------------------------------
const procs = process.platform === 'linux';
/** What a process has used: seconds of CPU and the most memory it has held. Null when it is gone, or this is not Linux. */
function used(pid: number, withChildren = false): { cpu: number; peakMB: number } | null {
  if (!procs) return null;
  try {
    const stat = readFileSync(`/proc/${pid}/stat`, 'utf8').split(') ').at(-1)!.split(' ').map(Number), peak = /VmHWM:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, 'utf8'));
    return { cpu: (stat[11] + stat[12] + (withChildren ? stat[13] + stat[14] : 0)) / 100, peakMB: Number(peak?.[1] ?? 0) / 1024 };
  } catch { return null; }
}
interface Hit { route: string; ms: number; status: number; code: string; bytes: number; /** As it came over the line, when the server says. */ wire: number; at: number; phase: string }
const hits: Hit[] = [];
/** How long each player waited for the first page of a new week, from asking for the clock to having the page. Null is for one who gave up. */
const firstPages: (number | null)[] = [];
let phase = 'open';

// --- the players -----------------------------------------------------------------------------------
type Json = Record<string, any>;
class Player {
  etag = ''; catalogTag = ''; week = 0; view: Json | null = null; n = 0; /** When the page of each week first came. */ had = new Map<number, number>();
  url: string; id: string; nr: number;
  constructor(url: string, id: string, nr: number) { this.url = url; this.id = id; this.nr = nr; }
  async ask(method: string, path: string, body?: unknown, etag = ''): Promise<{ status: number; body: Json | null; etag: string }> {
    const at = performance.now(), hit: Hit = { route: `${method} ${path}`, ms: 0, status: 0, code: '', bytes: 0, wire: 0, at, phase };
    try {
      const r = await fetch(this.url + path, { method, signal: AbortSignal.timeout(15_000), headers: { [DEV_HEADER]: this.id, ...(body === undefined ? {} : { 'content-type': 'application/json' }), ...(etag ? { 'if-none-match': etag } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      const text = await r.text(), json = text ? JSON.parse(text) as Json : null;
      Object.assign(hit, { status: r.status, bytes: Buffer.byteLength(text), wire: Number(r.headers.get('content-length') ?? 0), code: json?.error?.code ?? '' });
      return { status: r.status, body: json, etag: r.headers.get('etag') ?? '' };
    } catch (e) { hit.code = e instanceof Error && e.name === 'TimeoutError' ? 'gave up after 15 s' : 'no connection'; return { status: 0, body: null, etag: '' }; } finally { hit.ms = performance.now() - at; hits.push(hit); }
  }
  /** The page and the orders, as the live app reads them after anything has changed. */
  async look(): Promise<void> {
    const [me] = await Promise.all([this.ask('GET', '/me', undefined, this.etag), this.ask('GET', '/orders')]);
    if (me.status === 200) { this.view = me.body!.view; this.etag = me.etag; if (!this.had.has(this.view!.tick)) this.had.set(this.view!.tick, Date.now()); }
  }
  async clock(): Promise<boolean> { const r = await this.ask('GET', '/clock'); if (!r.body?.week || r.body.week === this.week) return false; this.week = r.body.week; return true; }
  async round(): Promise<void> { if (await this.clock() || !this.view) await this.look(); }
  /** Coming back after a week was published, and how long the page took. */
  async arrives(published: number): Promise<number | null> {
    const at = performance.now();
    await this.round();
    const had = this.had.has(published);
    firstPages.push(had ? performance.now() - at : null);
    return had ? Date.now() : null;
  }
  async order(name: string, args: Json): Promise<void> { await this.ask('POST', '/orders', { name, args, clientId: randomUUID() }); await this.clock(); await this.look(); }
  /** Something to set, another one each time and another value, so that it is a change. */
  async setting(): Promise<void> {
    const n = this.n++, v = this.view, site = v?.me.facilities[n % Math.max(1, v.me.facilities.length)], product = v?.companies.find((c: Json) => c.id === v.me.company.id)?.products[0];
    const some: [string, Json][] = [['setAutoCredit', { cents: 1_000_00 * (n + 1) }]];
    if (site) some.push(['configure', { id: site.id, staffPct: 90 + (n % 20) }], ['configure', { id: site.id, maintFloor: 0.5 + (n % 5) / 10 }]);
    if (product) some.push(['setAskOffset', { product, offset: ((n % 9) - 4) / 100 }], ['setStockWeeks', { product, weeks: 1 + (n % 3) }]);
    await this.order(...some[(n + this.nr) % some.length]);
  }
  async trade(): Promise<void> {
    const list = (this.view?.securities.shares ?? []) as Json[], x = list[(this.nr + this.n) % Math.max(1, list.length)];
    if (x) { await this.ask('POST', '/preview', { preview: 'shareOrder', args: { key: x.company.id, n: 5, side: 'buy' } }); await this.order('buyShares', { key: x.company.id, n: 5 }); }
  }
  /** One visit: what came of the week, a few windows, some settings, a building now and then, and a trade or two. It is cut short at `until`, when the server is too slow for all of it. */
  async visit(think: number, until: number, here = false): Promise<void> {
    const late = async (): Promise<boolean> => { await sleep(think); return Date.now() > until; };
    if (!here) await this.round();
    const names = await this.ask('GET', '/catalog', undefined, this.catalogTag);
    if (names.etag) this.catalogTag = names.etag;
    const recipe = ['F18', 'M17', 'T9', 'F7'][this.nr % 4], city = this.nr % 3;
    const site = this.view?.me.facilities[0];
    if (await late()) return;
    await this.ask('POST', '/preview', { preview: 'build', args: { recipe, city } });
    if (this.nr % 5 === 0) await this.ask('POST', '/preview', { preview: 'buildList', args: {} }); // the heaviest: every kind of building
    if (await late()) return;
    if (site) await this.ask('POST', '/preview', { preview: 'expand', args: { id: site.id } });
    for (let i = 0; i < 3; i++) { if (await late()) return; await this.setting(); }
    if ((this.nr + this.week) % 10 === 0) await this.order('build', { recipe, city, tenure: 'rent' });
    for (let i = 0; i < 1 + (this.nr % 2); i++) { if (await late()) return; await this.trade(); }
  }
}

// --- the run -----------------------------------------------------------------------------------------
const name = `load_test_${Date.now()}`, admin = openPg(base, { max: 1 }), dir = mkdtempSync(join(tmpdir(), 'load-'));
const url = Object.assign(new URL(base), { pathname: `/${name}` }).href;
let server: ChildProcess | null = null, watch: NodeJS.Timeout | undefined, db: ReturnType<typeof openPg> | null = null;
const faults: string[] = [];
/** What both programs are started with. NODE_OPTIONS of this shell could set another limit on memory. */
const env = { PATH: process.env.PATH, HOME: process.env.HOME, DATABASE_URL: url, WORLD_ID: '1', SNAPSHOT_DIR: join(dir, 'snapshots'), ENGINE_SHA: 'load-test' }, limit = memory === null ? [] : [`--max-old-space-size=${memory}`];
const freePort = async (): Promise<number> => { const s = createServer().listen(0, '127.0.0.1'); await once(s, 'listening'); const { port } = s.address() as AddressInfo; s.close(); await once(s, 'close'); return port; };

interface Week { week: number; tickMs: number; engineMs: number; cutoffToPublishMs: number; lastPlayerSawItMs: number; /** With a page of the new week, within a minute and without giving up. */ playersWhoSawIt: number; applied: number; rejected: number; tickPeakMB: number; tickCpu: number; serverCpu: number | null; databaseCpu: number; databaseMB: number; snapshotKB: number; serverPeakMB: number | null }
/** Starts the tick job as the host does, before the cutoff, and waits for it to end. */
function tickJob(): { done: Promise<{ code: number | null; said: string; at: number; peakMB: number; cpu: number }> } {
  const p = spawn(process.execPath, [...limit, join(ROOT, 'src/server/tick/main.ts')], { env, cwd: ROOT });
  let said = '', at = 0, last = { cpu: 0, peakMB: 0 };
  const look = setInterval(() => { last = used(p.pid!) ?? last; }, 20);
  for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => { said += d; if (!at && /published|HELD/.test(said)) at = Date.now(); });
  return { done: new Promise((done) => p.on('close', (code) => { clearInterval(look); done({ code, said, at, ...last }); })) };
}

try {
  let from = Date.now();
  const world = grown(), companies = companiesOf(world).length, sites = companiesOf(world).reduce((a, c) => a + c.facilities.length, 0);
  log(`World of week ${world.tick}: ${companies} companies, ${players} of people, ${sites} buildings (made in ${round((Date.now() - from) / 1000)} s)`);
  await admin.query(`create database ${name}`);
  db = openPg(url, { max: 1 });
  await migrate(db);
  await createWorld(db, 1, world);
  await openFirstTick(db, 1, { cutoffAt: new Date(Date.now() + 3_600_000), resolvesAt: new Date(Date.now() + 3_700_000) });
  const accounts = await accountsForFounders(db, 1), sizeOf = async (): Promise<number> => Number((await db!.query<{ n: string }>('select pg_database_size(current_database()) as n'))[0].n);
  const [{ own }] = await db.query<{ own: number }>('select pg_backend_pid() as own'), parent = ((): number | null => { try { return Number(readFileSync(`/proc/${own}/stat`, 'utf8').split(') ').at(-1)!.split(' ')[1]); } catch { return null; } })();
  /** CPU of the whole database server: its main process, what has ended under it, and what runs under it now. */
  const databaseCpu = (): number => { if (!parent) return 0; let all = used(parent, true)?.cpu ?? 0; for (const pid of readFileSync(`/proc/${parent}/task/${parent}/children`, 'utf8').trim().split(/\s+/)) all += used(Number(pid))?.cpu ?? 0; return all; };

  const port = await freePort(), settings = { ...env, NODE_ENV: 'development', DEV_SIGN_IN: '1', HOST: '127.0.0.1', PORT: String(port), DB_CONNECTIONS: String(connections) };
  const child = server = f.server ? spawn('sh', ['-c', `exec ${f.server}`], { env: settings, cwd: ROOT }) : spawn(process.execPath, [...limit, join(ROOT, 'src/server/http/main.ts')], { env: settings, cwd: ROOT });
  let gone: string | null = null;
  child.stdout!.resume();
  child.stderr!.setEncoding('utf8').on('data', (d: string) => { faults.push(d.trim().slice(0, 2_000)); });
  child.on('exit', (code, signal) => { gone = `The server stopped by itself: ${signal ?? `exit code ${code}`}`; });
  const http = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    if (gone || i > 200) throw new Error(`${gone ?? 'The server does not start'}\n${faults.join('\n')}`);
    if (await fetch(`${http}/ready`).then((r) => r.ok, () => false)) break;
    await sleep(100);
  }
  const people = accounts.map((a, i) => new Player(http, a.id, i));
  let peakConnections = 0, peakBusy = 0, serverPeak = 0;
  watch = setInterval(() => {
    void db!.query<{ n: number; busy: number }>(`select count(*)::int as n, count(*) filter (where state <> 'idle')::int as busy from pg_stat_activity where datname = current_database() and pid <> pg_backend_pid()`)
      .then(([r]) => { peakConnections = Math.max(peakConnections, r.n); peakBusy = Math.max(peakBusy, r.busy); }, () => {});
  }, 100);

  log(`${players} players, ${weeks} weeks of ${seconds} s, ${connections} connections, heap of ${memory ?? 'any number of'} MB. This takes about ${Math.ceil((weeks * (seconds + 10)) / 60)} minutes`);
  const sizes = [await sizeOf()], all: Week[] = [], started = performance.now();
  for (let w = 0; w < weeks && !gone; w++) {
    const cpu = [used(child.pid!)?.cpu ?? 0, databaseCpu()], cutoff = Date.now() + seconds * 1000, week = world.tick + w + 1, seen: number[] = [];
    // The job waits for these times as it would for those of the real timetable. The week ends as soon as it is resolved, to see how long that takes.
    await db.query('update game.ticks set cutoff_at = $2, resolves_at = $3 where world_id = 1 and number = $1', [week, new Date(cutoff), new Date(cutoff + 1)]);
    phase = 'open';
    const job = tickJob(); // the real one starts a few minutes early too
    const playing = people.map(async (p, i) => {
      const spread = (arrive || seconds * 0.5) * 1000, coming = arrive > 0 && w > 0; // visits start over the first half of the week
      await sleep(w === 0 ? (spread * i) / players : spread * Math.random());
      if (coming) { phase = 'arriving'; await p.arrives(week - 1); }
      await p.visit((seconds * 1000) / 40, cutoff - 3_500, coming);
      while (Date.now() < cutoff - 3_500) { await sleep(Math.min(5_000, cutoff - 3_000 - Date.now())); if (Date.now() < cutoff - 3_500) await p.round(); }
      // The rush: one more change each in the last three seconds.
      await sleep(cutoff - 3_000 + Math.random() * 2_800 - Date.now());
      phase = 'rush';
      await p.setting();
      await sleep(cutoff + 300 + Math.random() * 1_000 - Date.now());
      if (arrive) return;
      phase = 'new week';
      // Nobody waits longer than a minute.
      while (!gone && Date.now() < cutoff + 60_000) { const at = performance.now(); await p.clock(); if (p.week > week) { if (!p.had.has(week)) await p.look(); firstPages.push(p.had.has(week) ? performance.now() - at : null); if (p.had.has(week)) seen.push(p.had.get(week)! - cutoff); return; } await sleep(2_000); }
      firstPages.push(null);
    });
    const ran = await job.done;
    await Promise.all(playing);
    const [t] = await db.query<{ status: string; engine: number; total: number }>('select status, engine_ms as engine, total_ms as total from game.ticks where world_id = 1 and number = $1', [week]);
    if (ran.code !== 0 || t.status !== 'published') { faults.push(`Week ${week}: ${t.status}, the job ended with ${ran.code}: ${ran.said.trim()}`); break; }
    const [o] = await db.query<{ applied: number; rejected: number }>(`select count(*) filter (where status = 'applied')::int as applied, count(*) filter (where status = 'rejected')::int as rejected from game.orders where for_tick = $1`, [week]);
    const mine = f.server ? null : used(child.pid!), snapshots = join(dir, 'snapshots/world-1'), newest = readdirSync(snapshots).sort().at(-1)!;
    serverPeak = Math.max(serverPeak, mine?.peakMB ?? 0);
    sizes.push(await sizeOf());
    all.push({
      week, tickMs: t.total, engineMs: t.engine, cutoffToPublishMs: ran.at - cutoff, lastPlayerSawItMs: seen.length ? Math.max(...seen) : -1, playersWhoSawIt: seen.length, ...o, tickPeakMB: round(ran.peakMB), tickCpu: round(ran.cpu, 1),
      serverCpu: mine && round(mine.cpu - cpu[0], 1), databaseCpu: round(databaseCpu() - cpu[1], 1), databaseMB: round(sizes.at(-1)! / MB, 1), snapshotKB: round(statSync(join(snapshots, newest)).size / 1024), serverPeakMB: mine && round(serverPeak),
    });
    const x = all.at(-1)!;
    log(`Week ${week}: resolved in ${x.tickMs} ms (engine ${x.engineMs}), published ${x.cutoffToPublishMs} ms after the cutoff, ${x.playersWhoSawIt} players had their new page, the last after ${round(x.lastPlayerSawItMs)} ms; ${x.applied} orders applied, ${x.rejected} rejected; CPU s: server ${x.serverCpu ?? 'not measured'}, database ${x.databaseCpu}, job ${x.tickCpu}; server at most ${x.serverPeakMB ?? '?'} MB; database ${x.databaseMB} MB`);
  }
  if (gone) faults.push(gone);
  const took = (performance.now() - started) / 1000;
  clearInterval(watch);

  const bySecond = new Map<number, number>(), errors: Record<string, number> = {};
  for (const h of hits) { const s = Math.floor((h.at + h.ms) / 1000); bySecond.set(s, (bySecond.get(s) ?? 0) + 1); if (h.status !== 200 && h.status !== 304) { const key = `${h.route}: ${h.status || 'none'} ${h.code}`; errors[key] = (errors[key] ?? 0) + 1; } }
  const line = (of: Hit[]) => { const ms = of.map((h) => h.ms).sort((a, b) => a - b); return { requests: of.length, p50: round(part(ms, 0.5)), p95: round(part(ms, 0.95)), p99: round(part(ms, 0.99)), slowest: round(ms.at(-1) ?? 0), largestKB: round(of.reduce((a, h) => Math.max(a, h.bytes), 0) / 1024, 1) }; };
  const group = (key: (h: Hit) => string) => Object.fromEntries([...new Set(hits.map(key))].sort().map((k) => [k, line(hits.filter((h) => key(h) === k))]));
  const tables = Object.fromEntries((await db.query<{ t: string; n: string }>(`select relname as t, pg_total_relation_size(c.oid) as n from pg_class c join pg_namespace s on s.oid = c.relnamespace where relkind = 'r' and nspname = 'game' order by 2 desc`)).map((r) => [r.t, `${round(Number(r.n) / MB, 2)} MB`]));
  const me = hits.filter((h) => h.route === 'GET /me' && h.status === 200).map((h) => h.bytes).sort((a, b) => a - b);
  const wire = hits.filter((h) => h.route === 'GET /me' && h.status === 200).map((h) => h.wire).sort((a, b) => a - b);
  const came = firstPages.filter((x) => x !== null).sort((a, b) => a - b), firstPage = { players: firstPages.length, gaveUp: firstPages.length - came.length, p50: round(part(came, 0.5)), p95: round(part(came, 0.95)), p99: round(part(came, 0.99)), slowest: round(came.at(-1) ?? 0) };
  const result = {
    players, weeks: all.length, seconds, connections, memory, mature, arrive, firstPage, node: process.version, cpu: `${cpus().length} x ${cpus()[0]?.model}`, commit: ((): string => { try { return execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return 'unknown'; } })(),
    world: { companies, buildings: sites },
    requests: hits.length, perSecond: { mean: round(hits.length / took, 1), peak: Math.max(0, ...bySecond.values()) },
    meKB: { median: round(part(me, 0.5) / 1024), largest: round((me.at(-1) ?? 0) / 1024), packed: round(part(wire, 0.5) / 1024) },
    peakConnections, peakBusyConnections: peakBusy, serverPeakMB: f.server ? null : round(serverPeak), databaseGrowthMBPerWeek: round((sizes.at(-1)! - sizes[0]) / MB / Math.max(1, sizes.length - 1), 2),
    byRoute: group((h) => h.route), byPhase: group((h) => h.phase), errors, faults, tables, byWeek: all,
  };
  if (f.out) writeFileSync(f.out, JSON.stringify(result, null, 1));
  log(`\n${result.requests} requests, ${result.perSecond.mean} a second on average, ${result.perSecond.peak} in the busiest. /me ${result.meKB.median} KB, at most ${result.meKB.largest}; ${result.meKB.packed} KB over the line`);
  console.table(result.byRoute); console.table(result.byPhase);
  log(`Connections at most ${peakConnections} (${peakBusy} at work), besides the one that counts them. Server memory at most ${result.serverPeakMB ?? '?'} MB, tick job ${Math.max(0, ...all.map((x) => x.tickPeakMB))} MB. Database ${round(sizes[0] / MB, 1)} to ${round(sizes.at(-1)! / MB, 1)} MB, ${result.databaseGrowthMBPerWeek} MB a week`);
  log('First page of a new week, in ms:', firstPage);
  log('Largest tables:', tables);
  log('Refused or failed:', errors);
  if (faults.length) { log(`\n${faults.length} faults:\n${[...new Set(faults)].slice(0, 20).join('\n')}`); process.exitCode = 1; }
} finally {
  clearInterval(watch);
  if (server && server.exitCode === null && server.signalCode === null) { const over = once(server, 'exit'); server.kill('SIGTERM'); await Promise.race([over, sleep(15_000).then(() => server!.kill('SIGKILL'))]); }
  await db?.close();
  await admin.query(`drop database if exists ${name} with (force)`).catch((e: Error) => console.error(`${name} is still there: ${e.message}`));
  await admin.close();
  rmSync(dir, { recursive: true, force: true });
}
