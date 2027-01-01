/** Types only: the arguments of an order as the sender writes them, worked out from the engine's function and the names the registry gives its arguments. */
import type { Arg, Group } from './registry.ts';

type AllOf<U> = (U extends unknown ? (x: U) => void : never) extends (x: infer I) => void ? I : never;
type Flat<T> = { [K in keyof T]: T[K] } & {};
/** One named value. A question mark after the name makes it optional. */
type Named<N, V> = N extends `${infer P}?` ? { [K in P]?: Exclude<V, undefined> } : N extends string ? { [K in N]: V } : never;
type Bare<N> = N extends `${infer P}?` ? P : N;
/** The type of a field, also when only some members of a union have it. */
type FieldOf<O, N> = O extends unknown ? (N extends keyof O ? O[N] : never) : never;
type InObject<O, X> = X extends string ? Named<X, FieldOf<O, Bare<X>>> : X extends Group ? Named<X['name'], FieldOf<O, Bare<X['name']>>> : never;
type OneArg<A, P> = A extends string ? Named<A, P> : A extends readonly (infer X)[] ? AllOf<X extends unknown ? InObject<NonNullable<P>, X> : never> : A extends { name: infer N } ? Named<N, P> : never;
type Params<F> = F extends (c: never, ...rest: infer R) => unknown ? Required<R> : never;
type Each<P, A extends readonly Arg[]> = { [I in keyof A]: I extends keyof P ? OneArg<A[I], P[I]> : never }[number];
/** What an order, or a preview, whose function is `F` and whose arguments are described by `A` takes. */
export type ArgsOf<F, A extends readonly Arg[]> = A extends readonly [] ? Record<string, never> : Flat<AllOf<Each<Params<F>, A>>>;
