/**
 * The founder: what a player keeps across companies. Three management spans set how much company the founder can
 * run before the Complexity penalties start, and industry expertise sets how skilled the workforce is in each
 * industry. Both grow by running a company hard against its cap (see progression.ts), and both survive a reset.
 * Computer-run companies have no founder and use the standard numbers.
 */
import { K } from '../data/constants.ts';
import { F } from '../data/finance.ts'; // capital-markets:
import { execEffect } from './executives.ts';
import { RECIPES } from '../data/recipes.ts';
import type { IndustryDomain, ProductId } from '../data/recipes.ts';
import { takeFounderId, worldOf } from './realm.ts';
import type { Facility, GameState, Stance } from './state.ts';
import { badChoice } from './validate.ts';

const badIndustry = badChoice(Object.values(RECIPES).map((r) => r.domain));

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
  /** capital-markets: the company failed and was wound up. */
  forced?: boolean;
  /** capital-markets: the id of the company that took this one over. */
  soldTo?: string;
}

export interface Founder {
  /** Given by the world when the founder first appears, and kept through every reset. A complete wipe brings another founder. */
  id: string;
  /** After a complete wipe: the founder the same account had before. The server moves the account on by it. */
  replaces?: string;
  /** Level of each management span. */
  skills: Spans;
  /** Learning speed of each span (1 = normal). Raised only by reset bonuses. */
  speed: Spans;
  /** Industry expertise levels by industry. */
  expertise: Partial<Record<IndustryDomain, number>>;
  resets: ResetRecord[];
  /** Courses finished, by industry: which ones (1 certificate, 2 bachelor's, 3 advanced) and how many rounds of continuing education. Kept across companies. */
  education?: Partial<Record<IndustryDomain, { held: number[]; continuing: number }>>;
  /** The course being taken now, if any. One at a time. Level 4 is continuing education. */
  study?: { domain: IndustryDomain; level: number; ticksLeft: number };
  /** capital-markets: licences earned by a course, such as 'ipo' for the securities course. Kept across companies. */
  clearances?: string[];
  /** capital-markets: all tuition ever paid, in cents. Read it with `tuitionPaid`, which works it out for older saves. */
  tuition?: number;
  /**
   * The first days' boost runs while the realm's tick is under this one (see quickstart.ts). A new game sets it. In a shared world the
   * server writes it, when an account joins and after a complete wipe, from its own record of the account, so the boost follows the
   * person: a reset, a takeover or a failed company must leave it alone. The engine reads no clock and only this field.
   */
  welcomeUntil?: number;
  /** The tick of the last use of Source Now after the first days. */
  sourcedTick?: number;
  /** Cash the founder held right after the last exit tax, which is not taxed again. */
  taxedCash?: number;
  /** The company being run now. */
  run: {
    startTick: number;
    startSkills: Spans;
    /** The level each span last rested at: its slowdown within a company is measured from here. A reset moves it up only as far as the span has grown. */
    restSkills?: Spans;
    /** Founder money put in and taken out when the run began, to work out what this run earned. */
    startInvested: number; startDividends: number;
    /** capital-markets: income realised on own securities when the run began, and the government restart grant in this company. */
    startSecurities?: number; grant?: number;
    /** Personal money put into this company so far, by any route, and the amount that may go in untaxed when that is more than the restart allowance (cash that already passed an exit tax). */
    putIn?: number; freeIn?: number;
    /** Entry tax paid on those deposits. */
    entryTaxPaid?: number;
    /** Weeks spent at or above the cap. */
    weeksAtCap: number;
    /** This month so far: weeks counted, load summed, and strain earned by span and by industry. */
    weeks: number; loadSum: number; strain: Spans; strainBy: Partial<Record<IndustryDomain, number>>;
    /** Last closed month: average load and the strain factor it earned. */
    lastLoad: number; lastStrain: number;
  };
}

const each = (v: number): Spans => ({ workforce: v, footprint: v, vertical: v });

