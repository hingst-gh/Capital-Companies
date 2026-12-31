/**
 * Plain test panel for founder skills and the company reset. The skills, education and personal wealth screens
 * are not designed yet; this only puts the engine's numbers and the reset action within reach in the sandbox.
 */
import { useState } from 'react';
import { K } from '../data/constants.ts';
import * as E from '../engine/index.ts';
import type { GameState, Span } from '../engine/index.ts';
import type { IndustryDomain } from '../data/recipes.ts';

const usd = (c: number) => (c < 0 ? '−$' : '$') + Math.abs(Math.round(c / 100)).toLocaleString();
const pct = (x: number, d = 0) => (x * 100).toFixed(d) + '%';
const DOMAIN_NAMES: Record<string, string> = {
  ENERGY_UTILITIES: 'Energy', FOOD_BEV_HOSPITALITY: 'Food', MANUFACTURING_LOGISTICS: 'Manufacturing', TECH_SOFTWARE: 'Tech',
  REAL_ESTATE_CONSTRUCTION: 'Real estate', MEDIA_CREATIVE_RETAIL: 'Media and retail', FINANCIAL_SERVICES: 'Finance',
};
const SPAN_LOAD: Record<Span, string> = { workforce: 'Employees', footprint: 'buildings', vertical: 'different products' };

