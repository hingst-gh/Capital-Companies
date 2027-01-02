/** Every answer that is not a success: a word that never changes for the client, and a sentence for the player. */
import type { RefusalCode } from '../../db/orders.ts';
import type { StatementsRefusal } from '../views/public.ts';

export type ErrorCode =
  | RefusalCode | StatementsRefusal | 'already_playing' | 'no_free_company' | 'unknown_preview' | 'preview_failed' | 'bad_request' | 'bad_json' | 'not_json' | 'body_too_large' | 'not_signed_in' | 'bad_email' | 'wrong_code' | 'code_used_up' | 'passkey_refused' | 'too_many_passkeys' | 'bad_name' | 'name_taken' | 'no_company' | 'origin_not_allowed' | 'not_invited' | 'not_found' | 'too_many_requests' | 'world_not_ready' | 'internal';
export const STATUS = {
  bad_request: 400, bad_json: 400, unknown_order: 400, unknown_preview: 400, bad_client_id: 400, bad_arguments: 400, order_too_long: 400, bad_email: 400, wrong_code: 400, code_used_up: 400, passkey_refused: 400, bad_name: 400,
  not_signed_in: 401, not_your_company: 403, origin_not_allowed: 403, not_invited: 403, not_found: 404, order_not_found: 404, no_such_company: 404, statements_private: 403,
  no_company: 409, already_playing: 409, no_free_company: 409, client_id_taken: 409, too_many_waiting: 409, week_closed: 409, order_settled: 409, market_paused: 409, frozen: 409, name_taken: 409, too_many_passkeys: 409,
  body_too_large: 413, not_json: 415, order_refused: 422, order_failed: 422, preview_failed: 422, too_many_requests: 429, internal: 500, world_not_ready: 503,
} as const satisfies Record<ErrorCode, number>;

/** Thrown anywhere while a request is dealt with, it becomes the answer. Its `cause`, if it has one, is logged and never sent. */
export class ApiError extends Error {
  readonly code: ErrorCode;
  readonly more: Record<string, string | number | null>;
  constructor(code: ErrorCode, message: string, more: Record<string, string | number | null> = {}) { super(message); this.code = code; this.more = more; }
}
