import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONFESSIONS, LOG, META, OWL_USER, type OwlMessage } from './owl.ts';
import { PENDING_MS, REJECTED_MS, Tracker, type Pending } from './tracker.ts';

const ME = 'U0ME';
const DAY = 86_400_000;
const START = 1_796_000_000_000;
const ts = (ms: number) => (ms / 1000).toFixed(6);
const POSTED = ts(START + 60_000);

const confirmation = (id: number) => [
  {
    type: 'section',
    text: { type: 'plain_text', text: `Post #${id} is awaiting review.\n\nYour private reply key:\n${'a'.repeat(64)}` },
  },
];
const owl = (text: string, at = POSTED): OwlMessage => ({ user: OWL_USER, text, ts: at });
const approved = (id: number, channel = CONFESSIONS, at = ts(START + 61_000)) =>
  owl(`Confession *#${id}* was *approved to <#${channel}>*`, at);

function fixture(stored = new Map<string, any>()) {
  const state = {
    now: START,
    me: ME as string | undefined,
    active: true,
    auto: true,
    retries: 0,
    items: new Map<number, Pending>() as ReadonlyMap<number, Pending>,
    logs: [] as unknown[][],
    calls: [] as { method: string; params: Record<string, string> }[],
    channels: new Map<string, OwlMessage[]>(),
    subscribed: new Set<string>(),
    pageSize: 200,
    canSave: true,
    onCall: undefined as ((method: string, params: Record<string, string>) => void | Promise<void>) | undefined,
  };
  const tracker = new Tracker({
    storage: {
      entries: async <T>(prefix = '') =>
        new Map([...stored].filter(([key]) => key.startsWith(prefix)).map(([k, v]) => [k, structuredClone(v) as T])),
      set: async (key, value) => {
        if (state.canSave) stored.set(key, structuredClone(value));
        return state.canSave;
      },
      delete: async (key) => {
        if (state.canSave) stored.delete(key);
        return state.canSave;
      },
    },
    me: () => state.me,
    isActive: () => state.active,
    autoSubscribe: () => state.auto,
    now: () => state.now,
    onChange: (items) => void (state.items = items),
    onRetry: () => void state.retries++,
    log: (...args) => void state.logs.push(args),
    call: async (method, params) => {
      state.calls.push({ method, params });
      await state.onCall?.(method, params);
      const thread = `${params.channel}:${params.thread_ts}`;
      if (method === 'subscriptions.thread.get')
        return { ok: true, subscriptions: state.subscribed.has(thread) ? [params.thread_ts] : [] };
      if (method === 'subscriptions.thread.add') {
        state.subscribed.add(thread);
        return { ok: true };
      }
      assert.equal(method, 'conversations.history');
      const all = (state.channels.get(params.channel!) ?? [])
        .filter((msg) => Number(msg.ts) >= Number(params.oldest) && Number(msg.ts) <= Number(params.latest))
        .toSorted((a, b) => Number(b.ts) - Number(a.ts));
      const from = Number(params.cursor ?? 0);
      const next = from + state.pageSize;
      return {
        ok: true,
        messages: all.slice(from, next),
        response_metadata: { next_cursor: next < all.length ? String(next) : '' },
      };
    },
  });
  const adds = () => state.calls.filter((call) => call.method === 'subscriptions.thread.add');
  return { tracker, state, stored, adds };
}

test('follows a captured confession once Owl posts it, then forgets it', async () => {
  const { tracker, state, stored, adds } = fixture();
  await tracker.capture(confirmation(42));
  assert.deepEqual([...stored.keys()], [`pending:${ME}:42`]);

  await tracker.onEvent({ ...owl('42: hello'), channel: CONFESSIONS });
  assert.deepEqual(
    adds().map((call) => call.params),
    [{ channel: CONFESSIONS, thread_ts: POSTED, last_read: POSTED }],
  );
  assert.equal(stored.size, 0);
  assert.equal(state.items.size, 0);
});

