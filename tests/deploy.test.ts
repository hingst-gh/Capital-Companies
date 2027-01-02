/** The container file takes exactly what the server needs: a new folder that the server imports has to be named there too, or it only fails once it runs. */
import { spawn } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { openDb } from '../src/db/client.ts';
import { migrate, shippedMigrations } from '../src/db/migrate.ts';
import { GAME_PAGE } from '../src/server/http/gamePage.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), read = (f: string): string => readFileSync(resolve(ROOT, f), 'utf8');
const ENTRIES = ['src/server/http/main.ts', 'src/server/tick/main.ts', 'src/server/operator/main.ts', 'scripts/db-migrate.ts'];
/** Every file that running these loads, and the packages. Imports of types alone load nothing. */
function loads(entries: string[]): { files: string[]; packages: string[] } {
  const files = new Set<string>(), packages = new Set<string>(), go = (f: string): void => {
    if (files.has(f)) return;
    files.add(f);
    for (const [, one, two, three] of read(f).matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?'([^']+)'|import\('([^']+)'\)|^@import '([^']+)'/gm)) {
      const path = one ?? two ?? three;
      if (path.startsWith('.')) go(relative(ROOT, resolve(ROOT, dirname(f), path)));
      else if (!path.startsWith('node:')) packages.add(path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/'));
    }
  };
  entries.forEach(go);
  return { files: [...files], packages: [...packages] };
}

describe('the container', () => {
  /** The stages by name. The last one, which has none, is the image; of the others only what it copies gets into it. */
  const stages = new Map(read('Dockerfile').split(/^(?=FROM )/m).slice(1).map((s) => [/^FROM \S+(?: AS (\w+))?/.exec(s)![1] ?? 'image', s]));
  const copies = (stage: string): string[] => [...stages.get(stage)!.matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap(([, from]) => from.split(' '));
  const copied = copies('image'), sent = read('.dockerignore').split('\n').filter((l) => l.startsWith('!')).map((l) => l.slice(1));
  const holds = (list: string[], f: string): boolean => list.some((p) => f === p || f.startsWith(`${p}/`));
  it('has every file that the server, the tick job, the migrations and the operator load', () => {
    const { files } = loads(ENTRIES);
    expect(files.length).toBeGreaterThan(80);
    expect(files.filter((f) => !holds(copied, f) || !holds(sent, f))).toEqual([]);
    for (const f of copied) expect(existsSync(resolve(ROOT, f)), f).toBe(true);
  });
  it('needs no package that is only there for development', () => {
    const { dependencies } = JSON.parse(read('package.json')) as { dependencies: Record<string, string> };
    expect(loads(ENTRIES).packages.filter((p) => !(p in dependencies))).toEqual(['@electric-sql/pglite']); // asked for by `pglite:` addresses only
  });
  it('builds the page in a stage of its own, which has all the page loads and no part of the server', () => {
    expect([...stages.keys()]).toEqual(['packages', 'page', 'image']);
    const { files } = loads(['src/live/main.tsx']), page = copies('page');
    expect(files.length).toBeGreaterThan(80);
    expect([...files, 'live.html', 'vite.live.config.ts', 'tsconfig.json'].filter((f) => !holds(page, f) || !holds(sent, f))).toEqual([]);
    for (const f of page) expect(existsSync(resolve(ROOT, f)), f).toBe(true);
    expect(page.filter((f) => /^src\/(engine|data|server|db|ops)\b/.test(f))).toEqual([]);
    expect(stages.get('page')).toMatch(/^RUN VITE_API=\/ npm run build:live$/m);
  });
  it('has the finished page and nothing else of that stage', () => {
    expect(stages.get('image')!.match(/^COPY --from.*$/gm)).toEqual(['COPY --from=packages /app/node_modules ./node_modules', 'COPY --from=page /app/dist-live/live.html ./dist-live/live.html']);
    expect(stages.get('image')).not.toMatch(/--mount|^ADD /m);
    expect(relative(ROOT, GAME_PAGE)).toBe('dist-live/live.html'); // where the server looks
    expect(stages.get('packages')).toContain('npm ci --omit=dev ');
  });
  it('has no browser app in it and nothing that is secret', () => {
    for (const f of ['src/app/main.tsx', 'src/live/main.tsx', 'src/help/HelpLayer.tsx', 'live.html', 'vite.live.config.ts', 'tests/http.test.ts', '.env', '.env.example', '.git/config']) expect([f, holds(copied, f)]).toEqual([f, false]);
    for (const f of ['src/app/main.tsx', 'tests/http.test.ts', 'dist-live/live.html', '.env', '.env.example', '.git/config']) expect([f, holds(sent, f)]).toEqual([f, false]);
    expect(read('.dockerignore').split('\n').filter((l) => l && !l.startsWith('#'))[0]).toBe('*');
    expect(read('Dockerfile')).toMatch(/^USER node$/m);
  });
});

describe('the server when it starts', () => {
  const start = (DATABASE_URL: string): Promise<[number | null, string]> => new Promise((done) => {
    const p = spawn(process.execPath, [resolve(ROOT, 'src/server/http/main.ts')], { env: { ...process.env, NODE_ENV: 'test', DATABASE_URL, DEV_SIGN_IN: '1', HOST: 'localhost', PORT: '8799', ALLOWED_ORIGIN: 'http://localhost:5173' } });
    let said = '';
    for (const s of [p.stdout, p.stderr]) s.setEncoding('utf8').on('data', (d: string) => { said += d; });
    p.on('close', (code) => done([code, said.trim()]));
  });
  it('refuses a database that is behind it or ahead of it, and goes on with one that fits', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'start-')), url = `pglite:${join(dir, 'db')}`, old = join(dir, 'old'), all = shippedMigrations();
    const at = async (work: (db: Awaited<ReturnType<typeof openDb>>) => Promise<unknown>): Promise<void> => { const db = await openDb(url); try { await work(db); } finally { await db.close(); } };
    try {
      mkdirSync(old);
      for (const f of all.slice(0, 8)) copyFileSync(resolve(ROOT, 'src/db/migrations', f), join(old, f));
      await at((db) => migrate(db, old));
      expect(await start(url)).toEqual([1, `The database is not up to date: ${all.slice(8).join(', ')} has not run. Run: npm run db:migrate`]);
      await at((db) => migrate(db));
      expect(await start(url)).toEqual([1, 'There is no world 1. Make one: npm run tick -- --new --now']); // past the check, to the next one
      await at((db) => db.query(`insert into public.schema_migrations (name, sha256) values ('999_later.sql', 'x')`));
      expect(await start(url)).toEqual([1, 'The database is newer than this version of the game, which does not know 999_later.sql. Start the version that came with it']);
    } finally { rmSync(dir, { recursive: true }); }
  }, 120_000);
});
