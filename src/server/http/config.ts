/** The settings of the server, from environment variables. `.env.example` lists them. */
import { isProduction } from './auth.ts';
import type { Env } from './auth.ts';

export interface Config { databaseUrl: string; worldId: number; port: number; /** The one site whose pages may call the server from a browser. */ allowedOrigin: string | null }

/** Throws a sentence on the first setting that is missing or wrong. It never repeats the database's address, which holds a password. */
export function readConfig(env: Env): Config {
  const whole = (name: string, or: number, max: number): number => {
    const n = env[name] ? Number(env[name]) : or;
    if (!Number.isInteger(n) || n < 1 || n > max) throw new Error(`${name} takes a whole number from 1 to ${max}.`);
    return n;
  };
  if (!env.DATABASE_URL) throw new Error('Set DATABASE_URL to the database the world is in.');
  const allowedOrigin = env.ALLOWED_ORIGIN || null;
  if (allowedOrigin === null && isProduction(env)) throw new Error('Set ALLOWED_ORIGIN to the address of the game, such as https://play.example.com.');
  if (allowedOrigin !== null && (!URL.canParse(allowedOrigin) || new URL(allowedOrigin).origin !== allowedOrigin)) throw new Error('ALLOWED_ORIGIN takes one address without a path, such as https://play.example.com.');
  return { databaseUrl: env.DATABASE_URL, worldId: whole('WORLD_ID', 1, 2 ** 31 - 1), port: whole('PORT', 8787, 65_535), allowedOrigin };
}
