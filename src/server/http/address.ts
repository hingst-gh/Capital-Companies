/** Where a request comes from, for counting how often somebody asks who has not signed in. */
import { isIPv4, isIPv6 } from 'node:net';

/**
 * `forwarded` is the header X-Forwarded-For. Anybody can write into it, and each proxy adds the address it saw at the end. So only as many
 * entries from the end are believed as there are proxies of our own (`TRUSTED_PROXIES`).
 */
export function clientAddress(socket: string | undefined, forwarded: string | null | undefined, proxies: number): string {
  const seen = proxies > 0 ? forwarded?.split(',').at(-proxies)?.trim() : undefined;
  return network(seen || socket || '');
}
/** One IPv6 customer has at least a /64 of addresses to choose from, so those count as one. */
function network(address: string): string {
  const plain = address.replace(/^::ffff:(?=\d+\.)/i, '').replace(/%.*$/, '');
  if (isIPv4(plain)) return plain;
  if (!isIPv6(plain)) return 'unknown';
  const [head, tail] = new URL(`http://[${plain}]`).hostname.slice(1, -1).split('::').map((s) => (s ? s.split(':') : []));
  const all = tail === undefined ? head : [...head, ...Array<string>(8 - head.length - tail.length).fill('0'), ...tail];
  return `${all.slice(0, 4).join(':')}::/64`;
}
