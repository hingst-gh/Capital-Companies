/** Where the emailed code is typed. */
import { useRef } from 'react';
import { DoorPage, Title, Wide } from './parts.tsx';
import { newCodeWait } from './rules.ts';

const PLACES = [0, 1, 2, 3, 4, 5];

export function CodePage({ email, code, setCode, error, notice, wrong, shut, busy, wait, check, again, back }: {
  email: string; code: string; setCode: (code: string) => void;
  error: string; /** Said when all is well, such as that a new code is on its way. */ notice: string; /** The error is about the code, so its field is marked. */ wrong: boolean;
  /** No code can be checked now. */ shut: boolean; busy: boolean;
  /** Milliseconds until a new code may be asked for. */ wait: number;
  check: () => void; again: () => void; back: () => void;
}) {
  const field = useRef<HTMLInputElement>(null), later = newCodeWait(wait);
  // The digits are drawn apart from the field, so its cursor is kept where the drawn one is: at the end.
  const toEnd = () => { const f = field.current; if (f && f.selectionStart === f.selectionEnd && f.selectionEnd !== f.value.length) f.setSelectionRange(f.value.length, f.value.length); };
  return (
    <DoorPage back={back}>
      <Title quiet under={<>We sent six digits to <b>{email}</b>. They work for 10 minutes.</>}>Enter your code</Title>
      <form onSubmit={(e) => { e.preventDefault(); check(); field.current?.focus(); }}>
        <div><label htmlFor="code">Six-digit code</label>
          <div className={'digits' + (wrong ? ' wrong' : '')}>
            <input id="code" ref={field} type="text" inputMode="numeric" autoComplete="one-time-code" autoFocus required aria-invalid={wrong} aria-describedby={error ? 'code-error' : undefined} value={code} onSelect={toEnd} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} />
            <div aria-hidden="true">{PLACES.map((n) => <span key={n} className={n < code.length ? 'filled' : n === code.length ? 'next' : ''}>{code[n]}</span>)}</div>
          </div>
          {error && <p id="code-error" className="wrong" role="alert">{error}</p>}
          {!error && notice && <p className="fine" role="status">{notice}</p>}
        </div>
        <Wide type="submit" pri disabled={busy || shut || code.length < 6}>CHECK CODE</Wide>
      </form>
      <div className="code-more"><button className="link" disabled={busy || wait > 0} onClick={() => { again(); field.current?.focus(); }}><span>Send a new code</span>{later && <small>{later}</small>}</button><button className="link" onClick={back}><span>Change address</span></button></div>
    </DoorPage>
  );
}
