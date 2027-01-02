import { EXEC } from '../src/data/executives.ts';
import type { ExecRole } from '../src/data/executives.ts';
import type { GameState } from '../src/engine/index.ts';

/** Puts a seat at a level at once, past the fee and the daily limit, with its effects in force. */
export function seat(s: GameState, role: ExecRole, level: number): void { (s.execs ??= {})[role] = { level, raisedAt: -EXEC.raiseEvery, inForce: level }; }
