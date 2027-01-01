/** MKTS > RIVALS: the other companies of the realm, each with what it publishes. A row opens the company's page. Figures come from engine/companyView.ts. */
import * as E from '../engine/index.ts';
import type { GameState } from '../engine/index.ts';
import { SHORT_INDUSTRY } from './Company.tsx';
import type { OpenCompany } from './Company.tsx';
import { Grade } from './MeScreens.tsx';
import { Row, Sec, Table, money, monthYear, price } from './kit.tsx';
import type { Cell } from './kit.tsx';

/** An amount set smaller when it is too long for its column, as with exact numbers on a narrow phone. */
const fit = (text: string, most: number) => (text.length > most ? <span style={{ fontSize: 10.5 }}>{text}</span> : text);

export function Rivals({ s, openCompany }: { s: GameState; openCompany: OpenCompany }) {
  const rows = E.rivalRows(s), closed = rows.find((c) => c.books)?.books;
  // Whole dollars, when the player asked for them, take room from the names.
  const long = rows.some((c) => c.books && Math.max(money(c.books.revenue).length, money(c.books.netIncome).length) > 10), width = long ? [33, 23, 25, 19] : [40, 20, 23, 17];
  const none: Cell = { text: '–', tone: 'muted' };
  return (
    <>
      <Sec title="Companies" right={closed ? `${closed.monthsCovered < 12 ? 'closed' : '12'} months to ${monthYear(E.dateOf(closed.toTick))} close` : 'no month closed yet'} />
      <Table cols={[['Company', width[0]], ['Sales', width[1]], ['Net profit', width[2]], ['Price', width[3]]]}>
        {rows.map((c) => {
          const b = c.books, young = b && b.monthsCovered < 12 ? `in ${b.monthsCovered} mo` : undefined;
          return <Row key={c.key} tap={() => openCompany({ key: c.key, from: 'RIVALS', start: 'total' })}
            head={{ text: <>{c.name}{c.rating && <> <Grade name={c.rating} /></>}</>, sub: [c.industry && (SHORT_INDUSTRY[c.industry] ?? c.industryName), c.runBy === 'computer' ? 'computer-run' : 'another player'].filter(Boolean).join(' · ') }}
            cells={[b ? { text: fit(money(b.revenue), 8), sub: young } : none, b ? { text: fit(money(b.netIncome), 9), sub: young, tone: b.netIncome >= 0 ? 'good' : 'bad' } : none, !c.listed ? { text: 'private', tone: 'muted' } : c.price === null ? 'none' : { text: fit(c.price < 1000_00 ? price(c.price) : money(c.price), 7) }]} />;
        })}
      </Table>
      {!rows.length && <div className="pad sub">There are no other companies in this realm.</div>}
      <p className="sub pad" style={{ margin: 0 }}>Listed companies publish their books when a month closes; private ones publish nothing. Share prices are live. Computer-run companies follow the same rules as yours: they build, hire, pay wages and tax, and sell to the same households.</p>
    </>
  );
}