test('never saves or logs the reply key or confession text', async () => {
  const { tracker, state, stored } = fixture();
  state.onCall = () => {
    throw new Error('offline');
  };
  await tracker.capture(confirmation(42));
  await tracker.onEvent({ ...owl('42: secret words'), channel: CONFESSIONS });
  const kept = JSON.stringify([[...stored], state.logs]);
  assert.doesNotMatch(kept, /aaaa|secret words/);
  assert.deepEqual(Object.keys(stored.get(`pending:${ME}:42`)).toSorted(), ['added', 'post', 'since']);
  assert.doesNotMatch(JSON.stringify(state.logs), /42/);
});

test('captures Owl’s DM confirmation, and only from Owl', async () => {
  const { tracker, state } = fixture();
  const blocks = [{ type: 'section', text: { text: 'Confession #42 submitted and awaiting review.' } }];
  await tracker.onEvent({ channel: 'D1', message: { user: 'U0SOMEONE', ts: POSTED, blocks } });
  assert.equal(state.items.size, 0);
  await tracker.onEvent({ channel: 'D1', message: { user: OWL_USER, ts: POSTED, blocks } });
  assert.deepEqual([...state.items.keys()], [42]);
});

test('ignores lookalikes, other numbers and edits', async () => {
  const { tracker, state } = fixture();
  await tracker.add(42);
  await tracker.onEvent({ user: 'U0SOMEONE', text: '42: hi', ts: POSTED, channel: CONFESSIONS });
  await tracker.onEvent({ ...owl('4: hi'), channel: CONFESSIONS });
  await tracker.onEvent({ ...owl('421: hi'), channel: CONFESSIONS });
  await tracker.onEvent({ ...owl('42: hi'), channel: 'C0OTHER' });
  await tracker.onEvent({ channel: CONFESSIONS, message: owl('42: hi') });
  assert.equal(state.calls.length, 0);
  assert.equal(state.items.size, 1);
});

test('a confirmation that renders again does not undo a removal', async () => {
  const { tracker, state } = fixture();
  await tracker.capture(confirmation(42));
  await tracker.remove(42);
  await tracker.capture(confirmation(42));
  assert.equal(state.items.size, 0);
  await tracker.add(42);
  assert.equal(state.items.size, 1);
});

test('leaves an existing subscription alone', async () => {
  const { tracker, state, adds } = fixture();
  state.subscribed.add(`${META}:${POSTED}`);
  await tracker.add(42);
  await tracker.onEvent({ ...owl('42: hi'), channel: META });
  assert.equal(adds().length, 0);
  assert.equal(state.items.size, 0);
});

test('keeps a post it could not subscribe to, and retries it', async () => {
  const { tracker, state, adds } = fixture();
  await tracker.add(42);
  state.onCall = () => {
    throw new Error('offline');
  };
  await tracker.onEvent({ ...owl('42: hi'), channel: CONFESSIONS });
  assert.equal(state.retries, 1);
  assert.deepEqual(state.items.get(42)?.post, { channel: CONFESSIONS, ts: POSTED });

  state.onCall = undefined;
  await tracker.catchUp();
  assert.equal(adds().length, 1);
  assert.equal(state.items.size, 0);
});

test('keeps a confession if Slack did not keep the subscription', async () => {
  const { tracker, state } = fixture();
  await tracker.add(42);
  state.onCall = (method) => {
    if (method === 'subscriptions.thread.get') state.subscribed.clear();
  };
  await tracker.onEvent({ ...owl('42: hi'), channel: CONFESSIONS });
  assert.equal(state.items.size, 1);
  assert.equal(state.retries, 1);
});

test('catches up using the log, whichever channel it was approved to', async () => {
  const { tracker, state, adds } = fixture();
  await tracker.capture(confirmation(42));
  state.channels.set(LOG, [approved(42, META)]);
  state.channels.set(META, [{ user: 'U0SOMEONE', text: '42: fake', ts: ts(START + 60_500) }, owl('42: TW - food')]);
  state.now = START + 3 * DAY;
  await tracker.catchUp();
  assert.deepEqual(
    adds().map((call) => [call.params.channel, call.params.thread_ts]),
    [[META, POSTED]],
  );
  assert.equal(state.items.size, 0);
});

