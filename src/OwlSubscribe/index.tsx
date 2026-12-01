// Subscribes you to your own Owl confessions once they're approved. Everything
// happens in this client, so Owl never has to know who posted what.
//
// Reading Owl's confirmation is based on Taut's OwlMode (GPL-3.0,
// github.com/jeremy46231/taut).

import { SlickPlugin } from '$slick';
import * as meta from './meta.ts';
import { OWL_APP, parseId, parseSubmission } from './owl.ts';
import { expiresAt, Tracker, type LiveEvent, type Pending } from './tracker.ts';

/** Hack Club's enterprise and workspace, the only place Owl runs. */
const HACK_CLUB = /^\/client\/(?:E09V59WQY1E|T0266FRGM)(?:\/|$)/;
const CHECK_MS = 10 * 60_000;
const BOOT_MS = 5_000;
const MIN_RETRY_MS = 30_000;
const INPUT_ID = 'slick-owl-subscribe__number';

type ViewBlocksProps = { view?: { appId?: string; blocks?: unknown } };

export default class OwlSubscribe extends SlickPlugin<typeof meta.settings> {
  static readonly requiredAPIs = ['rtm', 'members', 'elements'] as const;
  static readonly id = meta.id;
  static readonly pluginName = meta.pluginName;
  static readonly description = meta.description;
  static readonly category = meta.category;
  static readonly defaultEnabled = meta.defaultEnabled;
  static readonly settings = meta.settings;
  static readonly liveSettings = ['autoSubscribe'] as const;

  private items = new this.api.Store<ReadonlyMap<number, Pending>>(new Map());
  private auto = new this.api.Store(this.config.autoSubscribe !== false);
  private checkTimer: ReturnType<typeof setInterval> | undefined;
  private bootTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryMs = MIN_RETRY_MS;

  private tracker = new Tracker({
    storage: this.api.storage,
    call: (method, params) => this.api.userAPI(method, params, { signal: this.api.signal, rateLimitRetries: 2 }),
    me: () => this.me(),
    isActive: () => this.api.isActive(),
    autoSubscribe: () => this.auto.get(),
    onChange: (items) => this.items.set(items),
    onRetry: () => this.retry(),
    log: this.log,
  });

  start() {
    this.api.setStyle(`
      .slick-owl-subscribe { display: flex; flex-direction: column; gap: 12px; padding: 16px; }
      .slick-owl-subscribe p { margin: 0; }
      .slick-owl-subscribe__row { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
      .slick-owl-subscribe__status { display: block; font-size: 13px; color: var(--dt_color-content-sec, inherit); }
      .slick-owl-subscribe__note { margin: 8px 0; font-size: 13px; color: var(--dt_color-content-sec, inherit); }
    `);

    // Deletes and edits can arrive as their own type rather than as a subtype.
    for (const type of ['message', 'message_changed']) {
      this.api.rtm.on(type, (event) => void this.tracker.onEvent(event as LiveEvent));
    }

    this.api.patchComponent<ViewBlocksProps>('ViewBlocks', (Original) => (props) => {
      const id = props.view?.appId === OWL_APP ? parseSubmission(props.view.blocks) : undefined;
      return id ? (
        <>
          <Original {...props} />
          <this.Captured id={id} blocks={props.view?.blocks} />
        </>
      ) : (
        <Original {...props} />
      );
    });

    // Builds before 157 have no plugin panels, so use a tab there.
    if (typeof this.api.settings.panel === 'function') this.api.settings.panel(() => <this.Panel />);
    else this.api.settings.addTab({ label: meta.pluginName, icon: 'glasses', render: () => <this.Panel /> });

    window.addEventListener('online', () => void this.tracker.catchUp(), { signal: this.api.signal });
    this.checkTimer = setInterval(() => void this.tracker.catchUp(), CHECK_MS);
    this.boot();
  }

  stop() {
    clearInterval(this.checkTimer);
    clearTimeout(this.bootTimer);
    clearTimeout(this.retryTimer);
    this.checkTimer = this.bootTimer = this.retryTimer = undefined;
  }

  onSettingsChange() {
    this.auto.set(this.config.autoSubscribe !== false);
  }

  private me(): string | undefined {
    return HACK_CLUB.test(location.pathname) ? this.api.members.getCurrentMemberId() : undefined;
  }

