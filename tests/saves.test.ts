/** Saved games carry a numbered shape. The v0 fixtures were written by the game as it was before the number existed, v2 by the last version with ore stocks and single surveys. They must stay as they are. */
import { readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BACKUP_KEY, SAVE_KEY, openGame } from '../src/app/device.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';

const DIR = new URL('./fixtures/saves/', import.meta.url), FILES = readdirSync(DIR);
const textOf = (file: string): string => gunzipSync(readFileSync(new URL(file, DIR))).toString();
const read = (file: string): GameState => JSON.parse(textOf(file)) as GameState;
const packed = (s: GameState): string => JSON.stringify(E.packState(s));

function sound(s: GameState): void {
  for (const c of E.companiesOf(s)) E.assertBalanced(c.ledger);
  E.assertCapitalConserved(s);
  expect(E.findBadNumbers(s)).toEqual([]);
}

describe('numbered saves', () => {
  it('has saves from before the number', () => {
    expect(FILES).toEqual(['v0-before-land.json.gz', 'v0-fresh.json.gz', 'v0-week-60.json.gz', 'v2-surveys.json.gz']);
    for (const file of FILES) expect(read(file).schema).toBe(file.startsWith('v0') ? undefined : 2);
    const old = read('v0-before-land.json.gz');
    expect(old.rivals).toBeUndefined();
    expect(old.capital).toBeUndefined();
    expect(old.facilities.length).toBeGreaterThan(0);
    expect(old.facilities.every((f) => !f.land)).toBe(true);
  });

  it.each(FILES)('brings %s up to date, and it plays on', (file) => {
    const s = E.upgradeSave(read(file)), from = s.tick;
    expect(s.schema).toBe(E.SAVE_SCHEMA);
    sound(s);
    E.advance(s, 50);
    expect(s.tick).toBe(from + 50);
    sound(s);
  }, 120_000);

  it.each(FILES)('keeps %s the same through saving and loading again', (file) => {
    const s = E.upgradeSave(read(file)), text = packed(s), again = E.upgradeSave(JSON.parse(text) as GameState);
    expect(packed(again)).toBe(text);
    expect(E.exportSave(E.importSave(E.exportSave(s)) as GameState)).toBe(E.exportSave(s));
    // The realm data that computer-run companies share comes back without an upgrade to do it.
    for (const r of again.rivals!) { expect(r.cities).toBe(again.cities); expect(r.capital).toBe(again.capital); }
    E.advance(s, 3); E.advance(again, 3);
    expect(packed(again)).toBe(packed(s));
  }, 120_000);

  it('turns the surveys and ore of a save numbered 2 into a round that waits for its review', () => {
    type Old = { surveys: { expires?: number; ticksLeft: number }[]; cities: { ore: Record<string, { left: number }> }[]; ledger: Record<string, number> };
    const was = read('v2-surveys.json.gz') as unknown as Old, s = E.upgradeSave(read('v2-surveys.json.gz')), cash = s.ledger.cash;
    expect(was.surveys.map((x) => [x.ticksLeft, x.expires !== undefined])).toEqual([[0, true], [3, false]]);
    expect(was.cities.every((c) => Object.keys(c.ore).length > 0)).toBe(true);
    expect(was.ledger.surveys).toBeUndefined();
    sound(s);
    expect([cash, s.ledger.sga, s.ledger.surveys]).toEqual([was.ledger.cash, was.ledger.sga, 0]);
    for (const c of s.cities!) expect('ore' in c).toBe(false);
    for (const id of E.ORES) expect(E.averageFind(s, id)).toBe(1);
    // The land claimed before keeps its find. The offer and the search under way are one round.
    expect(s.plots![0].find).toMatchObject({ recipe: 'F1', grade: expect.any(Number) });
    expect(s.surveys!.map((x) => x.fee)).toEqual([0, 0]);
    expect(E.surveyLand(s, 0, 'F1')).toMatch(/under way/);
    for (let i = 0; i < 10; i++) { E.advance(s, 1); sound(s); }
    // Later than the offer would have lapsed, both are still there.
    E.advance(s, 10);
    const [a, b] = E.surveyFinds(s);
    expect([a.recipe, b.recipe]).toEqual(['M1', 'E1']);
    expect(E.reviewSurvey(s, [{ id: a.id, tenure: 'buy' }])).toBeNull();
    expect(s.listed!.map((x) => x.recipe)).toEqual(['E1']);
    expect(E.surveyLand(s, 0, 'F1', 3)).toBeNull();
    sound(s);
  }, 60_000);

  it('gives a new game the current number', () => {
    expect(E.newGame(1).schema).toBe(E.SAVE_SCHEMA);
  });

  it('refuses a save from a newer version, and leaves it as it was', () => {
    const s = E.newGame(1);
    s.schema = E.SAVE_SCHEMA + 1;
    const text = packed(s);
    expect(() => E.upgradeSave(s)).toThrow(/newer version/);
    expect(packed(s)).toBe(text);
    expect(E.importSave(E.exportSave(s))).toMatch(/newer version/);
    // Even when its shape is one this version cannot read.
    expect(E.importSave(JSON.stringify({ game: 'capital-companies', format: 1, state: { schema: E.SAVE_SCHEMA + 1, companies: [] } }))).toMatch(/newer version/);
  });

  it.each([-1, 0.5, '1', null])('refuses a save numbered %s', (schema) => {
    const s = E.newGame(1);
    (s as { schema: unknown }).schema = schema;
    expect(() => E.upgradeSave(s)).toThrow(/damaged/);
    expect(E.importSave(E.exportSave(s))).toMatch(/damaged/);
  });
});

