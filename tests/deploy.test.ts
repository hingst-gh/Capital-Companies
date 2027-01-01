/** The container file takes exactly what the server needs: a new folder that the server imports has to be named there too, or it only fails once it runs. */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), read = (f: string): string => readFileSync(resolve(ROOT, f), 'utf8');
const ENTRIES = ['src/server/http/main.ts', 'src/server/tick/main.ts', 'src/server/operator/main.ts', 'scripts/db-migrate.ts'];
/** Every file that running these loads, and the packages. Imports of types alone load nothing. */
function loads(entries: string[]): { files: string[]; packages: string[] } {
  const files = new Set<string>(), packages = new Set<string>(), go = (f: string): void => {
    if (files.has(f)) return;
    files.add(f);
    for (const [, one, two] of read(f).matchAll(/^(?:import|export)\s+(?!type\b)(?:[^;'"]*?\sfrom\s+)?'([^']+)'|import\('([^']+)'\)/gm)) {
      const path = one ?? two;
      if (path.startsWith('.')) go(relative(ROOT, resolve(ROOT, dirname(f), path)));
      else if (!path.startsWith('node:')) packages.add(path.split('/').slice(0, path.startsWith('@') ? 2 : 1).join('/'));
    }
  };
  entries.forEach(go);
  return { files: [...files], packages: [...packages] };
}

describe('the container', () => {
  const copied = [...read('Dockerfile').matchAll(/^COPY (?!--from)(.+) \S+$/gm)].flatMap(([, from]) => from.split(' ')), sent = read('.dockerignore').split('\n').filter((l) => l.startsWith('!')).map((l) => l.slice(1));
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
  it('has no browser app in it and nothing that is secret', () => {
    for (const f of ['src/app/main.tsx', 'src/live/main.tsx', 'tests/http.test.ts', '.env', '.env.example', '.git/config']) expect([f, holds(copied, f), holds(sent, f)]).toEqual([f, false, false]);
    expect(read('.dockerignore').split('\n').filter((l) => l && !l.startsWith('#'))[0]).toBe('*');
    expect(read('Dockerfile')).toMatch(/^USER node$/m);
  });
});