  /** Slack can still be loading its account when plugins start. */
  private boot() {
    if (this.me()) void this.tracker.catchUp();
    else this.bootTimer = setTimeout(() => this.boot(), BOOT_MS);
  }

  private retry() {
    if (this.retryTimer || !this.api.isActive()) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      const { retryMs } = this;
      this.retryMs = Math.min(retryMs * 2, CHECK_MS);
      void this.tracker.catchUp().then(() => {
        if (!this.retryTimer) this.retryMs = MIN_RETRY_MS;
      });
    }, this.retryMs);
  }

  private readonly Captured = ({ id, blocks }: { id: number; blocks: unknown }) => {
    const saved = this.items.use().has(id);
    const auto = this.auto.use();
    const [chosen, setChosen] = React.useState(false);
    const [failed, setFailed] = React.useState(false);
    const { Button } = this.api.elements;
    React.useEffect(() => {
      void this.tracker.capture(blocks);
    }, [id]);

    if (saved) {
      return <p className="slick-owl-subscribe__note">Slick will subscribe you to #{id} if it&rsquo;s approved.</p>;
    }
    if (auto || chosen) return null;
    const follow = async () => {
      const ok = await this.tracker.follow(id).catch(() => false);
      setChosen(ok);
      setFailed(!ok);
    };
    return (
      <div className="slick-owl-subscribe__note">
        <Button htmlType="button" type="outline" size="small" onClick={() => void follow()}>
          Subscribe me if it&rsquo;s approved
        </Button>
        {failed ? <p>Couldn&rsquo;t save it. Try again.</p> : null}
      </div>
    );
  };

  private readonly Panel = () => {
    const items = this.items.use();
    const auto = this.auto.use();
    const [value, setValue] = React.useState('');
    const [error, setError] = React.useState<string | null>(null);
    const { Button, FormTextInput, Label } = this.api.elements;
    React.useEffect(() => {
      void this.tracker.refresh();
    }, []);

    const run = async (task: Promise<boolean>, failure: string) => {
      const ok = await task.catch(() => false);
      setError(ok ? null : failure);
      return ok;
    };
    const add = async () => {
      const id = parseId(value);
      if (!id) return setError('Enter a confession number, like 42667');
      if (!(await run(this.tracker.add(id), "Couldn't save it. Make sure Hack Club is open in this window."))) return;
      setValue('');
      void this.tracker.catchUp();
    };

    return (
      <div className="slick-owl-subscribe">
        <p>
          {auto
            ? 'New confessions you submit with Slick open are added here.'
            : "Auto-subscribe is off, so new confessions are only added if you choose to in Owl's popup."}{' '}
          Add ones you submitted elsewhere yourself, like with /owl on your phone.
        </p>
        <p>
          These numbers link you to your confessions. Anyone who can read Slick&rsquo;s files on this device can see
          them. Each one is deleted once you&rsquo;re subscribed, 7 days after a rejection, or after 30 days.
        </p>
        <Label text="Confession number" htmlFor={INPUT_ID} />
        <FormTextInput
          id={INPUT_ID}
          value={value}
          onChange={(next) => {
            setValue(next);
            setError(null);
          }}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            void add();
          }}
          placeholder="42667"
          errorText={error}
          autoComplete="off"
        />
        <div>
          <Button type="outline" size="small" onClick={() => void add()}>
            Add
          </Button>
        </div>
        {[...items]
          .toSorted(([a], [b]) => b - a)
          .map(([id, item]) => (
            <div className="slick-owl-subscribe__row" key={id}>
              <span>
                <b>#{id}</b>
                <span className="slick-owl-subscribe__status">{describe(item)}</span>
              </span>
              <Button
                type="outline"
                size="small"
                aria-label={`Remove #${id}`}
                onClick={() => void run(this.tracker.remove(id), "Couldn't remove it. Try again.")}
              >
                Remove
              </Button>
            </div>
          ))}
        {items.size ? (
          <div>
            <Button
              type="danger"
              size="small"
              onClick={() => void run(this.tracker.clear(), "Couldn't clear the list. Try again.")}
            >
              Clear all
            </Button>
          </div>
        ) : (
          <p>No pending confessions.</p>
        )}
      </div>
    );
  };
}

function describe(item: Pending): string {
  const until = new Date(expiresAt(item)).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  if (item.post) return 'Approved, subscribing you soon';
  return item.rejectedAt === undefined ? `Waiting for approval until ${until}` : `Rejected, kept until ${until}`;
}
