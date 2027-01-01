/** What the server answers, by the names the live app uses. The types come from `src/shared/api.ts`, which has no code, and from nowhere else. */
import type { ClockAnswer, CompanySummary, ErrorCode as ServerCode, MePage, OrderAnswer, OrderRow, OwnView, PlayerView } from '../shared/api.ts';

export type { Catalog, CompanyStatements, OrderArgs, OrderEffect, OrderName, PlayerView, PreviewArgs, PreviewName, PreviewResults } from '../shared/api.ts';
/**
 * The server's words for what went wrong, and two of our own for when it does not answer, or something else answers in its place.
 * `frozen` comes with the server's `/rejoin`, and is named here until its own list has it.
 */
export type ErrorCode = ServerCode | 'frozen' | 'offline' | 'server_down';

export type Args = Record<string, unknown>;
/** Times are ISO texts. */
export type Clock = ClockAnswer;
export type Order = OrderRow;
/** A waiting order that would be turned down as things stand. */
export type Refused = MePage['refused'][number];
export type Me = MePage;
/** `message` is there when the order came too late for the open week. */
export type Sent = OrderAnswer;
export interface Account { email: string | null; joinedAt: string }
/** A test company, given by a development server. */
export interface Claimed { accountId: string; companyId: string }

export type Notice = OwnView['notices'][number];
export type Role = Notice['role'];
export type Statement = OwnView['money']['statements']['toDate'];

export type Company = CompanySummary;
export type City = PlayerView['cities'][number];
