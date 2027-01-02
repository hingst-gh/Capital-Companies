/**
 * What the tour draws where a new player has nothing yet: small still pictures of the real screens, made of the same class names, which both apps have in
 * `src/app/app.css`. The names and figures are made up. Nothing here may be taken from the game's own numbers, and nothing in it can be pressed.
 * The places the tour points at carry `data-help="ex-…"`.
 */
import type { CSSProperties, ReactNode } from 'react';

const Chev = () => <svg aria-hidden="true" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ flex: '0 0 auto' }}><path d="M9 6l6 6-6 6" /></svg>;
const Sec = ({ title, right, tight }: { title: string; right?: string; tight?: boolean }) => <div className={'sec' + (tight ? ' tight' : '')}><h2>{title}</h2>{right && <span>{right}</span>}</div>;
const Figures = ({ id, of }: { id?: string; of: [label: string, value: string, small: string][] }) => (
  <div className="kpis" data-help={id}>{of.map(([label, value, small]) => <div className="kpi" key={label}><span className="lbl">{label}</span><b>{value}</b><i>{small}</i></div>)}</div>
);
const Button = ({ kind, children }: { kind: string; children: ReactNode }) => <button type="button" tabIndex={-1} className={kind}>{children}</button>;
/** A setting with its minus and plus, or without them. */
const Setting = ({ id, name, note, value, still }: { id?: string; name: ReactNode; note: string; value: ReactNode; still?: boolean }) => (
  <div className="ctl" data-help={id}>
    <span><span className="t1">{name}</span><span className="t2">{note}</span></span>
    {still ? <span /> : <Button kind="step">−</Button>}<span className="v">{value}</span>{still ? <span /> : <Button kind="step">+</Button>}
  </div>
);
type Cell = ReactNode | { text: string; small?: string; tone?: string };
const parts = (c: Cell): { text: ReactNode; small?: string; tone?: string } => (c !== null && typeof c === 'object' && 'text' in c ? c : { text: c as ReactNode });
/** A table with fixed widths, as LAND, FUNDING and ME have it. */
const Table = ({ cols, rows, low }: { cols: [name: string, width: number][]; rows: Cell[][]; low?: boolean }) => (
  <div className="tw fx"><table className={'t fx' + (low ? ' low' : '')}>
    <colgroup>{cols.map(([name, width]) => <col key={name} style={{ width: `${width}%` }} />)}</colgroup>
    <thead><tr>{cols.map(([name]) => <th scope="col" key={name}>{name}</th>)}</tr></thead>
    <tbody>{rows.map((row, r) => <tr key={r}>{row.map((cell, n) => {
      const { text, small, tone } = parts(cell), inside = <>{text}{small && <small>{small}</small>}</>;
      return n ? <td key={n} className={tone}>{inside}</td> : <th key={n} scope="row">{inside}</th>;
    })}</tr>)}</tbody>
  </table></div>
);
const Part = ({ id, children }: { id: string; children: ReactNode }) => <div data-help={id} style={{ flex: 'none' }}>{children}</div>;
const name: CSSProperties = { fontSize: 13, fontWeight: 600 };

const Exceptions = () => {
  const row = (role: string, color: string, title: string, note: string, amount: string, tone: string) => (
    <div className="xrow"><span className="badge" style={{ color: `var(--${color})` }}>{role}</span><span style={{ minWidth: 0 }}><span className="t">{title}</span><span className="n">{note}</span></span><span className={'mono ' + tone} style={{ fontSize: 12, fontWeight: 600 }}>{amount}</span><span /></div>
  );
  return (
    <Part id="ex-exceptions">
      <Sec title="Exceptions · by severity" />
      <div className="rows">
        {row('CPO', 'cpo', 'Yeast supply short', 'The bakery could not buy all it needs, and makes less bread.', 'watch', 'amber')}
        {row('CMO', 'cmo', 'Bread: weak demand', 'Some of what was made did not find a buyer at this price.', '−900', 'bad')}
      </div>
    </Part>
  );
};

