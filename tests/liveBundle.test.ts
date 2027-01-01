/** The live app carries no engine, no tuning and no server: what is in the download can be read by anybody. */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';
import type { Rolldown } from 'vite';
import { describe, expect, it, vi } from 'vitest';
import { ONLY } from '../src/live/sample/client.ts';
import type { World } from '../src/live/sample/client.ts';
import { noEngine, offLimits } from '../vite.live.config.ts';

const ROOT = fileURLToPath(new URL('..', import.meta.url)), read = (path: string): string => readFileSync(ROOT + path, 'utf8');
/** Names and sentences that stand in one file only and would survive being made small. */
const TELLTALES: [file: string, text: string][] = [
  ['src/data/constants.ts', 'corpTaxRate'], ['src/data/constants.ts', 'rivalCloses'], ['src/data/constants.ts', 'sourceNowPremium'], ['src/data/constants.ts', 'overdraftSpread'],
  ['src/data/constants.ts', 'assetTurnover'], ['src/data/constants.ts', 'aiTargetReturn'], ['src/data/finance.ts', 'poolSavingsShare'], ['src/data/finance.ts', 'premiumAppetite'],
  ['src/data/finance.ts', 'heldBondShare'], ['src/data/finance.ts', 'capMultipleMax'], ['src/data/labor.ts', 'hoursPerUnit'], ['src/engine/survey.ts', 'A survey is under way'],
];

/** What only the preview with sample data holds: its tag, its refusal, its company. */
const SAMPLE = ['SAMPLE DATA', ONLY, (JSON.parse(read('src/live/sample/data/world.json')) as World).me.view.me.company.name];
/** The files of a build. */
async function made(mode?: string): Promise<string[]> {
  vi.stubEnv('NODE_ENV', 'production');
  const out = await build({ root: ROOT, mode, configFile: ROOT + 'vite.live.config.ts', logLevel: 'error', build: { write: false } }).finally(() => vi.unstubAllEnvs());
  return (out as Rolldown.RolldownOutput).output.map((f) => (f.type === 'chunk' ? f.code : String(f.source)));
}

describe('the live build', () => {
  it('holds nothing of the engine or its tuning', async () => {
    const text = (await made()).join('\n');
    expect(text).toContain('orders close in');
    for (const tale of SAMPLE) expect(text, tale).not.toContain(tale);
    for (const [file, tale] of TELLTALES) {
      expect(read(file), `${tale} is no longer in ${file}: pick another`).toContain(tale);
      expect(text, tale).not.toContain(tale);
    }
    // A table of bare numbers has no names to look for, so two of its lines stand in for it.
    const [, a, b] = /\bC2: (-?[\d.]+),\s+C3: (-?[\d.]+)/.exec(read('src/data/rivalReturns.ts'))!, small = (x: string): string => x.replace(/^(-?)0\./, '$10?\\.');
    expect(text).not.toMatch(new RegExp(`C2:\\s*${small(a)},\\s*C3:\\s*${small(b)}`));
  });

  it('is another one with the sample data, a single page that holds nothing of the engine either', async () => {
    const files = await made('sample');
    expect(files).toHaveLength(1);
    for (const tale of SAMPLE) expect(files[0].includes(tale), tale).toBe(true);
    // Some of these names are also those of figures that a player is sent.
    const served = ['world', 'statements', 'previews'].map((name) => read(`src/live/sample/data/${name}.json`)).join(), absent = TELLTALES.filter(([, tale]) => !served.includes(tale));
    for (const [, tale] of absent) expect(files[0].includes(tale), tale).toBe(false);
  });

  it('stops at a file of the engine, its tuning, the server or the database', async () => {
    for (const path of ['src/engine/index.ts', 'src/data/recipes.ts', 'src/server/views/index.ts', 'src/db/orders.ts', 'src/ops/record.ts']) {
      expect(offLimits(ROOT + path)).toBe(path.split('/').slice(0, 2).join('/') + '/');
      expect(offLimits(`/@fs${ROOT}${path}?v=1`)).not.toBeNull();
    }
    for (const path of ['src/live/App.tsx', 'src/app/app.css', 'src/shared/api.ts', 'node_modules/x/src/engine/index.js', 'src/database.ts']) expect(offLimits(ROOT + path)).toBeNull();
    const entry = 'virtual:entry', page = { name: 'entry', resolveId: (id: string) => (id === entry ? id : null), load: (id: string) => (id === entry ? `import { dateOf } from ${JSON.stringify(ROOT + 'src/engine/index.ts')}; console.log(dateOf(1));` : null) };
    await expect(build({ root: ROOT, configFile: false, logLevel: 'silent', plugins: [noEngine(), page], build: { write: false, rollupOptions: { input: entry } } })).rejects.toThrow(/may not load anything from src\/engine/);
  });
});
