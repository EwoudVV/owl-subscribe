// What Owl (github.com/hackclub-community/owl) posts, and how to read it.

export const OWL_APP = 'A0C5L27PB9P';
export const OWL_USER = 'U0C5Q89C2P4';
export const CONFESSIONS = 'CNMU9L92Q';
export const META = 'C0188CY57PZ';
export const LOG = 'C08R8LE6DDG';

export type OwlMessage = {
  ts?: string;
  thread_ts?: string;
  text?: string;
  user?: string;
  app_id?: string;
  bot_profile?: { app_id?: string };
  blocks?: unknown;
};

export type Decision = { id: number; ts: string } & (
  | { verdict: 'approved'; channel: string }
  | { verdict: 'rejected' | 'unapproved' | 'unrejected' }
);

/** Slack sets these fields, so a message's text cannot fake them. */
export function isOwl(msg: OwlMessage | undefined): boolean {
  return !!msg && (msg.user === OWL_USER || msg.app_id === OWL_APP || msg.bot_profile?.app_id === OWL_APP);
}

function toId(digits: string | undefined): number | undefined {
  const id = Number(digits);
  return Number.isSafeInteger(id) && id > 0 ? id : undefined;
}

/** A number someone typed, with or without the `#`. */
export function parseId(input: string): number | undefined {
  return toId(/^#?(\d{1,9})$/.exec(input.trim())?.[1]);
}

const SUBMITTED =
  /^(?:Post #(\d+) is awaiting review\.|Confession #(\d+) (?:submitted and awaiting review\.|was already submitted \(pending\)\.))/;

/**
 * The number in Owl's confirmation, from its modal or its DM. Only looks at how
 * the first block starts, and returns nothing else: the modal can hold a reply key.
 */
export function parseSubmission(blocks: unknown): number | undefined {
  if (!Array.isArray(blocks)) return;
  const first = blocks[0] as { type?: string; text?: { text?: unknown } } | undefined;
  if (first?.type !== 'section' || typeof first.text?.text !== 'string') return;
  const match = SUBMITTED.exec(first.text.text);
  return toId(match?.[1] ?? match?.[2]);
}

/** The number of a published confession, if this is the message that starts its thread. */
export function parsePost(msg: OwlMessage | undefined): number | undefined {
  if (!msg?.ts || !isOwl(msg) || (msg.thread_ts && msg.thread_ts !== msg.ts)) return;
  return toId(/^(\d+): /.exec(msg.text ?? '')?.[1]);
}

const DECIDED =
  /^Confession \*#(\d+)\* was \*(?:approved to <#(C[A-Z0-9]+)(?:\|[^>]*)?>|(rejected|unapproved|unrejected))\*/;

/** A line from #confessions-log. */
export function parseDecision(msg: OwlMessage | undefined): Decision | undefined {
  if (!msg?.ts || !isOwl(msg)) return;
  const match = DECIDED.exec(msg.text ?? '');
  const id = toId(match?.[1]);
  if (!match || !id) return;
  if (match[2]) return { id, ts: msg.ts, verdict: 'approved', channel: match[2] };
  return { id, ts: msg.ts, verdict: match[3] as 'rejected' | 'unapproved' | 'unrejected' };
}
