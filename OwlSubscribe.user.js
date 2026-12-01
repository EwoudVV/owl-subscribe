// ==UserScript==
// @name Slick: Owl Subscribe
// @namespace slick-plugin/OwlSubscribe
// @description Get reply notifications for your own Owl confessions once they are approved. Saves your pending confession numbers on this device.
// @match https://app.slack.com/client
// @match https://app.slack.com/client/*
// @run-at document-start
// @inject-into page
// @grant none
// @noframes
// ==/UserScript==
(globalThis.__slickPlugins ??= []).push((require) => {
var module = { exports: {} }, exports = module.exports;
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// index.tsx
var index_exports = {};
__export(index_exports, {
  default: () => OwlSubscribe
});
module.exports = __toCommonJS(index_exports);
var import_slick = require("$slick");

// meta.ts
var id = "OwlSubscribe";
var pluginName = "Owl Subscribe";
var description = "Get reply notifications for your own Owl confessions once they are approved. Saves your pending confession numbers on this device.";
var category = "hackclub";
var defaultEnabled = false;
var settings = {
  autoSubscribe: {
    type: "boolean",
    label: "Auto-subscribe to Owl posts you create",
    description: "Subscribes you once a post is approved. When this is off, choose for each post in Owl's popup, or add its number yourself. Posts already on your list stay there.",
    default: true
  }
};

// owl.ts
var OWL_APP = "A0C5L27PB9P";
var OWL_USER = "U0C5Q89C2P4";
var CONFESSIONS = "CNMU9L92Q";
var META = "C0188CY57PZ";
var LOG = "C08R8LE6DDG";
function isOwl(msg) {
  return !!msg && (msg.user === OWL_USER || msg.app_id === OWL_APP || msg.bot_profile?.app_id === OWL_APP);
}
function toId(digits) {
  const id2 = Number(digits);
  return Number.isSafeInteger(id2) && id2 > 0 ? id2 : void 0;
}
function parseId(input) {
  return toId(/^#?(\d{1,9})$/.exec(input.trim())?.[1]);
}
var SUBMITTED = /^(?:Post #(\d+) is awaiting review\.|Confession #(\d+) (?:submitted and awaiting review\.|was already submitted \(pending\)\.))/;
function parseSubmission(blocks) {
  if (!Array.isArray(blocks)) return;
  const first = blocks[0];
  if (first?.type !== "section" || typeof first.text?.text !== "string") return;
  const match = SUBMITTED.exec(first.text.text);
  return toId(match?.[1] ?? match?.[2]);
}
function parsePost(msg) {
  if (!msg?.ts || !isOwl(msg) || msg.thread_ts && msg.thread_ts !== msg.ts) return;
  return toId(/^(\d+): /.exec(msg.text ?? "")?.[1]);
}
var DECIDED = /^Confession \*#(\d+)\* was \*(?:approved to <#(C[A-Z0-9]+)(?:\|[^>]*)?>|(rejected|unapproved|unrejected))\*/;
function parseDecision(msg) {
  if (!msg?.ts || !isOwl(msg)) return;
  const match = DECIDED.exec(msg.text ?? "");
  const id2 = toId(match?.[1]);
  if (!match || !id2) return;
  if (match[2]) return { id: id2, ts: msg.ts, verdict: "approved", channel: match[2] };
  return { id: id2, ts: msg.ts, verdict: match[3] };
}

// tracker.ts
var MINUTE = 6e4;
var DAY = 24 * 60 * MINUTE;
var PENDING_MS = 30 * DAY;
var REJECTED_MS = 7 * DAY;
var OVERLAP_MS = 10 * MINUTE;
var PAGE_SIZE = "200";
var MAX_LOG_PAGES = 50;
var MAX_SEARCH_PAGES = 10;
var slackTs = (ms) => (Math.max(0, ms) / 1e3).toFixed(6);
var toMs = (ts) => Number(ts) * 1e3;
function expiresAt(item) {
  const expiry = item.added + PENDING_MS;
  return item.rejectedAt === void 0 ? expiry : Math.min(expiry, item.rejectedAt + REJECTED_MS);
}
var Stopped = class extends Error {
};
var Tracker = class {
  host;
  member;
  items = /* @__PURE__ */ new Map();
  /** Captured this session, so a confirmation that renders again can't undo a removal. */
  captured = /* @__PURE__ */ new Set();
  subscribing = /* @__PURE__ */ new Set();
  queue = Promise.resolve();
  running;
  constructor(host) {
    this.host = host;
  }
  now() {
    return this.host.now?.() ?? Date.now();
  }
  /** Every read and write of the list goes through here, one at a time. */
  exclusive(task) {
    const result = this.queue.then(task);
    this.queue = result.catch(() => {
    });
    return result;
  }
  changed() {
    this.host.onChange(new Map(this.items));
  }
  key(member, id2) {
    return `pending:${member}:${id2}`;
  }
  /** Loads the member's list. Other windows can change it, so `fresh` rereads it. */
  async load(member, fresh = false) {
    if (this.member === member && !fresh) return;
    const prefix = `pending:${member}:`;
    const stored = await this.host.storage.entries(prefix);
    const items = /* @__PURE__ */ new Map();
    for (const [key, item] of stored) {
      const id2 = Number(key.slice(prefix.length));
      if (!Number.isSafeInteger(id2) || typeof item?.added !== "number" || typeof item.since !== "number") continue;
      if (expiresAt(item) <= this.now()) await this.host.storage.delete(key);
      else items.set(id2, item);
    }
    this.member = member;
    this.items = items;
    this.changed();
  }
  /** Rereads the list, and drops what has expired. */
  refresh() {
    return this.exclusive(async () => {
      const member = this.host.me();
      if (member) return this.load(member, true);
      this.member = void 0;
      this.items = /* @__PURE__ */ new Map();
      this.changed();
    });
  }
  /** `exclusive`, with the member's list loaded and only while they're still signed in here. */
  owned(member, task) {
    return this.exclusive(async () => {
      this.assertCurrent(member);
      await this.load(member);
      this.assertCurrent(member);
      return task();
    });
  }
  assertCurrent(member) {
    if (!this.host.isActive() || this.host.me() !== member) throw new Stopped();
  }
  insert(member, id2, since) {
    return this.owned(member, async () => {
      if (this.items.has(id2)) return true;
      const item = { added: this.now(), since };
      if (!await this.host.storage.set(this.key(member, id2), item)) return false;
      this.items.set(id2, item);
      this.changed();
      return true;
    });
  }
  /** Changes an item only if it is still listed, so nothing brings back a removed one. */
  change(member, id2, update) {
    return this.owned(member, async () => {
      const item = this.items.get(id2);
      if (!item) return false;
      const next = update(item);
      if (!await this.host.storage.set(this.key(member, id2), next)) throw new Error("could not save the list");
      this.items.set(id2, next);
      this.changed();
      return true;
    });
  }
  drop(member, ids) {
    return this.owned(member, async () => {
      let ok = true;
      for (const id2 of ids) {
        if (await this.host.storage.delete(this.key(member, id2))) this.items.delete(id2);
        else ok = false;
      }
      this.changed();
      return ok;
    });
  }
  /** Adds a number by hand. It may be old, so look as far back as we'd keep one. */
  async add(id2) {
    const member = this.host.me();
    return !!member && this.insert(member, id2, this.now() - PENDING_MS);
  }
  /** Adds one Owl just confirmed, so there is nothing older to look through. */
  async follow(id2) {
    const member = this.host.me();
    return !!member && this.insert(member, id2, this.now());
  }
  /** Resolves whether it's really gone from this device. */
  async remove(id2) {
    const member = this.host.me();
    return !!member && this.drop(member, [id2]);
  }
  async clear() {
    const member = this.host.me();
    if (!member) return false;
    await this.refresh();
    return this.drop(member, [...this.items.keys()]);
  }
  /** Adds the number from a confirmation Owl just showed. */
  async capture(blocks) {
    if (!this.host.autoSubscribe()) return;
    const id2 = parseSubmission(blocks);
    const member = this.host.me();
    if (!id2 || !member) return;
    const key = this.key(member, id2);
    if (this.captured.has(key)) return;
    this.captured.add(key);
    const saved = await this.insert(member, id2, this.now()).catch(() => false);
    if (saved) return;
    this.captured.delete(key);
    this.host.log("could not save a pending confession");
  }
  /** Handles a live message event. */
  async onEvent(event) {
    const channel = event.channel;
    const msg = event.message ?? event;
    if (!channel || !isOwl(msg)) return;
    if (channel.startsWith("D")) return this.capture(msg.blocks);
    const member = this.host.me();
    if (!member) return;
    try {
      if (channel === CONFESSIONS || channel === META) {
        const id2 = parsePost(msg);
        if (id2 && !event.message) await this.found(member, id2, { channel, ts: msg.ts });
      } else if (channel === LOG && !event.message) {
        const decision = parseDecision(msg);
        if (!decision) return;
        const item = await this.owned(member, async () => this.items.get(decision.id));
        if (!item) return;
        if (decision.verdict !== "approved") await this.decided(member, decision);
        else if (!item.post) this.host.onRetry();
      }
    } catch (error) {
      this.failed(error);
    }
  }
  failed(error) {
    if (error instanceof Stopped || !this.host.isActive()) return;
    this.host.log("will try again:", error instanceof Error ? error.message : error);
    this.host.onRetry();
  }
  decided(member, decision) {
    return this.change(member, decision.id, ({ rejectedAt: _, post, ...item }) => {
      if (decision.verdict === "rejected") return { ...item, rejectedAt: toMs(decision.ts) };
      return decision.verdict === "unapproved" || !post ? item : { ...item, post };
    });
  }
  async found(member, id2, post) {
    const listed = await this.change(member, id2, ({ rejectedAt: _, ...item }) => ({ ...item, post }));
    if (listed) await this.subscribe(member, id2);
  }
  /** Switching workspace changes whose account calls use, so check before each one. */
  async call(member, method, params) {
    this.assertCurrent(member);
    const result = await this.host.call(method, params);
    this.assertCurrent(member);
    return result;
  }
  async subscribe(member, id2) {
    const key = this.key(member, id2);
    if (this.subscribing.has(key)) return;
    this.subscribing.add(key);
    try {
      const post = this.items.get(id2)?.post;
      if (!post) return;
      const thread = { channel: post.channel, thread_ts: post.ts };
      const isSubscribed = async () => {
        const { subscriptions } = await this.call(member, "subscriptions.thread.get", thread);
        return Array.isArray(subscriptions) && subscriptions.includes(post.ts);
      };
      if (!await isSubscribed()) {
        if (this.items.get(id2)?.post?.ts !== post.ts) return;
        await this.call(member, "subscriptions.thread.add", { ...thread, last_read: post.ts });
        if (!await isSubscribed()) throw new Error("Slack did not keep the subscription");
      }
      if (this.items.get(id2)?.post?.ts !== post.ts) return;
      if (!await this.drop(member, [id2])) throw new Error("could not delete a finished confession");
    } finally {
      this.subscribing.delete(key);
    }
  }
  /** A channel's messages, newest first, and whether that was all of them. */
  async history(member, channel, oldest, latest, maxPages) {
    const messages = [];
    let cursor = "";
    for (let page = 0; page < maxPages; page++) {
      const result = await this.call(member, "conversations.history", {
        channel,
        oldest: slackTs(oldest),
        latest: slackTs(latest),
        inclusive: "true",
        limit: PAGE_SIZE,
        ...cursor ? { cursor } : {}
      });
      messages.push(...result.messages ?? []);
      cursor = result.response_metadata?.next_cursor ?? "";
      if (!cursor) return { messages, complete: true };
    }
    return { messages, complete: false };
  }
  /** Finds what happened while Slick wasn't watching. */
  catchUp() {
    return this.running ??= this.check().catch((error) => this.failed(error)).finally(() => {
      this.running = void 0;
    });
  }
  async check() {
    const member = this.host.me();
    if (!member) return;
    await this.refresh();
    const started = this.now();
    for (const [id2, item] of this.items) {
      if (item.post) await this.attempt(() => this.subscribe(member, id2));
    }
    const waiting = [...this.items].filter(([, item]) => !item.post);
    if (!waiting.length) return;
    const oldest = Math.min(...waiting.map(([, item]) => item.since)) - OVERLAP_MS;
    const log = await this.history(member, LOG, oldest, started + OVERLAP_MS, MAX_LOG_PAGES);
    const decisions = /* @__PURE__ */ new Map();
    for (const msg of log.messages) {
      const decision = parseDecision(msg);
      const known = decision && decisions.get(decision.id);
      if (decision && (!known || Number(known.ts) < Number(decision.ts))) decisions.set(decision.id, decision);
    }
    const checked = /* @__PURE__ */ new Set();
    const undecided = /* @__PURE__ */ new Map();
    for (const [id2, item] of waiting) {
      const decision = decisions.get(id2);
      if (!decision) {
        if (item.rejectedAt === void 0) undecided.set(id2, item);
        checked.add(id2);
      } else if (decision.verdict === "approved") {
        await this.attempt(() => this.findApproved(member, decision.id, decision.channel, toMs(decision.ts)));
      } else if (await this.attempt(() => this.decided(member, decision))) {
        checked.add(id2);
      }
    }
    if (undecided.size) {
      const unsearched = [...undecided.keys()];
      const from = Math.min(...[...undecided.values()].map((item) => item.since)) - OVERLAP_MS;
      for (const channel of [CONFESSIONS, META]) {
        const searched = await this.attempt(async () => {
          const { messages } = await this.history(member, channel, from, started + OVERLAP_MS, MAX_SEARCH_PAGES);
          for (const msg of messages) {
            const id2 = parsePost(msg);
            if (id2 && undecided.delete(id2)) {
              await this.attempt(() => this.found(member, id2, { channel, ts: msg.ts }));
            }
          }
        });
        if (!searched) for (const id2 of unsearched) checked.delete(id2);
      }
    }
    if (!log.complete) return;
    for (const id2 of checked) {
      await this.change(member, id2, (item) => ({ ...item, since: Math.max(item.since, started) }));
    }
  }
  async findApproved(member, id2, channel, at) {
    const { messages } = await this.history(member, channel, at - OVERLAP_MS, at + MINUTE, MAX_SEARCH_PAGES);
    const post = messages.find((msg) => parsePost(msg) === id2);
    if (post) await this.found(member, id2, { channel, ts: post.ts });
  }
  /** Resolves whether it worked, so one failure doesn't hold up the rest. */
  async attempt(task) {
    try {
      await task();
      return true;
    } catch (error) {
      if (error instanceof Stopped) throw error;
      this.failed(error);
      return false;
    }
  }
};

// index.tsx
var HACK_CLUB = /^\/client\/(?:E09V59WQY1E|T0266FRGM)(?:\/|$)/;
var CHECK_MS = 10 * 6e4;
var BOOT_MS = 5e3;
var MIN_RETRY_MS = 3e4;
var INPUT_ID = "slick-owl-subscribe__number";
var OwlSubscribe = class extends import_slick.SlickPlugin {
  static requiredAPIs = ["rtm", "members", "elements"];
  static id = id;
  static pluginName = pluginName;
  static description = description;
  static category = category;
  static defaultEnabled = defaultEnabled;
  static settings = settings;
  static liveSettings = ["autoSubscribe"];
  items = new this.api.Store(/* @__PURE__ */ new Map());
  auto = new this.api.Store(this.config.autoSubscribe !== false);
  checkTimer;
  bootTimer;
  retryTimer;
  retryMs = MIN_RETRY_MS;
  tracker = new Tracker({
    storage: this.api.storage,
    call: (method, params) => this.api.userAPI(method, params, { signal: this.api.signal, rateLimitRetries: 2 }),
    me: () => this.me(),
    isActive: () => this.api.isActive(),
    autoSubscribe: () => this.auto.get(),
    onChange: (items) => this.items.set(items),
    onRetry: () => this.retry(),
    log: this.log
  });
  start() {
    this.api.setStyle(`
      .slick-owl-subscribe { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
      .slick-owl-subscribe p { margin: 0; }
      .slick-owl-subscribe__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .slick-owl-subscribe__status { display: block; font-size: 13px; color: var(--dt_color-content-sec, inherit); }
      .slick-owl-subscribe__note { margin: 8px 0; font-size: 13px; color: var(--dt_color-content-sec, inherit); }
    `);
    for (const type of ["message", "message_changed"]) {
      this.api.rtm.on(type, (event) => void this.tracker.onEvent(event));
    }
    this.api.patchComponent("ViewBlocks", (Original) => (props) => {
      const id2 = props.view?.appId === OWL_APP ? parseSubmission(props.view.blocks) : void 0;
      return id2 ? /* @__PURE__ */ React.createElement(React.Fragment, null, /* @__PURE__ */ React.createElement(Original, { ...props }), /* @__PURE__ */ React.createElement(this.Captured, { id: id2, blocks: props.view?.blocks })) : /* @__PURE__ */ React.createElement(Original, { ...props });
    });
    if (typeof this.api.settings.panel === "function") this.api.settings.panel(() => /* @__PURE__ */ React.createElement(this.Panel, null));
    else this.api.settings.addTab({ label: pluginName, icon: "glasses", render: () => /* @__PURE__ */ React.createElement(this.Panel, null) });
    window.addEventListener("online", () => void this.tracker.catchUp(), { signal: this.api.signal });
    this.checkTimer = setInterval(() => void this.tracker.catchUp(), CHECK_MS);
    this.boot();
  }
  stop() {
    clearInterval(this.checkTimer);
    clearTimeout(this.bootTimer);
    clearTimeout(this.retryTimer);
    this.checkTimer = this.bootTimer = this.retryTimer = void 0;
  }
  onSettingsChange() {
    this.auto.set(this.config.autoSubscribe !== false);
  }
  me() {
    return HACK_CLUB.test(location.pathname) ? this.api.members.getCurrentMemberId() : void 0;
  }
  /** Slack can still be loading its account when plugins start. */
  boot() {
    if (this.me()) void this.tracker.catchUp();
    else this.bootTimer = setTimeout(() => this.boot(), BOOT_MS);
  }
  retry() {
    if (this.retryTimer || !this.api.isActive()) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = void 0;
      const { retryMs } = this;
      this.retryMs = Math.min(retryMs * 2, CHECK_MS);
      void this.tracker.catchUp().then(() => {
        if (!this.retryTimer) this.retryMs = MIN_RETRY_MS;
      });
    }, this.retryMs);
  }
  Captured = ({ id: id2, blocks }) => {
    const saved = this.items.use().has(id2);
    const auto = this.auto.use();
    const [chosen, setChosen] = React.useState(false);
    const [failed, setFailed] = React.useState(false);
    const { Button } = this.api.elements;
    React.useEffect(() => {
      void this.tracker.capture(blocks);
    }, [id2]);
    if (saved) {
      return /* @__PURE__ */ React.createElement("p", { className: "slick-owl-subscribe__note" }, "Slick will subscribe you to #", id2, " if it\u2019s approved.");
    }
    if (auto || chosen) return null;
    const follow = async () => {
      const ok = await this.tracker.follow(id2).catch(() => false);
      setChosen(ok);
      setFailed(!ok);
    };
    return /* @__PURE__ */ React.createElement("div", { className: "slick-owl-subscribe__note" }, /* @__PURE__ */ React.createElement(Button, { htmlType: "button", type: "outline", size: "small", onClick: () => void follow() }, "Subscribe me if it\u2019s approved"), failed ? /* @__PURE__ */ React.createElement("p", null, "Couldn\u2019t save it. Try again.") : null);
  };
  Panel = () => {
    const items = this.items.use();
    const auto = this.auto.use();
    const [value, setValue] = React.useState("");
    const [error, setError] = React.useState(null);
    const { Button, FormTextInput, Label } = this.api.elements;
    React.useEffect(() => {
      void this.tracker.refresh();
    }, []);
    const run = async (task, failure) => {
      const ok = await task.catch(() => false);
      setError(ok ? null : failure);
      return ok;
    };
    const add = async () => {
      const id2 = parseId(value);
      if (!id2) return setError("Enter a confession number, like 42667");
      if (!await run(this.tracker.add(id2), "Couldn't save it. Make sure Hack Club is open in this window.")) return;
      setValue("");
      void this.tracker.catchUp();
    };
    return /* @__PURE__ */ React.createElement("div", { className: "slick-owl-subscribe" }, /* @__PURE__ */ React.createElement("p", null, auto ? "New confessions you submit with Slick open are added here." : "Auto-subscribe is off, so new confessions are only added if you choose to in Owl's popup.", " ", "Add ones you submitted elsewhere yourself, like with /owl on your phone."), /* @__PURE__ */ React.createElement("p", null, "These numbers link you to your confessions. Anyone who can read Slick\u2019s files on this device can see them. Each one is deleted once you\u2019re subscribed, 7 days after a rejection, or after 30 days."), /* @__PURE__ */ React.createElement(Label, { text: "Confession number", htmlFor: INPUT_ID }), /* @__PURE__ */ React.createElement(
      FormTextInput,
      {
        id: INPUT_ID,
        value,
        onChange: (next) => {
          setValue(next);
          setError(null);
        },
        onKeyDown: (event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          void add();
        },
        placeholder: "42667",
        errorText: error,
        autoComplete: "off"
      }
    ), /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(Button, { type: "outline", size: "small", onClick: () => void add() }, "Add")), [...items].toSorted(([a], [b]) => b - a).map(([id2, item]) => /* @__PURE__ */ React.createElement("div", { className: "slick-owl-subscribe__row", key: id2 }, /* @__PURE__ */ React.createElement("span", null, /* @__PURE__ */ React.createElement("b", null, "#", id2), /* @__PURE__ */ React.createElement("span", { className: "slick-owl-subscribe__status" }, describe(item))), /* @__PURE__ */ React.createElement(
      Button,
      {
        type: "outline",
        size: "small",
        "aria-label": `Remove #${id2}`,
        onClick: () => void run(this.tracker.remove(id2), "Couldn't remove it. Try again.")
      },
      "Remove"
    ))), items.size ? /* @__PURE__ */ React.createElement("div", null, /* @__PURE__ */ React.createElement(
      Button,
      {
        type: "danger",
        size: "small",
        onClick: () => void run(this.tracker.clear(), "Couldn't clear the list. Try again.")
      },
      "Clear all"
    )) : /* @__PURE__ */ React.createElement("p", null, "No pending confessions."));
  };
};
function describe(item) {
  const until = new Date(expiresAt(item)).toLocaleDateString(void 0, { month: "short", day: "numeric" });
  if (item.post) return "Approved, subscribing you soon";
  return item.rejectedAt === void 0 ? `Waiting for approval until ${until}` : `Rejected, kept until ${until}`;
}
return module.exports.default;
});

//# sourceURL=slick:///plugins/OwlSubscribe.user.js
