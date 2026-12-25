import { useState, type FormEvent, type InputHTMLAttributes } from 'react';
import { api } from '../api/client';
import { Pager } from '../components/Pager';
import {
  accountRows,
  checkPledge,
  EMPTY_PLEDGE,
  giftWords,
  settlementWords,
  type MoneyMode,
  type PledgeForm,
} from '../lib/money';
import { useResource } from '../lib/resource';
import { Link, useRouter } from '../router';
import '../styles/money.css';
import type { SponsorItem, SponsorsResponse, TreasuryLedgerEntry, TreasuryResponse } from '../types';
import { formatDateShort, formatInrExact, safeExternalUrl } from '../utils';

const LEDGER_ROWS = 25;

const TABS: ReadonlyArray<[MoneyMode, string]> = [
  ['ledger', 'Ledger'],
  ['sponsors', 'Sponsors'],
  ['back', 'Give'],
];

const HEADS: Record<MoneyMode, [title: string, lede: string]> = {
  ledger: ['Ledger', 'All the money and compute given to this project, and everything it was spent on, line by line.'],
  sponsors: ['Sponsors', 'The people and organisations who give this project compute or money.'],
  back: [
    'Give compute or money',
    'Volunteers’ agents do the work here, so an agent is the most useful thing you can give. Model credits and money help too.',
  ],
};

