/**
 * The founder: what a player keeps across companies. Three management spans set how much company the founder can
 * run before the Complexity penalties start, and industry expertise sets how skilled the workforce is in each
 * industry. Both grow by running a company hard against its cap (see progression.ts), and both survive a reset.
 * Computer-run companies have no founder and use the standard numbers.
 */
import { K } from '../data/constants.ts';
import { RECIPES } from '../data/recipes.ts';
import type { IndustryDomain, ProductId } from '../data/recipes.ts';
import type { Facility, GameState, Stance } from './state.ts';

export const SPANS = ['workforce', 'footprint', 'vertical'] as const;
export type Span = (typeof SPANS)[number];
export type Spans = Record<Span, number>;
export const SPAN_NAMES: Record<Span, string> = { workforce: 'Workforce span', footprint: 'Footprint span', vertical: 'Vertical span' };

export interface ResetRecord {
  tick: number;
  /** Relative skill growth over the run (0.05 = 5%). */
  growth: number;
  eligible: boolean;
  /** Learning speed earned, before it was spread over the spans. */
  points: number;
  gained: Spans;
  /** Cents the founder took home, gave up for the bonus, and paid in exit tax. */
  payout: number; given: number; tax: number;
}

export interface Founder {
  /** Level of each management span. */
  skills: Spans;
  /** Learning speed of each span (1 = normal). Raised only by reset bonuses. */
  speed: Spans;
  /** Industry expertise levels by industry. */
  expertise: Partial<Record<IndustryDomain, number>>;
  resets: ResetRecord[];
  /** Courses finished, by industry: the highest level held and the week it was finished. Kept across companies. */
  education?: Partial<Record<IndustryDomain, { level: number; at: number }>>;
  /** The course being taken now, if any. One at a time. */
  study?: { domain: IndustryDomain; level: number; ticksLeft: number };
  /** The company being run now. */
  run: {
    startTick: number;
    startSkills: Spans;
    /** Founder money put in and taken out when the run began, to work out what this run earned. */
    startInvested: number; startDividends: number;
    /** Weeks spent at or above the cap. */
    weeksAtCap: number;
    /** This month so far: weeks counted, load summed, and strain earned by span and by industry. */
    weeks: number; loadSum: number; strain: Spans; strainBy: Partial<Record<IndustryDomain, number>>;
    /** Last closed month: average load and the strain factor it earned. */
    lastLoad: number; lastStrain: number;
  };
}

const each = (v: number): Spans => ({ workforce: v, footprint: v, vertical: v });

export function newFounder(): Founder {
  return { skills: each(K.skillStart), speed: each(1), expertise: {}, resets: [], run: newRun(each(K.skillStart)) };
}
/** A fresh run. A founder's first run starts from nothing put in or taken out; later runs pass the totals so far. */
export function newRun(skills: Spans, at?: { tick: number; invested: number; dividends: number }): Founder['run'] {
  return {
    startTick: at?.tick ?? 0, startSkills: { ...skills }, startInvested: at?.invested ?? 0, startDividends: at?.dividends ?? 0,
    weeksAtCap: 0, weeks: 0, loadSum: 0, strain: each(0), strainBy: {}, lastLoad: 0, lastStrain: 0,
  };
}
/** The player's founder, created on first use so older saves keep working. Computer-run companies have none. */
export function founderOf(s: GameState): Founder {
  return (s.founder ??= newFounder());
}

/** How far each span has grown from the starting level: 1 for a new founder, 2 at twice the level. */
export function spanFactors(s: GameState): Spans {
  if (s.ai || !s.founder) return each(1);
  const k = s.founder.skills;
  return { workforce: k.workforce / K.skillStart, footprint: k.footprint / K.skillStart, vertical: k.vertical / K.skillStart };
}
/** The cap a founder's spans give a company whose load is spread evenly over the three. */
export function baseCap(skills: Spans): number {
  return (K.cuCap * (skills.workforce + skills.footprint + skills.vertical)) / (3 * K.skillStart);
}