export function newFounder(id: string): Founder {
  return { id, skills: each(K.skillStart), speed: each(1), expertise: {}, resets: [], run: newRun(each(K.skillStart)) };
}
/** A fresh run. A founder's first run starts from nothing put in or taken out; later runs pass the totals so far. */
export function newRun(skills: Spans, at?: { tick: number; invested: number; dividends: number; securities?: number; rest?: Spans }): Founder['run'] {
  return {
    startTick: at?.tick ?? 0, startSkills: { ...skills }, restSkills: { ...(at?.rest ?? skills) }, startInvested: at?.invested ?? 0, startDividends: at?.dividends ?? 0,
    ...(at?.securities ? { startSecurities: at.securities } : {}), // capital-markets:
    weeksAtCap: 0, weeks: 0, loadSum: 0, strain: each(0), strainBy: {}, lastLoad: 0, lastStrain: 0,
  };
}
/** The player's founder, created on first use so older saves keep working. Computer-run companies have none. */
export function founderOf(s: GameState): Founder {
  return (s.founder ??= newFounder(takeFounderId(worldOf(s))));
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
/** The labor part of quality for a company in an industry at a pay stance, with what its people chief adds. Computer-run companies are seasoned and fixed. */
export function laborSkill(s: GameState, recipe: ProductId, stance: Stance = 'standard'): number {
  if (s.ai) return K.stanceSkill[stance];
  const e = s.founder?.expertise[RECIPES[recipe].domain] ?? 0;
  return Math.min(1, Math.max(0, skillAt(e) + K.stanceSkillOffset[stance] + execEffect(s, 'CHRO', 'crewSkill')));
}
/** How much of an overpriced shelf's lost custom the store's staff win back. */
export function priceRelief(s: GameState, f: Facility | undefined): number {
  const skill = f ? laborSkill(s, f.recipe, f.stance) : K.stanceSkill.standard;
  return Math.min(K.reliefMax, Math.max(0, K.reliefPerSkill * (skill - K.reliefSkillZero)));
}

/** Share of an industry's Employee and building load that this much experience takes off, before ranking. */
export function reliefAt(expertise: number): number {
  return K.expertiseReliefMax * (expertise / (expertise + K.expertiseReliefHalf));
}
/**
 * How much of each industry's Employee and building load a founder's experience takes off. The industry the founder
 * knows best counts in full and each further one less, so no founder runs everything with ease at once.
 */
export function industryRelief(s: GameState): Partial<Record<IndustryDomain, number>> {
  const out: Partial<Record<IndustryDomain, number>> = {};
  const known = (Object.entries(s.ai ? {} : s.founder?.expertise ?? {}) as [IndustryDomain, number][]).filter(([, e]) => e > 0);
  known.sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  known.forEach(([d, e], rank) => { out[d] = reliefAt(e) * Math.pow(K.educationFocus, rank); });
  return out;
}
export const CONTINUING = K.courses.length + 1;
/** capital-markets: the securities course. A fixed number well clear of the degrees, because saves hold it. */
export const SECURITIES = 100;
/** capital-markets: whether the founder holds a licence. Every founder does while the course is switched off. */
export function hasClearance(s: GameState, id: string): boolean {
  return !F.ipoNeedsCourse || (s.founder?.clearances ?? []).includes(id);
}
export const courseName = (level: number): string => (level === SECURITIES ? K.securitiesCourse : level === CONTINUING ? K.continuing : K.courses[level - 1])?.name ?? 'Course';
export interface Course { level: number; name: string; tuition: number; ticks: number; xp: number }
/** How many rounds of continuing education a founder has taken, over all industries. */
export function continuingTaken(s: GameState): number {
  return Object.values(founderOf(s).education ?? {}).reduce((a, e) => a + (e?.continuing ?? 0), 0);
}
/** The courses a founder can take now in an industry: degrees not yet held, and continuing education once the last degree is. */
export function coursesOpen(s: GameState, domain: IndustryDomain): Course[] {
  const held = founderOf(s).education?.[domain]?.held ?? [];
  const out: Course[] = [];
  K.courses.forEach((c, i) => { if (!held.includes(i + 1) && (!c.needs || held.includes(c.needs))) out.push({ level: i + 1, name: c.name, tuition: c.tuition, ticks: c.ticks, xp: c.xp }); });
  if (held.includes(K.courses.length)) {
    const c = K.continuing;
    out.push({ level: CONTINUING, name: c.name, tuition: Math.round(c.tuition * Math.pow(c.growth, continuingTaken(s))), ticks: c.ticks, xp: c.xp });
  }
  // capital-markets: the licence to go public, open to anyone.
  if (domain === 'FINANCIAL_SERVICES' && !hasClearance(s, K.securitiesCourse.clears)) { const { name, tuition, ticks, xp } = K.securitiesCourse; out.push({ level: SECURITIES, name, tuition, ticks, xp }); }
  return out;
}
/** Starts a course in an industry. Tuition leaves the founder's own cash at once; the company is not involved. */
export function enroll(s: GameState, domain: IndustryDomain, level = 1): string | null {
  if (s.ai) return 'Computer-run companies do not study';
  if (badIndustry(domain)) return 'No such industry';
  const fo = founderOf(s);
  if (fo.study) return 'Already taking a course';
  const c = coursesOpen(s, domain).find((x) => x.level === level);
  if (!c) {
    const held = fo.education?.[domain]?.held ?? [];
    if (held.includes(level) || (level === SECURITIES && domain === 'FINANCIAL_SERVICES')) return 'That course is already held';
    const needs = level === CONTINUING ? K.courses.length : K.courses[level - 1]?.needs;
    return needs ? `Needs the ${K.courses[needs - 1].name.toLowerCase()} in this industry first` : 'No such course';
  }
  if (c.tuition > s.personal.cash) return 'Not enough personal cash';
  fo.tuition = tuitionPaid(s) + c.tuition; // capital-markets:
  s.personal.cash -= c.tuition;
  // Tuition goes to the public school system, so the money is accounted for.
  if (s.gov) s.gov.taxesReceived += c.tuition;
  if (level === SECURITIES) { fo.study = { domain, level, ticksLeft: c.ticks }; return null; } // capital-markets:
  // Continuing education is counted when paid for, so the next one is priced higher at once.
  const e = ((fo.education ??= {})[domain] ??= { held: [], continuing: 0 });
  if (level === CONTINUING) e.continuing++;
  fo.study = { domain, level, ticksLeft: c.ticks };
  return null;
}
/** capital-markets: everything the founder has ever paid for courses. Older saves have no total: it is worked out from the courses held and the one under way. */
export function tuitionPaid(s: GameState): number {
  const fo = founderOf(s);
  if (fo.tuition !== undefined) return fo.tuition;
  let sum = (fo.clearances ?? []).includes(K.securitiesCourse.clears) || fo.study?.level === SECURITIES ? K.securitiesCourse.tuition : 0;
  for (const e of Object.values(fo.education ?? {})) for (const level of e?.held ?? []) sum += K.courses[level - 1]?.tuition ?? 0;
  for (let i = continuingTaken(s) - 1; i >= 0; i--) sum += Math.round(K.continuing.tuition * Math.pow(K.continuing.growth, i));
  return sum + (fo.study && fo.study.level <= K.courses.length ? K.courses[fo.study.level - 1].tuition : 0);
}
/** One week of study. Runs on the founder's own clock, whatever happens to the company. */
export function studyStep(s: GameState): void {
  const fo = s.founder;
  if (!fo?.study) return;
  if (--fo.study.ticksLeft > 0) return;
  const { domain, level } = fo.study;
  if (level === SECURITIES) { (fo.clearances ??= []).push(K.securitiesCourse.clears); fo.study = undefined; return; } // capital-markets:
  const e = ((fo.education ??= {})[domain] ??= { held: [], continuing: 0 });
  if (level !== CONTINUING) e.held.push(level);
  // A set amount of experience, on top of whatever running companies has taught.
  fo.expertise[domain] = (fo.expertise[domain] ?? 0) + (level === CONTINUING ? K.continuing.xp : K.courses[level - 1].xp);
  fo.study = undefined;
}