const Land = () => (
  <>
    <Part id="ex-held"><Sec title="Land held" tight />
      <Table cols={[['City and district', 43], ['Units', 14], ['Worth', 22], ['A week', 21]]} rows={[
        [{ text: 'Example City, Industrial', small: 'bought · empty' }, '20.0', '$50.0k', { text: '$30', small: 'tax' }],
        [{ text: 'Example City, Downtown', small: 'rented · Example Bakery' }, '5.0', '–', { text: '$90', small: 'rent' }],
      ]} /></Part>
    <Part id="ex-survey"><Sec title="Surveys" right="one find" tight />
      <Table cols={[['Search', 43], ['Grade', 16], ['Deposit', 21], ['Weeks', 20]]} rows={[
        [{ text: 'Wheat, Example City', small: 'found · good soil' }, { text: '120%', tone: 'good' }, '–', 'ready'],
        [{ text: 'Iron, Example City', small: 'still searching' }, '–', '–', 'soon'],
      ]} /></Part>
  </>
);

const Sites = () => {
  const row = (id: string | undefined, site: string, makes: string, tag: string, util: string, cond: string, contrib: string, tone: string) => (
    <tr data-help={id}><th scope="row"><span style={name}>{site}</span><br /><span className="tag muted">{makes}</span>{tag && <span className="tag bad"> {tag}</span>}</th><td>{util}</td><td>{cond}</td><td className={tone} style={{ fontWeight: 600 }}>{contrib}</td><td className="muted"><Chev /></td></tr>
  );
  return (
    <>
      <Figures of={[['Sites', '2', '2 products'], ['Avg util', '80%', 'of full'], ['Employees', '15.0', 'in both'], ['CU load', '12/40', 'has room']]} />
      <div className="tw" style={{ paddingTop: 4 }} data-help="ex-list"><table className="t">
        <thead><tr><th scope="col">Facility</th><th scope="col">Util</th><th scope="col">Cond</th><th scope="col">Contrib</th><th scope="col" style={{ width: 14 }} /></tr></thead>
        <tbody>
          <tr className="grp-row"><th scope="rowgroup" colSpan={3}>Example City</th><td colSpan={2}>2 SITES</td></tr>
          {row('ex-row', 'Example Bakery L1', 'Bread', '', '90%', 'Q60', '5.0k', 'good')}
          {row(undefined, 'Example Mill L1', 'Flour', 'input short', '70%', 'Q55', '−1.0k', 'bad')}
        </tbody>
      </table></div>
    </>
  );
};

