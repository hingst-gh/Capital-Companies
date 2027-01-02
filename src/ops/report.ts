/** Puts the goals and flags of a stretch of ticks together, as data to keep and as a page a person can read. */
import { runExploitChecks } from './exploits.ts';
import type { Flag } from './exploits.ts';
import { GOALS } from './goals.ts';
import type { Goal, GoalResult, GoalStatus } from './goals.ts';
import type { TickRecord } from './record.ts';
import { DEFAULT_RULES } from './rules.ts';
import type { WatchRules } from './rules.ts';
import { eventsOf, pct, plain, usd } from './stats.ts';

export interface Report {
  from: number; to: number;
  /** At the last tick. */
  founders: number; companies: number;
  goals: GoalResult[]; flags: Flag[];
  health: {
    ticks: number; maxMs?: number;
    /** Weekly closes that did not balance. */
    unbalanced: number;
    /** Restart grants paid, in cents, before any that were later paid back, and that sum over all founders' net worth at the end (missing when they are worth nothing together). */
    grantsPaid: number; grantShare?: number;
  };
}

export function buildReport(records: TickRecord[], rules: WatchRules = DEFAULT_RULES): Report {
  const last = records.at(-1);
  let maxMs: number | undefined, unbalanced = 0;
  for (const r of records) {
    if (r.ms !== undefined) maxMs = Math.max(maxMs ?? 0, r.ms);
    for (const c of r.companies) if (!c.balanced) unbalanced++;
  }
  // An erased account's new starting money is written on the wipe itself, not as a grant.
  const grantsPaid = eventsOf(records, 'grant').reduce((a, e) => a + e.amount, 0) + eventsOf(records, 'wipe').reduce((a, e) => a + e.grant, 0), worth = (last?.founders ?? []).reduce((a, f) => a + f.netWorth, 0);
  return {
    from: records[0]?.tick ?? 0, to: last?.tick ?? 0, founders: last?.founders.length ?? 0, companies: last?.companies.length ?? 0,
    goals: GOALS.map((g) => g.measure(records, rules)), flags: runExploitChecks(records, rules),
    health: { ticks: records.length, ...(maxMs === undefined ? {} : { maxMs }), unbalanced, grantsPaid, ...(worth > 0 ? { grantShare: grantsPaid / worth } : {}) },
  };
}

const STATUS: Record<GoalStatus, string> = { ok: 'ok', drift: 'drifting', breach: 'BREACHED', 'no-data': 'no data' };
const MOST_FLAGS = 12;
function show(unit: Goal['unit'], x: number | undefined): string {
  if (x === undefined || Number.isNaN(x)) return '-';
  return unit === 'share' ? pct(x) : unit === 'weeks' ? `${Math.round(x)} weeks` : unit === 'ms' ? `${(x / 1000).toFixed(x < 10_000 ? 2 : 0)} s` : String(x);
}

/** The report as Markdown, at most about 60 lines. */
export function reportText(report: Report): string {
  const { flags, health } = report, n = (s: GoalStatus): number => report.goals.filter((g) => g.status === s).length;
  const likely = flags.filter((f) => f.severity === 'likely').length;
  const out = [
    `**Weeks ${report.from} to ${report.to}: goals ${n('ok')} ok, ${n('drift')} drifting, ${n('breach')} breached, ${n('no-data')} without enough data; ${flags.length} flag${flags.length === 1 ? '' : 's'}${likely ? ` (${likely} likely)` : ''}.**`,
    '',
    `${report.founders} founder${report.founders === 1 ? '' : 's'}, ${report.companies} companies, ${health.ticks} weekly records.`,
    `New money from restart grants: ${usd(health.grantsPaid)}${health.grantShare === undefined ? '' : `, ${pct(health.grantShare)} of what all founders are worth now`}.`,
    '',
    '| Goal | Measured | Target | Status | What was seen |',
    '| --- | --- | --- | --- | --- |',
  ];
  const worst: string[] = [];
  for (const r of report.goals) {
    const g = GOALS.find((x) => x.id === r.id)!;
    out.push(`| ${g.title} | ${show(g.unit, r.value)} | ${show(g.unit, r.target ?? g.target)}${g.whose === 'stand-in' ? ' (stand-in)' : ''} | ${STATUS[r.status]} | ${r.detail.replaceAll('|', '/')} |`);
    if (r.rows?.length && (r.status === 'drift' || r.status === 'breach')) worst.push(`- ${g.title}, furthest off: ${r.rows.map((x) => `${plain(x.label)} ${show(g.unit, x.value)}`).join('; ')}`);
  }
  if (worst.length) out.push('', ...worst);
  out.push('', '**Possible exploits**', '');
  if (!flags.length) out.push('None found.');
  for (const f of flags.slice(0, MOST_FLAGS)) out.push(`- ${f.severity === 'likely' ? 'Likely' : 'Worth a look'} (week ${f.tick}): ${f.text} Innocent explanation to rule out: ${f.innocent}`);
  if (flags.length > MOST_FLAGS) out.push(`- and ${flags.length - MOST_FLAGS} more in the stored report.`);
  return out.join('\n');
}
export const reportJson = (report: Report): string => JSON.stringify(report);
