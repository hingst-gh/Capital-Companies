/**
 * Which companies an account plays. A new world has one of a person's that no account owns (`newGame`), and a copy put back can leave others with
 * nobody behind them (docs/operator-tools.md). The world itself does not know: `game.accounts` says which founder each account plays, and
 * `linkedAccounts` gives their companies.
 */
import * as E from '../../engine/index.ts';
import type { GameState } from '../../engine/index.ts';

/** The ids of the companies that accounts play. */
export type Played = ReadonlySet<string>;
/** Whether this is a person's company that no account plays. Without `played` nothing is known of accounts, and every person's company counts as played. */
export const isUnplayed = (c: GameState, played?: Played): boolean => !c.ai && !!played && !played.has(E.keyOf(c));