describe('the save on the device', () => {
  afterEach(() => { vi.unstubAllGlobals(); });
  /** A device holding `save`; `full` is one with no room for anything more. */
  const device = (save?: string, full = false): Map<string, string> => {
    const kept = new Map<string, string>(save === undefined ? [] : [[SAVE_KEY, save]]);
    vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, v: string) => { if (full) throw new Error('QuotaExceededError'); kept.set(key, v); } });
    return kept;
  };

  it('keeps the old save, letter for letter, when it upgrades one', () => {
    const text = textOf('v0-fresh.json.gz'), kept = device(text), r = openGame(null);
    expect(r.game?.schema).toBe(E.SAVE_SCHEMA);
    expect(r.notice).toBeUndefined();
    expect(kept.get(BACKUP_KEY)).toBe(text);
    expect(kept.get(SAVE_KEY)).toBe(text);
    // The next visit finds a current save, and the backup stays the old one.
    kept.set(SAVE_KEY, packed(r.game!));
    expect(openGame(null).game?.schema).toBe(E.SAVE_SCHEMA);
    expect(kept.get(BACKUP_KEY)).toBe(text);
  });

  it('keeps it too when a game restored by the page would replace it', () => {
    const text = textOf('v0-fresh.json.gz'), kept = device(text), restored = E.newGame(7);
    expect(openGame(restored).game).toBe(restored);
    expect(kept.get(BACKUP_KEY)).toBe(text);
  });

  it('says so when there is no room for the backup', () => {
    device(textOf('v0-fresh.json.gz'), true);
    const r = openGame(null);
    expect(r.game?.schema).toBe(E.SAVE_SCHEMA);
    expect(r.notice).toMatch(/backup/);
  });

  it('opens nothing over a newer or damaged save', () => {
    const s = E.newGame(1);
    s.schema = E.SAVE_SCHEMA + 1;
    for (const [save, why] of [[packed(s), /newer version/], ['{"tick":3}', /damaged/]] as const) {
      const kept = device(save), r = openGame(null);
      expect(r.game).toBeNull();
      expect(r.refused).toMatch(why);
      expect(kept.get(SAVE_KEY)).toBe(save);
    }
    device(packed(s));
    expect(openGame(E.newGame(7)).refused).toMatch(/newer version/);
  });

  it('starts empty without a save or without storage', () => {
    device();
    expect(openGame(null)).toEqual({ game: null });
    vi.unstubAllGlobals();
    vi.stubGlobal('localStorage', undefined);
    expect(openGame(null)).toEqual({ game: null });
  });
});
