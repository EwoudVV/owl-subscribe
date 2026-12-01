import {
  CONFESSIONS,
  LOG,
  META,
  isOwl,
  parseDecision,
  parsePost,
  parseSubmission,
  type Decision,
  type OwlMessage,
} from './owl.ts';

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
export const PENDING_MS = 30 * DAY;
export const REJECTED_MS = 7 * DAY;
// in case clocks are off or the log is late
const OVERLAP_MS = 10 * MINUTE;
const PAGE_SIZE = '200';
const MAX_LOG_PAGES = 50;
// #meta has way too many messages to check them all
const MAX_SEARCH_PAGES = 10;

export type Post = { channel: string; ts: string };
export type Pending = {
  added: number;
  since: number;
  rejectedAt?: number;
  post?: Post;
};

export type TrackerStorage = {
  entries<T>(prefix?: string): Promise<Map<string, T>>;
  set(key: string, value: unknown): Promise<boolean>;
  delete(key: string): Promise<boolean>;
};

export type TrackerHost = {
  storage: TrackerStorage;
  call(method: string, params: Record<string, string>): Promise<any>;
  me(): string | undefined;
  isActive(): boolean;
  autoSubscribe(): boolean;
  onChange(items: ReadonlyMap<number, Pending>): void;
  onRetry(): void;
  log(...args: unknown[]): void;
  now?(): number;
};

export type LiveEvent = OwlMessage & { channel?: string; message?: OwlMessage };

const slackTs = (ms: number) => (Math.max(0, ms) / 1000).toFixed(6);
const toMs = (ts: string) => Number(ts) * 1000;

export function expiresAt(item: Pending): number {
  const expiry = item.added + PENDING_MS;
  return item.rejectedAt === undefined ? expiry : Math.min(expiry, item.rejectedAt + REJECTED_MS);
}

class Stopped extends Error {}

export class Tracker {
  private host: TrackerHost;
  private member: string | undefined;
  private items = new Map<number, Pending>();
  // so it doesn't come back if you remove it while the popup is open
  private captured = new Set<string>();
  private subscribing = new Set<string>();
  private queue: Promise<unknown> = Promise.resolve();
  private running: Promise<void> | undefined;

  constructor(host: TrackerHost) {
    this.host = host;
  }

  private now() {
    return this.host.now?.() ?? Date.now();
  }

