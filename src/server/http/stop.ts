/** Stopping the server without cutting anybody off. */
import type { Server } from 'node:http';

/**
 * How long requests that are under way get to finish. Cloud Run kills a container 10 seconds after it asks it to stop, and the connections to
 * the database still have to be closed in that time.
 */
export const GRACE_MS = 8_000;

/**
 * Takes no new connections, lets every request that is under way finish, and resolves when all connections are closed. A connection that
 * is kept open between requests is closed as soon as it has nothing to do, so that a browser that keeps asking cannot hold the server up.
 * What has not finished after `graceMs` is cut off: false then.
 */
export function stopServer(server: Server, graceMs = GRACE_MS): Promise<boolean> {
  return new Promise((done) => {
    let all = true;
    const sweep = setInterval(() => server.closeIdleConnections(), 50);
    const end = setTimeout(() => { all = false; server.closeAllConnections(); }, graceMs);
    server.close(() => { clearInterval(sweep); clearTimeout(end); done(all); });
  });
}