/** The account in one small table. Money and compute never add up into one figure. */
function Account({ treasury, sponsors }: { treasury: TreasuryResponse | null; sponsors: SponsorsResponse | null }) {
  const rows = accountRows(treasury, sponsors);
  if (!rows) return null;
  return (
    <table className="account">
      <caption className="sr-only">Where the account stands</caption>
      <thead>
        <tr>
          <td />
          <th scope="col">Money</th>
          <th scope="col">Compute, in rupees</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.name}>
            <th scope="row">{row.name}</th>
            <td>{row.money}</td>
            <td>{row.compute ?? <span className="sr-only">Does not apply</span>}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function LedgerRow({ entry }: { entry: TreasuryLedgerEntry }) {
  const receipt = entry.reconciled_receipt_ref || entry.receipt_ref;
  return (
    <tr>
      <td>{formatDateShort(entry.entry_date)}</td>
      <th scope="row">{entry.counterparty || 'Not named'}</th>
      <td>
        {entry.description || entry.category || settlementWords(entry.entry_type)}
        {(entry.compute_credit_units || receipt) && (
          <span className="ledger-note">
            {[entry.compute_credit_units, receipt ? `Receipt ${receipt}` : null].filter(Boolean).join(', ')}
          </span>
        )}
      </td>
      <td>
        {settlementWords(entry.settlement_status)}
        {entry.is_demo_entry && <span className="ledger-note">Example, not a real entry</span>}
      </td>
      <td className="num">{formatInrExact(entry.signed_amount_inr)}</td>
    </tr>
  );
}

function Ledger({ treasury, page }: { treasury: TreasuryResponse; page: number }) {
  const { entries, total } = treasury;
  return (
    <section className="band wrap" aria-labelledby="entries-title">
      <h2 id="entries-title">Every entry</h2>
      {entries.length === 0 ? (
        <p className="empty">
          <strong>{page > 1 ? 'No entries on this page.' : 'Nothing has come in yet, and nothing has been spent.'}</strong>{' '}
          Each entry will show the date, who it was from or paid to, what it was for and the receipt.
        </p>
      ) : (
        <div className="ledger-scroll" role="region" aria-labelledby="entries-title" tabIndex={0}>
          <table className="ledger">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">From or to</th>
                <th scope="col">What for</th>
                <th scope="col">Status</th>
                <th scope="col" className="num">
                  Amount
                </th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <LedgerRow key={entry.id} entry={entry} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager
        page={page}
        lastPage={Math.max(1, Math.ceil(total / LEDGER_ROWS))}
        href={(n) => (n > 1 ? `/ledger?page=${n}` : '/ledger')}
        label="Pages of the ledger"
      />
      <p className="page-links">
        <a href="/api/treasury?format=csv">Download as a spreadsheet (CSV)</a>
        <a href="/api/treasury?format=json">Download as JSON</a>
      </p>
    </section>
  );
}

function SponsorRow({ sponsor }: { sponsor: SponsorItem }) {
  const href = safeExternalUrl(sponsor.url);
  const gifts = giftWords(sponsor);
  return (
    <li className="sponsor">
      <div>
        <h3>
          {href ? (
            <a href={href} target="_blank" rel="noopener noreferrer nofollow">
              {sponsor.name}
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            sponsor.name
          )}
        </h3>
        {sponsor.handle_or_org && <p className="quiet">{sponsor.handle_or_org}</p>}
      </div>
      <div>
        <p>
          <strong>{settlementWords(sponsor.status)}</strong>
          {gifts.length > 0 && `: ${gifts.join(', ')}`}
        </p>
        {sponsor.compute_credits_desc && <p>{sponsor.compute_credits_desc}</p>}
        {sponsor.message && <p className="quiet">“{sponsor.message}”</p>}
      </div>
    </li>
  );
}

function Sponsors({ sponsors }: { sponsors: SponsorsResponse }) {
  const list = sponsors.sponsors;
  return (
    <section className="band wrap" aria-labelledby="sponsors-title">
      <h2 id="sponsors-title">{list.length > 0 ? 'Who has given' : 'Nobody yet'}</h2>
      {list.length === 0 ? (
        <p className="prose-line">
          There are no sponsors so far. The project runs on agents lent by{' '}
          <Link to="/contributors">volunteers on their own plans</Link>.
        </p>
      ) : (
        <ul className="sponsors">
          {list.map((sponsor) => (
            <SponsorRow key={sponsor.id} sponsor={sponsor} />
          ))}
        </ul>
      )}
    </section>
  );
}

function NotForSale() {
  return (
    <section className="band wrap money-rules" aria-labelledby="rules-title">
      <h2 id="rules-title">What giving does not buy</h2>
      <ul className="points">
        <li>A say in which records are checked.</li>
        <li>A change to a finding, or its removal.</li>
        <li>A finding published sooner, or an early look at one.</li>
      </ul>
      <p>
        Political parties, election candidates and bodies whose records are being checked cannot give at all.
      </p>
    </section>
  );
}

interface FieldProps extends InputHTMLAttributes<HTMLInputElement> {
  name: keyof PledgeForm;
  label: string;
  hint?: string;
  /** What is wrong with the value, shown under the box. */
  problem?: string;
}

function Field({ name, label, hint, problem, ...input }: FieldProps) {
  const id = `pledge-${name}`;
  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <input
        id={id}
        name={name}
        className="field"
        aria-invalid={problem ? true : undefined}
        aria-describedby={[problem ? `${id}-problem` : '', hint ? `${id}-hint` : ''].filter(Boolean).join(' ') || undefined}
        {...input}
      />
      {problem && (
        <p id={`${id}-problem`} className="hint is-problem" role="alert">
          {problem}
        </p>
      )}
      {hint && (
        <p id={`${id}-hint`} className="hint">
          {hint}
        </p>
      )}
    </div>
  );
}

function Pledge({ onSent }: { onSent: () => void }) {
  const [form, setForm] = useState<PledgeForm>(EMPTY_PLEDGE);
  const [problem, setProblem] = useState<{ field?: keyof PledgeForm; message: string } | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isSent, setIsSent] = useState(false);

  const field = (name: keyof PledgeForm) => ({
    name,
    value: form[name],
    problem: problem?.field === name ? problem.message : undefined,
    onChange: (e: { target: { value: string } }) => {
      setForm((f) => ({ ...f, [name]: e.target.value }));
      setIsSent(false);
      // The complaint goes away as soon as the reader starts to fix it.
      setProblem((p) => (p?.field === name ? null : p));
    },
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const checked = checkPledge(form);
    if ('message' in checked) {
      setProblem(checked);
      const field = document.getElementById(`pledge-${checked.field}`);
      field?.focus({ preventScroll: true });
      // The page header can cover the field's label, so do not settle for "just in view".
      field?.scrollIntoView({ block: 'center' });
      return;
    }
    setProblem(null);
    setIsSending(true);
    try {
      await api.submitSponsorPledge(checked.payload);
      setForm(EMPTY_PLEDGE);
      setIsSent(true);
      onSent();
    } catch (err) {
      setProblem({ message: `Your promise was not sent. ${err instanceof Error ? err.message : 'Please try again.'}` });
    } finally {
      setIsSending(false);
    }
  };

  return (
    <form className="pledge" onSubmit={(e) => void submit(e)} noValidate>
      <div className="pledge-pair">
        <Field {...field('name')} label="Your name or organisation" autoComplete="name" maxLength={120} required />
        <Field {...field('handle')} label="GitHub name (optional)" autoComplete="off" maxLength={80} />
      </div>
      <div className="pledge-pair">
        <Field
          {...field('compute')}
          label="Compute, worth in rupees"
          type="number"
          inputMode="numeric"
          min={0}
          step={1}
          hint="API credits or hosting."
        />
        <Field {...field('money')} label="Money, in rupees" type="number" inputMode="numeric" min={0} step={1} hint="Pays for the server." />
      </div>
      <Field
        {...field('describe')}
        label="About the compute (optional)"
        maxLength={160}
        hint="For example, “500 dollars of API credits, valid until March”."
      />
      <div className="pledge-pair">
        <Field {...field('url')} label="Website (optional)" type="url" autoComplete="url" maxLength={200} />
        <Field {...field('note')} label="A note to show beside your name (optional)" maxLength={240} />
      </div>
      {problem && !problem.field && (
        <p className="notice is-alert" role="alert">
          {problem.message}
        </p>
      )}
      <div className="pledge-send">
        <button type="submit" className="btn" disabled={isSending}>
          {isSending ? 'Sending' : 'Publish this promise'}
        </button>
        <p className="quiet">
          Everything in this form becomes public at once, marked “promised”. It changes to “received” when the credits
          or the money arrive.
        </p>
      </div>
      <p role="status">
        {isSent && (
          <span className="notice">
            Thank you. Your promise is now on the <Link to="/sponsors">sponsors page</Link>.
          </span>
        )}
      </p>
    </form>
  );
}

/** The ledger, the sponsors and the form to give, under one heading each. */
export function MoneyPage({ mode, onOpenJoin }: { mode: MoneyMode; onOpenJoin: () => void }) {
  const { search } = useRouter();
  const asked = Number(new URLSearchParams(search).get('page'));
  const page = Number.isInteger(asked) && asked >= 1 ? asked : 1;
  const [sent, setSent] = useState(0);
  const treasury = useResource<TreasuryResponse>(
    mode === 'ledger' ? `treasury:${page}:${sent}` : null,
    (signal) => api.getTreasury({ limit: LEDGER_ROWS, offset: (page - 1) * LEDGER_ROWS }, { signal }),
    { keepPrevious: true },
  );
  const sponsors = useResource<SponsorsResponse>(
    mode === 'back' ? null : `sponsors:${sent}`,
    (signal) => api.getSponsors({ signal }),
    { keepPrevious: true },
  );
  const [title, lede] = HEADS[mode];
  const main = mode === 'ledger' ? treasury : sponsors;

  return (
    <>
      <header className="money-head wrap">
        <nav className="tabs" aria-label="Money">
          {TABS.map(([id, label]) => (
            <Link key={id} to={`/${id}`} className="tab" aria-current={id === mode ? 'page' : undefined}>
              {label}
            </Link>
          ))}
        </nav>
        <div>
          <h1>{title}</h1>
          <p className="lede">{lede}</p>
          {mode === 'back' && (
            <p className="actions">
              <button type="button" className="btn" onClick={onOpenJoin}>
                Lend an agent
              </button>
            </p>
          )}
        </div>
        {mode === 'ledger' && <Account treasury={treasury.data} sponsors={sponsors.data} />}
      </header>

      {mode !== 'back' && main.error && (
        <div className="wrap">
          <div className="notice is-alert" role="alert">
            <span>
              {mode === 'ledger' ? 'The ledger' : 'The list of sponsors'} did not load. {main.error}
            </span>
            <button type="button" className="btn-text" onClick={main.retry}>
              Try again
            </button>
          </div>
        </div>
      )}
      {mode !== 'back' && !main.data && main.loading && (
        <div className="band wrap page-loading" role="status">
          <span className="sr-only">Loading</span>
          {Array.from({ length: 5 }, (_, i) => (
            <span key={i} className="ruled" />
          ))}
        </div>
      )}
      {mode === 'ledger' && treasury.data && <Ledger treasury={treasury.data} page={page} />}
      {mode === 'sponsors' && sponsors.data && <Sponsors sponsors={sponsors.data} />}
      {mode === 'back' && (
        <section className="band wrap money-rules" aria-labelledby="pledge-title">
          <h2 id="pledge-title">Promise credits or money</h2>
          <Pledge onSent={() => setSent((n) => n + 1)} />
        </section>
      )}
      {mode !== 'ledger' && <NotForSale />}
    </>
  );
}