test('catches up without a log line, and finds older confessions added by hand', async () => {
  const { tracker, state, adds } = fixture();
  state.channels.set(CONFESSIONS, [owl('42: hi', ts(START - 20 * DAY))]);
  await tracker.add(42);
  await tracker.catchUp();
  assert.equal(adds().length, 1);
  assert.equal(state.items.size, 0);
});

test('reads every page of the log', async () => {
  const { tracker, state, adds } = fixture();
  state.pageSize = 2;
  await tracker.capture(confirmation(42));
  state.channels.set(LOG, [approved(42), ...[1, 2, 3, 4].map((n) => approved(n, META, ts(START + 70_000 + n)))]);
  state.channels.set(CONFESSIONS, [owl('42: hi')]);
  state.now = START + DAY;
  await tracker.catchUp();
  assert.equal(adds().length, 1);
});

test('only checks new messages the next time', async () => {
  const { tracker, state } = fixture();
  await tracker.capture(confirmation(42));
  state.now = START + 2 * DAY;
  await tracker.catchUp();
  assert.equal(state.items.get(42)?.since, state.now);
});

test('checks the same stretch again if any of it could not be read', async () => {
  const { tracker, state } = fixture();
  await tracker.capture(confirmation(42));
  state.onCall = (_, params) => {
    if (params.channel === META) throw new Error('offline');
  };
  state.now = START + DAY;
  await tracker.catchUp();
  assert.equal(state.items.get(42)?.since, START);
  assert.equal(state.retries, 1);
});

test('one unreadable channel does not hold up other confessions', async () => {
  const { tracker, state, adds } = fixture();
  await tracker.capture(confirmation(41));
  await tracker.capture(confirmation(42));
  state.channels.set(LOG, [approved(41, 'C0SECRET'), approved(42)]);
  state.channels.set(CONFESSIONS, [owl('42: hi')]);
  state.onCall = (_, params) => {
    if (params.channel === 'C0SECRET') throw new Error('channel_not_found');
  };
  state.now = START + DAY;
  await tracker.catchUp();
  assert.equal(adds().length, 1);
  assert.deepEqual([...state.items.keys()], [41]);
});

test('goes by the latest decision', async () => {
  const { tracker, state, adds } = fixture();
  await tracker.capture(confirmation(42));
  const line = (verdict: string, at: number) => owl(`Confession *#42* was *${verdict}*`, ts(START + at));
  state.channels.set(LOG, [approved(42), line('unapproved', 70_000)]);
  state.channels.set(CONFESSIONS, [owl('42: taken down')]);
  state.now = START + DAY;
  await tracker.catchUp();
  assert.equal(adds().length, 0);
  assert.equal(state.items.size, 1);

  const again = ts(state.now + 1000);
  state.channels.set(LOG, [...state.channels.get(LOG)!, approved(42, CONFESSIONS, ts(state.now + 2000))]);
  state.channels.set(CONFESSIONS, [owl('42: back', again)]);
  state.now += 60_000;
  await tracker.catchUp();
  assert.deepEqual(
    adds().map((call) => call.params.thread_ts),
    [again],
  );
});

test('keeps a rejected confession for a week, unless the decision is undone', async () => {
  const { tracker, state } = fixture();
  await tracker.capture(confirmation(41));
  await tracker.capture(confirmation(42));
  for (const id of [41, 42])
    await tracker.onEvent({ ...owl(`Confession *#${id}* was *rejected*`, ts(START)), channel: LOG });
  await tracker.onEvent({ ...owl('Confession *#42* was *unrejected*', ts(START + 5)), channel: LOG });
  assert.equal(state.items.get(41)?.rejectedAt, START);

  state.now = START + REJECTED_MS - 1;
  await tracker.refresh();
  assert.equal(state.items.size, 2);
  state.now = START + REJECTED_MS;
  await tracker.refresh();
  assert.deepEqual([...state.items.keys()], [42]);
});

test('deletes undecided confessions from storage after 30 days', async () => {
  const { tracker, state, stored } = fixture();
  await tracker.capture(confirmation(42));
  state.now = START + PENDING_MS;
  await tracker.refresh();
  assert.equal(stored.size, 0);
});

