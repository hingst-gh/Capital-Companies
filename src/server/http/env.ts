export type Env = Readonly<Record<string, string | undefined>>;
export const isProduction = (env: Env): boolean => env.NODE_ENV?.trim().toLowerCase() === 'production';