/** `say` turns "tap" into "click" where a mouse is used, as in the texts of the help. */
interface Body { say: (text: string) => string }
const Building = ({ say }: Body) => (
  <>
    <Part id="ex-figures">
      <div className="pad" style={{ borderBottom: '1px solid var(--line)' }}><span className="lbl" style={{ display: 'block' }}>OPS › SITES › Bread · Example City</span><span style={{ fontSize: 15, fontWeight: 600 }}>Example Bakery L1</span></div>
      <Figures of={[['Util', '90%', 'busy'], ['Machines', 'Q60', 'fair'], ['Q out', '65', 'of the bread'], ['Employees', '10.0', 'at work']]} />
      <Sec title="Last month" right="output at market price" />
      <Figures of={[['Output val', '30.0k', ''], ['Direct cost', '−25.0k', ''], ['Contrib', '5.0k', ''], ['Margin', '16.7%', '']]} />
    </Part>
    <Sec title="Settings" right="from next week" />
    <div className="rows">
      <Setting id="ex-employees" name="Employees" note="normal 12, with room for 20" value="10.0" />
      <Setting id="ex-machines" name={<>Machines · Ovens <span className="amber">›</span></>} note="Q60 on average" value="5 of 6" still />
      <Setting name="Pay stance" note="pays what others pay" value="standard" />
      <Setting name="Upkeep" note="slows the wear of the machines" value="80%" />
    </div>
    <Part id="ex-goods"><Sec title="Inputs and output" right={say('tap a line for its limits or price')} />
      <div className="tw"><table className="t">
        <thead><tr>{['Item', 'Stock', 'Need/w', 'Bid', 'Mkt'].map((h) => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Flour · in <span className="amber">›</span></th><td>40</td><td>20</td><td>51.00</td><td>50.00</td></tr>
          <tr><th scope="row">Yeast · in <span className="amber">›</span></th><td className="bad">1</td><td>5</td><td>20.00</td><td>21.00</td></tr>
          <tr><th scope="row" className="good">Bread · out <span className="amber">›</span></th><td>8</td><td>sold 90</td><td>80.00</td><td>82.00</td></tr>
        </tbody>
      </table></div></Part>
    <Sec title="Upgrades" right="a slot is free" />
    <div className="rows"><div className="ctl"><span><span className="t1">A better oven hall</span><span className="t2">an improvement that fits this kind of building</span></span><span /><Button kind="lnk">add</Button><span /></div></div>
  </>
);

const Prices = () => (
  <>
    <Sec title="Ask vs market" right="prices publish next week" />
    <div className="rows">
      <Setting id="ex-ask" name="Bread" note="our price 82.00 · mkt 80.00 · Q65 · sold 90 of 100 made · cost 70.00" value="+2.5%" />
      <Setting name="Fixed price" note="off: our price follows the going price" value="off" />
      <Setting name="Flour" note="our price 50.00 · mkt 50.00 · Q55 · sold 60 of 60 made · cost 45.00" value="0%" />
    </div>
    <Sec title="Unsold stock to hold" right="production stops at the limit" />
    <div className="rows"><Setting name="Bread" note="in stock 10 · stops at 300 unsold" value="3 wk" /></div>
  </>
);

const Team = () => (
  <Part id="ex-team"><Sec title="Executives" right="$310 a week" />
    <div className="tw"><table className="t targets">
      <thead><tr>{['Executive', 'Level', 'Pay a wk', 'Next level'].map((h) => <th scope="col" key={h}>{h}</th>)}</tr></thead>
      <tbody>
        <tr><th scope="row">COO<span className="tag muted">buildings, upkeep, soil and deposits</span></th><td>1</td><td>$310</td><td>$9.0k<small>in 2 weeks</small></td></tr>
        <tr><th scope="row">CPO<span className="tag muted">buying, stock and freight</span></th><td className="muted">clerk</td><td className="muted">–</td><td>$5.0k<small>open</small></td></tr>
      </tbody>
    </table></div></Part>
);
const Stock = () => (
  <>
    <Part id="ex-targets"><Sec title="Stock targets" right="what stores and services hold" />
      <div className="tw"><table className="t targets">
        <thead><tr>{['Good', 'On hand', 'Target', 'Next wk'].map((h) => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>
          <tr className="grp-row"><th scope="rowgroup" colSpan={4}>Example Store · on the shelves</th></tr>
          <tr><th scope="row">Bread<span className="tag muted">fine</span></th><td>12</td><td>10–15</td><td>8</td></tr>
          <tr><th scope="row">Honey<span className="tag bad">ran out last week</span></th><td>0</td><td>2–3</td><td>5</td></tr>
        </tbody>
      </table></div></Part>
    <Part id="ex-warehouse"><Sec title="Warehouse" right="value 3.1k" />
      <div className="tw"><table className="t">
        <thead><tr>{['Item', 'Qty', 'Q', 'Cost'].map((h) => <th scope="col" key={h}>{h}</th>)}</tr></thead>
        <tbody>
          <tr><th scope="row">Flour<span className="muted" style={{ display: 'block', fontSize: 10 }}>Example City 40</span></th><td>40</td><td>55</td><td>2.0k</td></tr>
          <tr><th scope="row">Bread<span className="muted" style={{ display: 'block', fontSize: 10 }}>Example City 10</span></th><td>10</td><td>65</td><td>700</td></tr>
        </tbody>
      </table></div></Part>
    <Part id="ex-buying"><Sec title="Buying" right="CPO · how much, at what price and Q" />
      <div className="rows">
        <Setting name="Bread" note="input par · weeks of supply kept on hand" value="3 wk" />
        {[['Flour', 'max 55.00 · min Q50', '3/4', ''], ['Yeast', 'max 20.00 · min any Q', '0/2', 'bad']].map(([item, limits, offers, tone]) => (
          <div className="xrow" key={item}><span className="badge" style={{ color: 'var(--cpo)' }}>CPO</span><span style={{ minWidth: 0 }}><span className="t">{item}</span><span className="n">{limits}</span></span><span className={'mono ' + tone} style={{ fontSize: 12, fontWeight: 600, textAlign: 'right' }}>{offers}<span className="muted" style={{ display: 'block', fontSize: 10, fontWeight: 400 }}>in reach</span></span><Chev /></div>
        ))}
      </div></Part>
  </>
);

const Compare = () => (
  <>
    <Sec title="Compare buildings" right="last month" />
    <div className="tw" data-help="ex-compare"><table className="t">
      <thead><tr><th scope="col">Line</th><th scope="col" className="amber">Bakery</th><th scope="col" className="amber">Mill</th></tr></thead>
      <tbody>{([['Output value', '30.0k', '12.0k'], ['Materials', '−14.0k', '−9.0k'], ['Wages', '−9.0k', '−3.0k'], ['Upkeep and the rest', '−2.0k', '−1.0k'], ['Contribution', '5.0k', '−1.0k'], ['Margin', '16.7%', '−8.3%'], ['Employees', '10.0', '5.0'], ['Utilisation', '90%', '70%']] as const).map(([line, a, b]) => (
        <tr key={line} className={line === 'Contribution' ? 'b' : ''}><th scope="row">{line}</th><td className={line === 'Contribution' ? 'good' : ''}>{a}</td><td className={/^(Contribution|Margin)$/.test(line) ? 'bad' : ''}>{b}</td></tr>
      ))}</tbody>
    </table></div>
  </>
);

const Bond = () => (
  <Part id="ex-bond"><Sec title="Money borrowed" right="$150.0k in all" tight />
    <Table cols={[['Source', 32], ['Owed', 22], ['Rate', 13], ['Next pay', 18], ['Left', 15]]} rows={[
      [{ text: 'Credit line', small: 'repay any time' }, '$50.0k', '5.0%', { text: '$50', small: 'each wk' }, 'open'],
      [{ text: 'Example bond', small: 'held by investors' }, '$100.0k', '6.0%', { text: '$1.5k', small: 'in 5 wk' }, '2 yr'],
    ]} /></Part>
);
const Shares = () => (
  <Part id="ex-shares"><Sec title="Shares, $10.00 each" right="+5.0% in a year" tight />
    <Table cols={[['Holder', 27], ['Shares', 20], ['Part', 14], ['Worth', 21], ['Paid / yr', 18]]} rows={[
      ['You', '80,000', '80%', '$800.0k', '$4.0k'],
      ['Investors', '20,000', '20%', '$200.0k', '$1.0k'],
    ]} /></Part>
);
const Wealth = () => (
  <Part id="ex-owned"><Sec title="What you own" right="at today's price" tight />
    <Table cols={[['Item', 39], ['Worth', 23], ['Share', 15], ['A year', 23]]} rows={[
      [{ text: 'Own cash', small: 'ready to spend' }, '$20.0k', '10.0%', '–'],
      [{ text: 'Your company stake', small: 'all of it · at book value' }, '$170.0k', '85.0%', { text: '$0', small: '0.0%' }],
      [{ text: 'Example Mills', small: 'shares of another company' }, '$10.0k', '5.0%', { text: '$300', small: '3.0%' }],
    ]} /></Part>
);

/** By the name a step of the tour gives. */
export const EXAMPLES: Record<string, (p: Body) => ReactNode> = { exceptions: Exceptions, land: Land, sites: Sites, building: Building, prices: Prices, stock: Stock, team: Team, compare: Compare, bond: Bond, shares: Shares, wealth: Wealth };

/** An example in its place over the page, marked so that nobody takes it for their own company. */
export function Example({ name, style, say = (text) => text }: { name: string; style: CSSProperties; say?: Body['say'] }) {
  const Shown = EXAMPLES[name];
  return <div data-help-example={name} className="help-example" role="group" aria-label="An example, not your own company" style={style}><div className="help-example-tag"><b>EXAMPLE</b><span>made up, not your company</span></div><Shown say={say} /></div>;
}