test('asks for a catch-up when the log approves something it has not seen posted', async () => {
  const { tracker, state } = fixture();
  await tracker.add(42);
  await tracker.onEvent({ ...approved(41), channel: LOG });
  assert.equal(state.retries, 0);
  await tracker.onEvent({ ...approved(42), channel: LOG });
  assert.equal(state.retries, 1);
});

test('keeps each account’s confessions separate', async () => {
  const { tracker, state, stored } = fixture();
  await tracker.add(41);
  state.me = 'U0OTHER';
  await tracker.refresh();
  assert.equal(state.items.size, 0);
  await tracker.add(42);
  await tracker.clear();
  assert.deepEqual([...stored.keys()], [`pending:${ME}:41`]);
});

test('stops if the account changes partway through', async () => {
  const { tracker, state, adds } = fixture();
  await tracker.add(42);
  state.onCall = () => void (state.me = 'U0OTHER');
  await tracker.onEvent({ ...owl('42: hi'), channel: CONFESSIONS });
  assert.equal(adds().length, 0);
  assert.equal(state.retries, 0);
  await tracker.refresh();
  assert.equal(state.items.size, 0);
});

test('does not subscribe to something removed while it was checking', async () => {
  const { tracker, state, stored, adds } = fixture();
  await tracker.add(42);
  state.onCall = async () => void (await tracker.remove(42));
  await tracker.onEvent({ ...owl('42: hi'), channel: CONFESSIONS });
  assert.equal(adds().length, 0);
  assert.equal(stored.size, 0);
});

test('removing something during a catch-up does not bring it back', async () => {
  const { tracker, state, stored } = fixture();
  await tracker.add(42);
  state.onCall = async (_, params) => {
    if (params.channel === META) await tracker.remove(42);
  };
  await tracker.catchUp();
  assert.equal(stored.size, 0);
  assert.equal(state.items.size, 0);
});

test('picks up changes from another window', async () => {
  const stored = new Map<string, any>();
  const one = fixture(stored);
  const two = fixture(stored);
  await one.tracker.add(41);
  await two.tracker.add(42);
  assert.equal(stored.size, 2);
  await one.tracker.clear();
  assert.equal(stored.size, 0);
});

test('does nothing when the plugin is off or nothing is pending', async () => {
  const { tracker, state } = fixture();
  await tracker.catchUp();
  assert.equal(state.calls.length, 0);
  await tracker.add(42);
  state.active = false;
  await tracker.catchUp();
  assert.equal(state.calls.length, 0);
});

test('says when the list could not be saved or deleted', async () => {
  const { tracker, state, stored } = fixture();
  state.canSave = false;
  assert.equal(await tracker.add(42), false);
  assert.equal(state.items.size, 0);
  state.canSave = true;
  await tracker.add(42);
  state.canSave = false;
  assert.equal(await tracker.remove(42), false);
  assert.equal(state.items.size, 1);
  assert.equal(stored.size, 1);
});

test('adds nothing by itself when auto-subscribe is off', async () => {
  const { tracker, state, stored } = fixture();
  state.auto = false;
  await tracker.capture(confirmation(42));
  const blocks = [{ type: 'section', text: { text: 'Confession #43 submitted and awaiting review.' } }];
  await tracker.onEvent({ channel: 'D1', message: { user: OWL_USER, ts: POSTED, blocks } });
  assert.equal(stored.size, 0);

  state.auto = true;
  await tracker.capture(confirmation(44));
  assert.deepEqual([...state.items.keys()], [44]);
});

test('still follows chosen and existing confessions when auto-subscribe is off', async () => {
  const { tracker, state, stored, adds } = fixture();
  await tracker.capture(confirmation(41));
  state.auto = false;
  assert.equal(await tracker.follow(42), true);
  assert.equal(state.items.get(42)?.since, START);
  assert.equal(await tracker.add(43), true);

  for (const id of [41, 42, 43]) {
    await tracker.onEvent({ ...owl(`${id}: hi`, ts(START + id * 1000)), channel: CONFESSIONS });
  }
  assert.equal(adds().length, 3);
  assert.equal(stored.size, 0);
});
