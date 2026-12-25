import type { SponsorItem, SponsorPledgePayload, SponsorsResponse, TreasuryResponse } from '../types';
import { formatInrExact, safeExternalUrl } from '../utils';

export type MoneyMode = 'ledger' | 'sponsors' | 'back';

/** The hub's words for how far a gift or a payment has got, in plain ones. */
export function settlementWords(status: string): string {
  switch (status.trim().toLowerCase()) {
    case 'pledged':
    case 'in_kind_committed':
      return 'Promised';
    case 'received':
    case 'in_kind_fulfilled':
      return 'Received';
    case 'paid':
    case 'spent':
    case 'settled':
      return 'Paid';
    case 'cancelled':
    case 'void':
    case 'rejected':
      return 'Cancelled';
    default: {
      const words = status.replace(/[_-]+/g, ' ').trim();
      return words ? words.charAt(0).toUpperCase() + words.slice(1) : 'Recorded';
    }
  }
}

const dollars = (n: number) => `$${Math.round(n).toLocaleString('en-US')}`;

/** Rupees, dollars, or both when the hub holds both. Null when nothing was recorded in either. */
export function amountWords(inr?: number | null, usd?: number | null): string | null {
  const parts = [inr ? formatInrExact(inr) : null, usd ? dollars(usd) : null].filter(Boolean);
  return parts.length > 0 ? parts.join(' and ') : null;
}

export interface MoneyRow {
  name: string;
  money: string | null;
  compute: string | null;
}

/** Where the account stands, money and compute kept apart. Null until the hub has answered. */
export function accountRows(treasury: TreasuryResponse | null, sponsors: SponsorsResponse | null): MoneyRow[] | null {
  const sum = treasury?.summary;
  if (!sum && !sponsors) return null;
  const promised = sum?.committed_compute_inr ?? sponsors?.committed_compute_inr ?? sponsors?.unreviewed_in_kind_pledged_inr;
  const received = sum?.fulfilled_compute_inr ?? sponsors?.fulfilled_compute_inr ?? sponsors?.in_kind_compute_inr;
  const rows: MoneyRow[] = [
    {
      name: 'Promised',
      money: formatInrExact(sum?.pledged_inr ?? sponsors?.total_pledged_inr ?? 0),
      compute: amountWords(promised, sum?.committed_compute_usd ?? sponsors?.committed_compute_usd) ?? formatInrExact(0),
    },
    {
      name: 'Received',
      money: formatInrExact(sum?.received_cash_inr ?? sponsors?.received_cash_inr ?? 0),
      compute: amountWords(received, sum?.fulfilled_compute_usd ?? sponsors?.fulfilled_compute_usd) ?? formatInrExact(0),
    },
  ];
  if (sum) {
    rows.push({ name: 'Spent', money: formatInrExact(sum.total_outflow_inr), compute: null });
    rows.push({ name: 'Left', money: formatInrExact(sum.net_cash_balance_inr), compute: null });
  }
  return rows;
}

/** What a sponsor gave or promised, in words. */
export function giftWords(sponsor: SponsorItem): string[] {
  const received = amountWords(null, sponsor.fulfilled_compute_usd);
  const promised = amountWords(null, sponsor.committed_compute_usd);
  return [
    sponsor.amount_inr > 0 ? `${formatInrExact(sponsor.amount_inr)} in money` : null,
    sponsor.in_kind_value_inr > 0 ? `${formatInrExact(sponsor.in_kind_value_inr)} of compute` : null,
    received ? `${received} of compute received` : null,
    promised ? `${promised} of compute promised` : null,
  ].filter((part): part is string => Boolean(part));
}

export interface PledgeForm {
  name: string;
  handle: string;
  money: string;
  compute: string;
  describe: string;
  url: string;
  note: string;
}

export const EMPTY_PLEDGE: PledgeForm = { name: '', handle: '', money: '', compute: '', describe: '', url: '', note: '' };

/** Checks a pledge before it is sent. Returns what to send, or what to fix and where. */
export function checkPledge(
  form: PledgeForm,
): { payload: SponsorPledgePayload } | { field: keyof PledgeForm; message: string } {
  const name = form.name.trim();
  if (!name) return { field: 'name', message: 'Write your name, or the name of the organisation.' };
  const amount = (raw: string) => (raw.trim() ? Number(raw.trim()) : 0);
  const money = amount(form.money);
  if (!Number.isFinite(money) || money < 0) return { field: 'money', message: 'Write the amount as a number of rupees.' };
  const compute = amount(form.compute);
  if (!Number.isFinite(compute) || compute < 0) {
    return { field: 'compute', message: 'Write what the compute is worth as a number of rupees.' };
  }
  if (money <= 0 && compute <= 0 && !form.describe.trim()) {
    return { field: 'describe', message: 'Say what you are offering: an amount, or a few words about the compute.' };
  }
  const rawUrl = form.url.trim();
  const url = rawUrl ? safeExternalUrl(rawUrl) : null;
  if (rawUrl && !url) return { field: 'url', message: 'The website must start with http:// or https://.' };
  return {
    payload: {
      name,
      handle_or_org: form.handle.trim() || undefined,
      amount_inr: money > 0 ? Math.round(money) : undefined,
      in_kind_value_inr: compute > 0 ? Math.round(compute) : undefined,
      compute_credits_desc: form.describe.trim() || undefined,
      url: url ?? undefined,
      message: form.note.trim() || undefined,
    },
  };
}