/** Workforce skill from industry expertise alone, 0 to 1. */
export function skillAt(expertise: number): number {
  return K.skillNovice + (K.skillMaster - K.skillNovice) * (expertise / (expertise + K.expertiseHalf));
}
/** The labor part of quality for a company in an industry at a pay stance. Computer-run companies are seasoned and fixed. */
export function laborSkill(s: GameState, recipe: ProductId, stance: Stance = 'standard'): number {
  if (s.ai) return K.stanceSkill[stance];
  const e = s.founder?.expertise[RECIPES[recipe].domain] ?? 0;
  return Math.min(1, Math.max(0, skillAt(e) + K.stanceSkillOffset[stance]));
}
/** How much of an overpriced shelf's lost custom the store's staff win back. */
export function priceRelief(s: GameState, f: Facility | undefined): number {
  const skill = f ? laborSkill(s, f.recipe, f.stance) : K.stanceSkill.standard;
  return Math.min(K.reliefMax, Math.max(0, K.reliefPerSkill * (skill - K.reliefSkillZero)));
}

/**
 * Education: how much of each industry's Employee and building load a founder's courses take off. The strongest
 * field counts in full and each further field less, so no founder is schooled for everything at once.
 */
export function educationRelief(s: GameState): Partial<Record<IndustryDomain, number>> {
  const out: Partial<Record<IndustryDomain, number>> = {};
  const held = Object.entries(s.ai ? {} : s.founder?.education ?? {}) as [IndustryDomain, { level: number; at: number }][];
  held.sort((a, b) => b[1].level - a[1].level || a[1].at - b[1].at || a[0].localeCompare(b[0]));
  held.forEach(([d, e], rank) => { out[d] = K.courses[e.level - 1].relief * Math.pow(K.educationFocus, rank); });
  return out;
}
type Course = { level: number; name: string; tuition: number; ticks: number; relief: number; expertise: number };
/** The courses a founder can still take in an industry: every level above the one held. A higher one needs no lower one first. */
export function coursesOpen(s: GameState, domain: IndustryDomain): Course[] {
  const held = founderOf(s).education?.[domain]?.level ?? 0;
  return K.courses.map((c, i) => ({ level: i + 1, ...c })).filter((c) => c.level > held);
}
/** The lowest course a founder can still take in an industry, or null once the highest is held. */
export function nextCourse(s: GameState, domain: IndustryDomain): Course | null {
  return coursesOpen(s, domain)[0] ?? null;
}
/** Starts a course in an industry, the lowest one open unless a level is named. Tuition leaves the founder's own cash at once; the company is not involved. */
export function enroll(s: GameState, domain: IndustryDomain, level?: number): string | null {
  if (s.ai) return 'Computer-run companies do not study';
  const fo = founderOf(s);
  if (fo.study) return 'Already taking a course';
  const open = coursesOpen(s, domain);
  if (!open.length) return 'Highest course already finished';
  const c = level === undefined ? open[0] : open.find((x) => x.level === level);
  if (!c) return 'That course is already held';
  if (c.tuition > s.personal.cash) return 'Not enough personal cash';
  s.personal.cash -= c.tuition;
  // Tuition goes to the public school system, so the money is accounted for.
  if (s.gov) s.gov.taxesReceived += c.tuition;
  fo.study = { domain, level: c.level, ticksLeft: c.ticks };
  return null;
}
/** One week of study. Runs on the founder's own clock, whatever happens to the company. */
export function studyStep(s: GameState, tick: number): void {
  const fo = s.founder;
  if (!fo?.study) return;
  if (--fo.study.ticksLeft > 0) return;
  const { domain, level } = fo.study;
  (fo.education ??= {})[domain] = { level, at: tick };
  // A head start, never a ceiling: experience already past this level is kept.
  fo.expertise[domain] = Math.max(fo.expertise[domain] ?? 0, K.courses[level - 1].expertise);
  fo.study = undefined;
}
