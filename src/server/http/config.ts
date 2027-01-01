/** The settings of the server, from environment variables. `.env.example` lists them. */
import { isProduction } from './env.ts';
import type { Env } from './env.ts';

export interface Config { databaseUrl: string; worldId: number; host: string; port: number; /** How many proxies of our own stand before the server. */ trustedProxies: number; /** The one site whose pages may call the server from a browser. */ allowedOrigin: string | null; /** The most connections to the database that this server holds at once. */ connections: number }

/** Throws a sentence on the first setting that is missing or wrong. It never repeats the database's address, which holds a password. */
export function readConfig(env: Env): Config {
  const whole = (name: string, or: number, max: number, min = 1): number => {
    const n = env[name] ? Number(env[name]) : or;
    if (!Number.isInteger(n) || n < min || n > max) throw new Error(`${name} takes a whole number from ${min} to ${max}.`);
    return n;
  };
  if (!env.DATABASE_URL) throw new Error('Set DATABASE_URL to the database the world is in.');
  const allowedOrigin = env.ALLOWED_ORIGIN || null;
  if (allowedOrigin === null && isProduction(env)) throw new Error('Set ALLOWED_ORIGIN to the address of the game, such as https://play.example.com.');
  if (allowedOrigin !== null && (!URL.canParse(allowedOrigin) || new URL(allowedOrigin).origin !== allowedOrigin)) throw new Error('ALLOWED_ORIGIN takes one address without a path, such as https://play.example.com.');
  if (allowedOrigin !== null && isProduction(env) && !allowedOrigin.startsWith('https:')) throw new Error('ALLOWED_ORIGIN has to start with https:// in production.');
  return { databaseUrl: env.DATABASE_URL, worldId: whole('WORLD_ID', 1, 2 ** 31 - 1), host: env.HOST || 'localhost', port: whole('PORT', 8787, 65_535), trustedProxies: whole('TRUSTED_PROXIES', 0, 5, 0), allowedOrigin, connections: whole('DB_CONNECTIONS', 5, 100) };
}
