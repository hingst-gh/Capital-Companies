/** OPS > TEAM, drawn for both apps from one and the same company, and what the server sends for it. */
import { createElement } from 'react';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeAll, describe, expect, it } from 'vitest';
import { Team as SandboxTeam } from '../src/app/Team.tsx';
import { EXEC, EXEC_ROLES } from '../src/data/executives.ts';
import * as E from '../src/engine/index.ts';
import type { GameState } from '../src/engine/index.ts';
import { setCatalog } from '../src/live/catalog.ts';
import { orderText } from '../src/live/orders.ts';
import { pct, usd } from '../src/live/format.ts';
import { Ops } from '../src/live/screens/Ops.tsx';
import type { Catalog, PlayerView } from '../src/live/types.ts';
import { ORDER_TYPES } from '../src/server/orders/registry.ts';
import { PREVIEWS, runPreview } from '../src/server/previews.ts';
import { catalogOf } from '../src/server/catalog.ts';
import { playerView } from '../src/server/views/index.ts';
import { EFFECT, LOOKS_AFTER, PlanLines, roomOf, roomText } from '../src/team/parts.tsx';
import { seat } from './executives.fixture.ts';

const plain = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;
const draw = (x: ReactNode): string => renderToStaticMarkup(x).replace(/<!-- -->/g, '').replace(/&#x27;/g, "'").replace(/&amp;/g, '&').replace(/<[^>]*>/g, '|').replace(/\|+/g, '|');
const seen = (g: GameState): PlayerView => plain(playerView(g)) as unknown as PlayerView;
let s: GameState;
beforeAll(() => {
  setCatalog(plain(catalogOf(E.worldOf(E.newGame(1)))) as unknown as Catalog);
  s = E.newGame(3, { personalCash: 100_000_000_00, injection: 30_000_000_00 });
  for (const id of ['F18', 'M17', 'M13'] as const) expect(E.build(s, id, 0)).toBeNull();
  for (const f of s.facilities) if (f.machines) expect(E.setMachineWant(s, f.id, E.normalMachines(f.recipe, f.level))).toBeNull();
  E.advance(s, 8);
  seat(s, 'CPO', 4); seat(s, 'CFO', 2);
}, 60_000);

describe('the six seats', () => {
  it('look the same in both apps, with a clerk where nobody is hired', () => {
    const live = draw(createElement(Ops, { v: seen(s), start: 'TEAM' })), sandbox = draw(createElement(SandboxTeam, { s, act: () => {} }));
    for (const text of [live, sandbox]) {
      for (const role of EXEC_ROLES) expect(text).toContain(`|${role}|${LOOKS_AFTER[role]}|`);
      expect(text.match(/\|clerk\|/g)).toHaveLength(4);
      expect(text).not.toMatch(/NaN|undefined|null|Infinity/);
    }
    expect(live).toContain(sandbox.replace(/^\|/, '').replace(/\|$/, ''));
  });
  it('open a window that says what the seat changes', () => {
    for (const role of EXEC_ROLES) {
      const text = draw(createElement(Ops, { v: seen(s), start: 'TEAM', chosen: role }));
      expect(text).toContain(EXEC.titles[role]);
      for (const id of Object.keys(EXEC.effects[role]) as (keyof typeof EFFECT)[]) expect(text).toContain(EFFECT[id].text);
      expect(text).not.toMatch(/NaN|undefined|null|Infinity/);
    }
  });
});

describe('what the server says', () => {
  const ask = (g: GameState, role: string, level: number) => plain(runPreview(PREVIEWS.executive, E.cloneWorld(g), { role, level })) as unknown as E.ExecPreview;
  it('tells what a raise does, and the order then does exactly that', () => {
    const t = E.cloneWorld(s), p = ask(t, 'COO', 1);
    expect(p).toMatchObject({ refusal: null, cost: EXEC.feeBase, payBefore: E.execPayroll(t) });
    expect(E.setExecLevel(t, 'COO', 1)).toBeNull();
    const c = E.complexity(t);
    expect([p.cashAfter, p.payAfter]).toEqual([t.ledger.cash, E.execPayroll(t)]);
    expect(p.capAfter).toBeCloseTo(c.cap, 1);
    expect(p.capAfter).toBeGreaterThan(p.capBefore);
  });
  it('tells what it would change also where it is refused, and nothing for a level that cannot be reached', () => {
    const t = E.cloneWorld(s);
    E.post(t.ledger, { sga: t.ledger.cash - 100_00, cash: 100_00 - t.ledger.cash }, t.cf, 'operating');
    const p = ask(t, 'CHRO', 1);
    expect(p.refusal).toMatch(/short/);
    expect(p.capAfter).toBeGreaterThan(p.capBefore);
    expect(ask(t, 'CPO', 9)).toMatchObject({ refusal: expect.stringMatching(/one level at a time/), cost: 0 });
    expect(ask(t, 'CPO', 3)).toMatchObject({ refusal: null, cashAfter: 100_00 - E.severanceFor(t, 'CPO', 3) });
    expect(E.assertSound(t)).toBeUndefined();
  });
  it('tells the room a level adds, what a week saves for sure, and whether the room there is gets used', () => {
    const show = { usd, money: usd, pct }, t = E.cloneWorld(s), p = ask(t, 'COO', 1), room = roomOf(p)!;
    expect(room.change).toBeCloseTo(p.capAfter - p.capBefore, 9);
    expect(room.net).toBe(p.adminBefore - p.adminAfter - (p.payAfter - p.payBefore));
    // A chief who leaves the cap alone has no such lines, as what they improve is not in it.
    expect(roomOf(ask(t, 'CFO', 3))).toBeNull();
    const drawn = (x: typeof p, up = true) => draw(createElement(PlanLines, { plan: x, up, show, line: (label: string, value: ReactNode) => createElement('p', { key: label }, `${label}: `, value) }));
    expect(drawn(p)).toContain('Room it adds: +');
    expect(drawn(ask(t, 'CFO', 3))).not.toMatch(/Room|less pay/);
    const at = (load: number, pay: number) => ({ ...p, load, capBefore: 40, capAfter: 44, adminBefore: 1000_00, adminAfter: 900_00, payBefore: 0, payAfter: pay });
    expect(roomText(at(20, 50_00), true, show)).toBe('The company uses 50% of its cap now: 20.0 is free.');
    expect(roomText(at(20, 150_00), true, show)).toMatch(/costs \$50 a week more in pay than it saves in overhead\. The room is worth that only if the company grows into it\.$/);
    expect(roomText(at(43, 50_00), true, show)).toBe('The company is 3.0 over its cap now.');
    expect(roomText({ ...at(39, 0), capAfter: 36 }, false, show)).toMatch(/One level less leaves it 3\.0 over\.$/);
  });
  it('gives the seats to their own company alone', () => {
    const v = playerView(s), others = JSON.stringify({ ...v, me: null });
    expect(v.me.execs.seats.map((r) => r.level)).toEqual([0, 0, 4, 0, 2, 0]);
    expect(others).not.toMatch(/inForce|raisedAt|execs|reliefBp/);
  });
  it('a takeover offer has no rate that the finance chiefs moved outside of the buyer\'s own preview', () => {
    expect(JSON.stringify(playerView(s))).not.toMatch(/premiumRate/);
  });
  it('has the order in words', () => {
    expect(ORDER_TYPES.setExecLevel).toBeDefined();
    const say = (level: number): string => orderText('setExecLevel', { role: 'COO', level }, seen(s));
    expect([say(3), say(0)]).toEqual(['Bring the COO to level 3', 'Let the COO go']);
  });
});