export function FounderPanel({ s, onReset }: { s: GameState; onReset: (r: string | null) => void }) {
  const [give, setGive] = useState(0);
  const [w, setW] = useState<Record<Span, number>>({ workforce: 1, footprint: 1, vertical: 1 });
  const [confirm, setConfirm] = useState(false);
  const fo = E.founderOf(s);
  const c = E.complexity(s);
  const p = E.resetPreview(s, give / 100, w);
  const startCash = Math.min(K.startingInjection, s.personal.cash + p.payout);
  const relief = E.industryRelief(s);
  return (
    <>
      <div className="sec"><h2>Founder skills</h2><span>test panel · kept across companies</span></div>
      <div className="pad">
        <div className="kv"><span>Complexity load against cap</span><span>{c.total.toFixed(0)} of {c.cap.toFixed(0)} · {pct(c.ratio)}</span></div>
        <div className="kv"><span>Learning this month</span><span>{c.total === 0 ? 'none: no company running' : `${pct(E.strainAt(c.ratio))} of full rate`}</span></div>
        {E.SPANS.map((k) => (
          <div className="kv" key={k}><span>{E.SPAN_NAMES[k]} <span className="muted">· carries {SPAN_LOAD[k]} · {c.total > 0 ? pct(c.parts[k] / c.total) : '0%'} of today's load</span></span>
            <span>level {fo.skills[k].toFixed(2)} · speed {fo.speed[k].toFixed(2)}x</span></div>
        ))}
        {Object.entries(fo.expertise).map(([d, v]) => (
          <div className="kv" key={d}><span>{DOMAIN_NAMES[d] ?? d} experience</span><span>level {v!.toFixed(1)} · workforce skill {pct(E.skillAt(v!))} · {pct(relief[d as IndustryDomain] ?? 0, 1)} less load</span></div>
        ))}
        <div className="sub" style={{ paddingTop: 6 }}>A seasoned computer-run company works at {pct(K.stanceSkill.standard)} workforce skill. A new founder starts at {pct(K.skillNovice)}.</div>
      </div>
      <div className="sec"><h2>Education</h2><span>test panel · paid from your own cash · kept across companies</span></div>
      <div className="pad">
        <div className="kv"><span>Your own cash</span><span>{usd(s.personal.cash)}</span></div>
        <div className="kv"><span>Studying now</span><span>{fo.study ? `${E.courseName(fo.study.level)} in ${DOMAIN_NAMES[fo.study.domain]} · ${fo.study.ticksLeft} weeks left` : 'nothing'}</span></div>
        {(Object.keys(DOMAIN_NAMES) as IndustryDomain[]).map((d) => {
          const e = fo.education?.[d];
          const open = E.coursesOpen(s, d).filter((c) => c.level !== E.SECURITIES); // capital-markets: that one is in its own panel
          const have = [...(e?.held ?? []).map((l) => K.courses[l - 1].name), ...(e?.continuing ? [`continuing education x${e.continuing}`] : [])];
          return (
            <div className="ctl" style={{ padding: '4px 0', gridTemplateColumns: `minmax(0, 1fr)${' auto'.repeat(open.length)}` }} key={d}>
              <span><span className="t1">{DOMAIN_NAMES[d]} <span className="muted">· level {(fo.expertise[d] ?? 0).toFixed(1)} · {pct(relief[d] ?? 0, 1)} less load</span></span>
                <span className="t2">{have.length ? have.join(', ') : 'no course yet'} · open: {open.map((c) => `${c.name} ${usd(c.tuition)}, ${c.ticks} weeks, +${c.xp} levels`).join(' · ')}</span></span>
              {open.map((c) => (
                <button className="btn" key={c.level} title={`${c.name}: ${usd(c.tuition)}, ${c.ticks} weeks, +${c.xp} levels`} disabled={!!fo.study || c.tuition > s.personal.cash} onClick={() => onReset(E.enroll(s, d, c.level))}>{c.name.split(' ')[0].toUpperCase()}</button>
              ))}
            </div>
          );
        })}
        <div className="sub" style={{ paddingTop: 6 }}>Experience in an industry comes from running a company there and from study, and takes up to {pct(K.expertiseReliefMax)} off the load of its Employees and buildings. One course at a time. The industry you know best counts in full and each further one {pct(K.educationFocus)} of the one before. Continuing education opens after the advanced degree and costs {pct(K.continuing.growth - 1)} more each time you take it, in any industry.</div>
      </div>
      <div className="sec"><h2>Reset the company</h2><span>{fo.resets.length} so far</span></div>
      <div className="pad">
        <div className="kv"><span>Buildings and stock sell for</span><span>{usd(p.assets + p.stock)}</span></div>
        <div className="kv"><span>Company cash, less what it owes</span><span>{usd(p.cash - p.debts)}</span></div>
        <div className="kv"><span>Left for you</span><span>{usd(p.proceeds)}{p.shortfall > 0 ? ` · lenders lose ${usd(p.shortfall)}` : ''}</span></div>
        <div className="kv"><span>Skill growth this run</span><span>{pct(p.growth, 1)}</span></div>
        <div className="kv"><span>Bonus</span><span className={p.eligible ? 'good' : 'amber'}>{p.eligible ? `+${pct(p.points, 1)} learning speed` : `none yet: ${p.weeksAtCap} of ${K.resetGateWeeks} weeks at ${pct(K.resetGateRatio)} of the cap or more`}</span></div>
        <div className="ctl" style={{ padding: '8px 0' }}>
          <span><span className="t1">Give up cash for a larger bonus</span><span className="t2">{usd(p.given)} given · bonus x{(1 + K.resetCashTopUp * Math.pow(give / 100, K.resetCashPower)).toFixed(2)}</span></span>
          <button className="step" aria-label="Give up less cash" onClick={() => setGive(Math.max(0, give - 5))}>−</button><span className="v">{give}%</span>
          <button className="step" aria-label="Give up more cash" onClick={() => setGive(Math.min(100, give + 5))}>+</button>
        </div>
        {E.SPANS.map((k) => (
          <div className="ctl" style={{ padding: '4px 0' }} key={k}>
            <span><span className="t1">{E.SPAN_NAMES[k]}</span><span className="t2">share of the bonus · gains +{pct(p.gained[k], 1)} speed</span></span>
            <button className="step" aria-label={`Less bonus to ${E.SPAN_NAMES[k]}`} onClick={() => setW({ ...w, [k]: Math.max(0, w[k] - 1) })}>−</button><span className="v">{w[k]}</span>
            <button className="step" aria-label={`More bonus to ${E.SPAN_NAMES[k]}`} onClick={() => setW({ ...w, [k]: w[k] + 1 })}>+</button>
          </div>
        ))}
        <div className="kv"><span>Exit tax <span className="muted">· on cash above {usd(E.restartAllowance(fo.skills))}, your own included</span></span><span>{usd(p.tax)}</span></div>
        <div className="kv"><span>You take home</span><span>{usd(p.payout)}</span></div>
        <div className="sub" style={{ paddingTop: 6 }}>Resetting sells every building at {pct(K.resetAssetFloor)} of book value, pays the debts and closes the company. Skills, expertise and your own money stay. The new company starts with {usd(startCash)} from your cash.</div>
      </div>
      <div className="acts">{confirm
        ? <><button className="btn pri" onClick={() => { setConfirm(false); onReset(E.resetCompany(s, { give: give / 100, weights: w })); }}>CONFIRM RESET</button><button className="btn" onClick={() => setConfirm(false)}>CANCEL</button></>
        : <button className="btn" onClick={() => setConfirm(true)}>RESET COMPANY</button>}</div>
    </>
  );
}