  // one at a time or they overwrite each other
  private exclusive<T>(task: () => Promise<T>): Promise<T> {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {});
    return result;
  }

  private changed() {
    this.host.onChange(new Map(this.items));
  }

  private key(member: string, id: number) {
    return `pending:${member}:${id}`;
  }

  private async load(member: string, fresh = false) {
    if (this.member === member && !fresh) return;
    const prefix = `pending:${member}:`;
    const stored = await this.host.storage.entries<Pending>(prefix);
    const items = new Map<number, Pending>();
    for (const [key, item] of stored) {
      const id = Number(key.slice(prefix.length));
      if (!Number.isSafeInteger(id) || typeof item?.added !== 'number' || typeof item.since !== 'number') continue;
      if (expiresAt(item) <= this.now()) await this.host.storage.delete(key);
      else items.set(id, item);
    }
    this.member = member;
    this.items = items;
    this.changed();
  }

  refresh(): Promise<void> {
    return this.exclusive(async () => {
      const member = this.host.me();
      if (member) return this.load(member, true);
      this.member = undefined;
      this.items = new Map();
      this.changed();
    });
  }

  private owned<T>(member: string, task: () => Promise<T>): Promise<T> {
    return this.exclusive(async () => {
      this.assertCurrent(member);
      await this.load(member);
      this.assertCurrent(member);
      return task();
    });
  }

  private assertCurrent(member: string) {
    if (!this.host.isActive() || this.host.me() !== member) throw new Stopped();
  }

  private insert(member: string, id: number, since: number): Promise<boolean> {
    return this.owned(member, async () => {
      if (this.items.has(id)) return true;
      const item: Pending = { added: this.now(), since };
      if (!(await this.host.storage.set(this.key(member, id), item))) return false;
      this.items.set(id, item);
      this.changed();
      return true;
    });
  }

  // don't bring back removed ones
  private change(member: string, id: number, update: (item: Pending) => Pending): Promise<boolean> {
    return this.owned(member, async () => {
      const item = this.items.get(id);
      if (!item) return false;
      const next = update(item);
      if (!(await this.host.storage.set(this.key(member, id), next))) throw new Error('could not save the list');
      this.items.set(id, next);
      this.changed();
      return true;
    });
  }

  private drop(member: string, ids: readonly number[]): Promise<boolean> {
    return this.owned(member, async () => {
      let ok = true;
      for (const id of ids) {
        if (await this.host.storage.delete(this.key(member, id))) this.items.delete(id);
        else ok = false;
      }
      this.changed();
      return ok;
    });
  }

  // could be old so check the last 30 days
  async add(id: number): Promise<boolean> {
    const member = this.host.me();
    return !!member && this.insert(member, id, this.now() - PENDING_MS);
  }

  async follow(id: number): Promise<boolean> {
    const member = this.host.me();
    return !!member && this.insert(member, id, this.now());
  }

  async remove(id: number): Promise<boolean> {
    const member = this.host.me();
    return !!member && this.drop(member, [id]);
  }

  async clear(): Promise<boolean> {
    const member = this.host.me();
    if (!member) return false;
    await this.refresh();
    return this.drop(member, [...this.items.keys()]);
  }

  async capture(blocks: unknown): Promise<void> {
    if (!this.host.autoSubscribe()) return;
    const id = parseSubmission(blocks);
    const member = this.host.me();
    if (!id || !member) return;
    const key = this.key(member, id);
    if (this.captured.has(key)) return;
    this.captured.add(key);
    const saved = await this.insert(member, id, this.now()).catch(() => false);
    if (saved) return;
    this.captured.delete(key);
    this.host.log('could not save a pending confession');
  }

  async onEvent(event: LiveEvent): Promise<void> {
    const channel = event.channel;
    const msg = event.message ?? event;
    if (!channel || !isOwl(msg)) return;
    if (channel.startsWith('D')) return this.capture(msg.blocks);

    const member = this.host.me();
    if (!member) return;
    try {
      if (channel === CONFESSIONS || channel === META) {
        const id = parsePost(msg);
        // skip edits, the post might be gone
        if (id && !event.message) await this.found(member, id, { channel, ts: msg.ts! });
      } else if (channel === LOG && !event.message) {
        const decision = parseDecision(msg);
        if (!decision) return;
        const item = await this.owned(member, async () => this.items.get(decision.id));
        if (!item) return;
        if (decision.verdict !== 'approved') await this.decided(member, decision);
        else if (!item.post) this.host.onRetry();
      }
    } catch (error) {
      this.failed(error);
    }
  }

  private failed(error: unknown) {
    if (error instanceof Stopped || !this.host.isActive()) return;
    this.host.log('will try again:', error instanceof Error ? error.message : error);
    this.host.onRetry();
  }

  private decided(member: string, decision: Decision) {
    return this.change(member, decision.id, ({ rejectedAt: _, post, ...item }) => {
      if (decision.verdict === 'rejected') return { ...item, rejectedAt: toMs(decision.ts) };
      return decision.verdict === 'unapproved' || !post ? item : { ...item, post };
    });
  }

  private async found(member: string, id: number, post: Post) {
    const listed = await this.change(member, id, ({ rejectedAt: _, ...item }) => ({ ...item, post }));
    if (listed) await this.subscribe(member, id);
  }

  // don't use the wrong account if you switch workspaces
  private async call(member: string, method: string, params: Record<string, string>) {
    this.assertCurrent(member);
    const result = await this.host.call(method, params);
    this.assertCurrent(member);
    return result;
  }

  private async subscribe(member: string, id: number) {
    const key = this.key(member, id);
    if (this.subscribing.has(key)) return;
    this.subscribing.add(key);
    try {
      const post = this.items.get(id)?.post;
      if (!post) return;
      const thread = { channel: post.channel, thread_ts: post.ts };
      const isSubscribed = async () => {
        const { subscriptions } = await this.call(member, 'subscriptions.thread.get', thread);
        return Array.isArray(subscriptions) && subscriptions.includes(post.ts);
      };
      if (!(await isSubscribed())) {
        // could've been removed while waiting
        if (this.items.get(id)?.post?.ts !== post.ts) return;
        await this.call(member, 'subscriptions.thread.add', { ...thread, last_read: post.ts });
        if (!(await isSubscribed())) throw new Error('Slack did not keep the subscription');
      }
      if (this.items.get(id)?.post?.ts !== post.ts) return;
      if (!(await this.drop(member, [id]))) throw new Error('could not delete a finished confession');
    } finally {
      this.subscribing.delete(key);
    }
  }

  private async history(member: string, channel: string, oldest: number, latest: number, maxPages: number) {
    const messages: OwlMessage[] = [];
    let cursor = '';
    for (let page = 0; page < maxPages; page++) {
      const result = await this.call(member, 'conversations.history', {
        channel,
        oldest: slackTs(oldest),
        latest: slackTs(latest),
        inclusive: 'true',
        limit: PAGE_SIZE,
        ...(cursor ? { cursor } : {}),
      });
      messages.push(...(result.messages ?? []));
      cursor = result.response_metadata?.next_cursor ?? '';
      if (!cursor) return { messages, complete: true };
    }
    return { messages, complete: false };
  }

  catchUp(): Promise<void> {
    return (this.running ??= this.check()
      .catch((error) => this.failed(error))
      .finally(() => {
        this.running = undefined;
      }));
  }

  private async check() {
    const member = this.host.me();
    if (!member) return;
    await this.refresh();
    const started = this.now();

    for (const [id, item] of this.items) {
      if (item.post) await this.attempt(() => this.subscribe(member, id));
    }
    const waiting = [...this.items].filter(([, item]) => !item.post);
    if (!waiting.length) return;

    const oldest = Math.min(...waiting.map(([, item]) => item.since)) - OVERLAP_MS;
    const log = await this.history(member, LOG, oldest, started + OVERLAP_MS, MAX_LOG_PAGES);
    const decisions = new Map<number, Decision>();
    for (const msg of log.messages) {
      const decision = parseDecision(msg);
      const known = decision && decisions.get(decision.id);
      if (decision && (!known || Number(known.ts) < Number(decision.ts))) decisions.set(decision.id, decision);
    }

    const checked = new Set<number>();
    const undecided = new Map<number, Pending>();
    for (const [id, item] of waiting) {
      const decision = decisions.get(id);
      if (!decision) {
        if (item.rejectedAt === undefined) undecided.set(id, item);
        checked.add(id);
      } else if (decision.verdict === 'approved') {
        await this.attempt(() => this.findApproved(member, decision.id, decision.channel, toMs(decision.ts)));
      } else if (await this.attempt(() => this.decided(member, decision))) {
        checked.add(id);
      }
    }

    if (undecided.size) {
      const unsearched = [...undecided.keys()];
      const from = Math.min(...[...undecided.values()].map((item) => item.since)) - OVERLAP_MS;
      for (const channel of [CONFESSIONS, META]) {
        const searched = await this.attempt(async () => {
          const { messages } = await this.history(member, channel, from, started + OVERLAP_MS, MAX_SEARCH_PAGES);
          for (const msg of messages) {
            const id = parsePost(msg);
            if (id && undecided.delete(id)) {
              await this.attempt(() => this.found(member, id, { channel, ts: msg.ts! }));
            }
          }
        });
        if (!searched) for (const id of unsearched) checked.delete(id);
      }
    }

    if (!log.complete) return;
    for (const id of checked) {
      await this.change(member, id, (item) => ({ ...item, since: Math.max(item.since, started) }));
    }
  }

  private async findApproved(member: string, id: number, channel: string, at: number) {
    // owl posts it right before the log message
    const { messages } = await this.history(member, channel, at - OVERLAP_MS, at + MINUTE, MAX_SEARCH_PAGES);
    const post = messages.find((msg) => parsePost(msg) === id);
    if (post) await this.found(member, id, { channel, ts: post.ts! });
  }

  private async attempt(task: () => Promise<unknown>): Promise<boolean> {
    try {
      await task();
      return true;
    } catch (error) {
      if (error instanceof Stopped) throw error;
      this.failed(error);
      return false;
    }
  }
}
