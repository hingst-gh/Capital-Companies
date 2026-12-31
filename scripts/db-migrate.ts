/** Brings the database in DATABASE_URL up to date. Usage: DATABASE_URL=... npm run db:migrate */
import { openDb } from '../src/db/client.ts';
import { migrate } from '../src/db/migrate.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Set DATABASE_URL to the database to bring up to date.'); process.exit(1); }
const db = await openDb(url, { max: 1 });
try {
  const ran = await migrate(db);
  console.log(ran.length ? `Ran ${ran.join(', ')}` : 'Already up to date');
} finally { await db.close(); }
