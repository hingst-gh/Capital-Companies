/**
 * What the server answers. The only file of the live app that names the server's own modules, and only their types: once `src/shared/api.ts`
 * exists, this file takes them from there and nothing else changes.
 */
import type { ErrorCode as ServerCode } from '../server/http/errors.ts';
import type { Order as StoredOrder } from '../db/orders.ts';
import type { companyStatements as statementsOf, PlayerView } from '../server/views/index.ts';

export type { PlayerView };
/** The server's words for what went wrong, and two of our own for when it does not answer, or something else answers in its place. */
export type ErrorCode = ServerCode | 'offline' | 'server_down';

export type Args = Record<string, unknown>;
/** Times are ISO texts. */
export interface Clock { week: number; status: 'open' | 'closed' | 'resolving' | 'held'; ordersCloseAt: string | null; resolvesAt: string | null; serverTime: string }
export interface Order { id: number; clientId: string; name: string; args: Args; week: number; status: StoredOrder['status']; reason: string | null; receivedAt: string }
/** A waiting order that would be turned down as things stand. */
export interface Refused { id: number; name: string; reason: string }
export interface Me { view: PlayerView; refused: Refused[] }
/** `message` is there when the order came too late for the open week. */
export interface Sent { order: Order; appliesNextWeek: boolean; message?: string }
export interface Account { email: string | null; joinedAt: string }

export type Notice = PlayerView['me']['notices'][number];
export type Role = Notice['role'];
export type Statement = PlayerView['me']['money']['statements']['toDate'];

/** What `GET /companies/:id/statements` is to answer: the server's `companyStatements`, when it does not refuse. */
export type CompanyStatements = Exclude<ReturnType<typeof statementsOf>, { refusal: string }>;
export type Company = PlayerView['companies'][number];
export type City = PlayerView['cities'][number];
