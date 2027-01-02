/**
 * What the server and the browser agree on. Types only: this file may hold nothing but `import type`, `export type` and `export interface`,
 * so that importing it brings no code of the engine or the server into the browser. A test sees to that.
 */
import type { Catalog } from '../server/catalog.ts';
import type { AccountAnswer, ClockAnswer, InfoAnswer, JoinAnswer, JoinOpened, JoinWaiting, MeWaiting, OrderAnswer, OrderRow, OrdersAnswer, PasskeysAnswer, RejoinAnswer, SignInReturn, WouldRefuse } from '../server/http/app.ts';
import type { ErrorCode } from '../server/http/errors.ts';
import type { MePage } from '../server/http/me.ts';
import type { PasskeyRow } from '../server/http/passkeys.ts';
import type { Method } from '../server/http/signIn.ts';
import type { OrderArgs } from '../server/orders/registry.ts';
import type { Held, SettingValue } from '../server/orders/settings.ts';
import type { OrderEffect, PreviewArgs, PreviewResults } from '../server/previews.ts';
import type { companyStatements, pastStatements, PlayerView } from '../server/views/index.ts';

export type { AccountAnswer, Catalog, ClockAnswer, ErrorCode, InfoAnswer, JoinAnswer, JoinOpened, JoinWaiting, MePage, MeWaiting, OrderAnswer, OrderArgs, OrderEffect, OrderRow, OrdersAnswer, PasskeyRow, PasskeysAnswer, PlayerView, PreviewArgs, PreviewResults, RejoinAnswer, SignInReturn, WouldRefuse };

/** One company in the list everyone sees. */
export type CompanySummary = PlayerView['companies'][number];
/** The answer of `GET /companies/:id/statements`. */
export type CompanyStatements = Extract<ReturnType<typeof companyStatements>, { code?: undefined }>;
/** The answer of `GET /me/statements?report=month|quarter|year&back=n`: the asker's own closed periods before `current`, newest first. */
export type PastStatements = ReturnType<typeof pastStatements>;
/** The leaderboards, as `GET /ranks` answers. Only players' companies are on them. */
export type RankBoardId = 'wealth' | 'largest' | 'profit' | 'growth' | 'research';
/**
 * `value`: cents, a fraction or a count, by the board's unit; null where others may not know it. `rough`: it is rounded. Equal figures share a rank, and the next one
 * skips as many. `weeks`: the company's age. `monthsCovered`: over how many closed months `largest` and `profit` go, null when it is the full twelve, and where `value` is null.
 */
export interface RankRow { rank: number; companyId: string; name: string; listed: boolean; value: number | null; rough: boolean; weeks: number; monthsCovered: number | null; me: boolean }
/** `total`, and every rank, count only the companies the asker may see on this board. `around`: the two rows before the asker's, their own and the two after, when they are not in `top`; empty otherwise. */
export interface RankBoard { id: RankBoardId; unit: 'money' | 'percent' | 'count'; total: number; top: RankRow[]; mine: RankRow | null; around: RankRow[] }
/**
 * `asOf`: the calendar date of the last finished week, `week` being 1 to 4 in its month. `wealth` and `research` are of then. `closed`: the last closed month, which
 * `largest`, `profit` and `growth` go up to; null before the first has closed. `boards` come in the order of `RankBoardId`. Before the first week has finished there are none.
 */
export interface Ranks { asOf: { week: number; month: number; year: number }; closed: { month: number; year: number } | null; boards: RankBoard[] }

/** The asker's own part of the view. */
export type OwnView = PlayerView['me'];
/** What happened to the asker's company while they were away. These fields of `company` are there only in that time and in the first week back. */
export type AbsenceView = Required<Pick<OwnView['company'], 'frozenSinceWeek' | 'resumesInWeek' | 'findsReleased' | 'debtsReplaced' | 'earlierLoan' | 'paidFromCompany' | 'paidFromPersonal' | 'paidWhileAway' | 'holdingsSold' | 'govLoan'>> & Pick<OwnView['company'], 'entryTaxPaid'>;
/** What was sold of each product in the last closed month, and by whom. */
export type MarketView = PlayerView['market'];

/** A setting that a waiting order changes, as `me.waiting` lists it: `order` is the handle to take it back by. */
export type WaitingSetting = OwnView['waiting'][number];
export type { Held, SettingValue };

export type OrderName = keyof OrderArgs;
/** The body of `POST /orders`. `clientId` is a UUID the sender makes up for each order it means to give: sent twice, it is one order. `week`: only in that week. */
export type OrderRequest = { [N in OrderName]: { name: N; args: OrderArgs[N]; clientId: string; week?: number } }[OrderName];
export type PreviewName = keyof PreviewArgs;
/** The body of `POST /preview`. */
export type PreviewRequest = { [N in PreviewName]: { preview: N; args: PreviewArgs[N] } }[PreviewName] | { [N in OrderName]: { order: N; args: OrderArgs[N] } }[OrderName];
/** The answer to a preview by name. `{ refusal }` alone comes back when it is about something a waiting order failed to make. */
export interface PreviewAnswer<N extends PreviewName> { result: PreviewResults[N] | { refusal: string } }
/** The answer to a preview of an order. */
export interface OrderPreviewAnswer { result: OrderEffect | { refusal: string } }
/** The body of `POST /join`. */
export interface JoinRequest { name: string }
/** How one can sign in, as `GET /info` lists it. `dev` is there on a development server only. */
export type SignInMethod = Method | 'dev';
/** The body of `POST /sign-in`. `remember`: stay signed in on this device, for 30 days from the last visit; true when left out. `keep`: `token` gives a program without cookies a token. */
export interface SignInRequest { email: string; code: string; remember?: boolean; keep?: 'cookie' | 'token' }
/** The body of `POST /sign-in/passkey/finish`. `response` is the credential the browser gave, with its bytes as base64url. */
export interface PasskeySignInRequest { response: object; remember?: boolean }
/** The body of `POST /passkeys/register/finish`, and its answer. */
export interface PasskeyRegisterRequest { response: object }
export interface PasskeyRegisterAnswer { id: string }
/** What comes with every status that is not a success. */
export interface ErrorAnswer { error: { code: ErrorCode; message: string } }
