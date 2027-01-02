/**
 * Runs the server on this machine: `npm run server`. Settings come from the environment, or from a file `.env` (see `.env.example`).
 * The database must hold a world already: `npm run tick -- --new --now` makes one.
 *
 * DATABASE_URL can name a Postgres or `pglite:<folder>`, as for the tick job. Only one process at a time may open such a folder, so to
 * have weeks go by while the server runs, use a Postgres.
 */
import type { Server } from 'node:http';
import { serve } from '@hono/node-server';
import { getConnInfo } from '@hono/node-server/conninfo';
import { linkedAccounts } from '../../db/accounts.ts';
import { openDb } from '../../db/client.ts';
import { migrationRefusal } from '../../db/migrate.ts';
import { clientAddress } from './address.ts';
import { createApp } from './app.ts';
import { DEV_HEADER, signInFrom } from './auth.ts';
import { readConfig } from './config.ts';
import { readGamePage } from './gamePage.ts';
import { stopServer } from './stop.ts';

const fail = (why: string): never => { console.error(why); process.exit(1); };
const settings = (() => { try { const config = readConfig(process.env); return { config, signIn: signInFrom(process.env), gamePage: config.serveGame ? readGamePage() : null }; } catch (e) { return fail((e as Error).message); } })();
const { config: { databaseUrl, worldId, host, port, trustedProxies, allowedOrigin, connections }, signIn, gamePage } = settings;

const db = await openDb(databaseUrl, { max: connections });
try {
  const refused = await migrationRefusal(db);
  if (refused) throw new Error(refused);
  const [world] = await db.query('select 1 from game.worlds where id = $1', [worldId]);
  if (!world) throw new Error(`There is no world ${worldId}. Make one: npm run tick -- --new --now`);
  if (signIn.development) {
    const accounts = await linkedAccounts(db, worldId);
    for (const a of accounts) console.log(`Development sign-in for company "${a.companyId}": ${DEV_HEADER}: ${a.id}`);
    if (!accounts.length) console.log(`Nobody plays this world yet. Make up a UUID, send it as the header ${DEV_HEADER}, and POST /dev/claim gives it the company`);
  }
} catch (e) { await db.close(); fail((e as Error).message); }

const app = createApp({ db, worldId, allowedOrigin, gamePage, ...signIn.connect(db, worldId), addressOf: (c) => clientAddress(getConnInfo(c).remote.address, c.req.header('x-forwarded-for'), trustedProxies) });
const server = serve({ fetch: app.fetch, hostname: host, port }, () => console.log(`Listening on http://${host}:${port}`));
server.on('error', (e: Error) => { void db.close().finally(() => fail(e.message)); });
for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => {
  void stopServer(server as Server).then((all) => {
    if (!all) console.error('Stopped with requests unfinished');
    const out = (): never => process.exit(0);
    setTimeout(out, 1_000); // a connection to the database that does not answer is left behind
    void db.close().then(out, out);
  });
});
