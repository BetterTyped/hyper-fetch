import { runUserCode } from "./error.utils";

type EventName = string | symbol;
type Listener = (...args: any[]) => void;
/** Listener added with `once`: it removes itself and calls the function it wraps */
type OnceListener = Listener & { listener: Listener };
/**
 * Listeners of an event which has more than one of them. A function added twice is kept once with its count, so adding
 * and removing never scan a list. `snapshot` is the list the emits walk through, rebuilt after the listeners change.
 */
type ListenersGroup = { counts: Map<Listener, number>; size: number; snapshot: Listener[] | null };

/**
 * The methods of an emitter which the event helpers of the modules call, such as `getCacheEvents`. The `EventEmitter`
 * of HyperFetch has them, and so does the one of Node.js, so the helpers take either without depending on the
 * `events` package.
 */
export type EventEmitterLike = {
  emit(type: EventName, ...args: any[]): boolean;
  on(type: EventName, listener: Listener): unknown;
  removeListener(type: EventName, listener: Listener): unknown;
};

/** Options of the `EventEmitter` */
export type EventEmitterOptions = {
  /**
   * Sorts the events into groups, and the emitter counts the listeners of each group - read a count with
   * `groupListenerCount`. The owner of the emitter can then tell that nothing listens for a whole group of events
   * without building the name of any of them. It receives the name of an event and returns the index of its group,
   * or a negative number for an event of no group. It has to return the same group for the same name every time.
   */
  getGroup?: (event: string | symbol) => number;
};

const getListenName = (event: EventName) => `listen_${String(event)}`;

const isOnceListener = (listener: Listener): listener is OnceListener => "listener" in listener;

const getOriginalListener = (listener: Listener) => (isOnceListener(listener) ? listener.listener : listener);

const getSnapshot = (group: ListenersGroup) => {
  if (!group.snapshot) {
    const snapshot: Listener[] = [];
    group.counts.forEach((count, listener) => {
      for (let index = 0; index < count; index += 1) {
        snapshot.push(listener);
      }
    });
    group.snapshot = snapshot;
  }
  return group.snapshot;
};

/**
 * Event emitter of the HyperFetch modules. It has the methods of the Node.js `EventEmitter`, with the cost of adding,
 * removing and counting listeners independent of how many of them an event has: thousands of components can listen
 * to the same event. Every listener runs even when another one throws - its error is thrown outside of the emit.
 *
 * It differs from the Node.js one in a few places: a function added twice to an event is called twice in a row, and
 * `prependListener` with a function the event already has keeps it where it is. `error` is an event like any other,
 * `listenerCount` counts every listener of the event, there are no `newListener` and `removeListener` events and no
 * warning about the number of the listeners.
 */
export class EventEmitter {
  emitCallbacks: ((event: string, data: any, isTriggeredExternally?: true) => void)[] = [];

  /** An event with one listener keeps the function itself, so the events of a single request allocate nothing */
  private events = new Map<EventName, Listener | ListenersGroup>();
  /** Number of the `onListener` observers: without them, changes of the listeners are not announced at all */
  private observers = 0;
  private maxListeners = 10;
  /** Number of the listeners of every group of events, by the index of the group */
  private groupCounts: number[] = [];
  /** Sorts the events into the groups counted by `groupListenerCount`, when the emitter was created with it */
  readonly getGroup: EventEmitterOptions["getGroup"] = undefined;

  constructor(options?: EventEmitterOptions) {
    this.getGroup = options?.getGroup;
  }

  emit(type: EventName, data?: any, isTriggeredExternally?: boolean): boolean {
    const entry = this.events.get(type);
    const callbacks = this.emitCallbacks;

    if (!entry && callbacks.length === 0) {
      return false;
    }

    if (callbacks.length > 0) {
      const event = type as string;
      callbacks.forEach((callback) =>
        runUserCode(() => (isTriggeredExternally ? callback(event, data, true) : callback(event, data))),
      );
    }

    return this.callListeners(entry, data, isTriggeredExternally);
  }

  onEmit = (callback: (event: string, data: any, isTriggeredExternally?: true) => void) => {
    this.emitCallbacks.push(callback);
    return () => {
      this.emitCallbacks = this.emitCallbacks.filter((cb) => cb !== callback);
    };
  };

  /** Observe the number of the listeners of an event: the callback receives it after every `on` and `off` */
  onListener = (event: string, listener: (count: number) => void) => {
    const name = getListenName(event);
    this.countInGroup(name, 1);
    this.addListenerTo(name, listener, false);
    this.observers += 1;

    return () => {
      if (this.removeListenerFrom(name, listener)) {
        this.countInGroup(name, -1);
        this.observers -= 1;
      }
    };
  };

  /**
   * Listen for an event.
   * @param group The group of the event, for a caller who knows it: the emitter then counts the listener without
   * sorting the name with `getGroup`. It has to be the group which `getGroup` returns for the name.
   */
  on = (event: EventName, listener: Listener, group?: number) => {
    this.countInGroup(event, 1, group);
    this.addListenerTo(event, listener, false);
    this.announceListeners(event);
    return this;
  };

  /**
   * Stop listening for an event.
   * @param group The group of the event, for a caller who knows it - see `on`.
   */
  off = (event: EventName, listener: Listener, group?: number) => {
    if (this.removeListenerFrom(event, listener)) {
      this.countInGroup(event, -1, group);
    }
    this.announceListeners(event);
    return this;
  };

  addListener = this.on;
  removeListener = this.off;

  once = (event: EventName, listener: Listener) => {
    return this.on(event, this.getOnceListener(event, listener));
  };

  prependListener = (event: EventName, listener: Listener) => {
    this.countInGroup(event, 1);
    this.addListenerTo(event, listener, true);
    this.announceListeners(event);
    return this;
  };

  prependOnceListener = (event: EventName, listener: Listener) => {
    return this.prependListener(event, this.getOnceListener(event, listener));
  };

  removeAllListeners = (event?: EventName) => {
    if (event === undefined) {
      this.events.clear();
      this.observers = 0;
      this.groupCounts = [];
      return this;
    }
    this.countInGroup(event, -this.listenerCount(event));
    this.events.delete(event);
    this.observers = this.countObservers();
    return this;
  };

  listenerCount = (event: EventName): number => {
    const entry = this.events.get(event);
    if (!entry) {
      return 0;
    }
    return typeof entry === "function" ? 1 : entry.size;
  };

  /**
   * Number of the listeners of all the events which the `getGroup` option sorts into the group. It is kept up to
   * date with every listener added and removed, so reading it costs the same for any number of events and listeners.
   * Without the `getGroup` option it is always 0.
   */
  groupListenerCount = (group: number): number => {
    return this.groupCounts[group] || 0;
  };

  /** Functions listening to the event, in the order they are called. Listeners added with `once` are unwrapped. */
  listeners = (event: EventName): Listener[] => {
    return this.rawListeners(event).map(getOriginalListener);
  };

  /** Functions listening to the event as they are stored: the ones added with `once` are their wrappers */
  rawListeners = (event: EventName): Listener[] => {
    const entry = this.events.get(event);
    if (!entry) {
      return [];
    }
    return typeof entry === "function" ? [entry] : [...getSnapshot(entry)];
  };

  eventNames = (): EventName[] => {
    return [...this.events.keys()];
  };

  /** Kept for the compatibility with the Node.js emitter: the value is stored and nothing is limited by it */
  setMaxListeners = (count: number) => {
    this.maxListeners = count;
    return this;
  };

  getMaxListeners = (): number => {
    return this.maxListeners;
  };

  private callListeners(entry: Listener | ListenersGroup | undefined, data: any, isTriggeredExternally?: boolean) {
    if (!entry) {
      return false;
    }

    // Every listener gets the event - a throwing one can't keep it from the listeners added after it
    const call = (listener: Listener) =>
      runUserCode(() => (isTriggeredExternally ? listener.call(this, data, true) : listener.call(this, data)));

    if (typeof entry === "function") {
      call(entry);
      return true;
    }

    // The emit walks the list from before it started: listeners added by it wait for the next one
    for (const listener of getSnapshot(entry)) {
      call(listener);
    }
    return true;
  }

  private getOnceListener(event: EventName, listener: Listener): OnceListener {
    let isCalled = false;

    const onceListener: OnceListener = Object.assign(
      (...args: any[]) => {
        if (isCalled) {
          return;
        }
        isCalled = true;
        this.off(event, onceListener);
        listener.apply(this, args);
      },
      { listener },
    );

    return onceListener;
  }

  /** Counts a change of the listeners in the group of the event: the one given, or the one its name is sorted into */
  private countInGroup(event: EventName, change: number, known?: number) {
    if (!this.getGroup || !change) {
      return;
    }
    const group = known ?? this.getGroup(event);
    if (group >= 0) {
      this.groupCounts[group] = (this.groupCounts[group] || 0) + change;
    }
  }

  private addListenerTo(event: EventName, listener: Listener, isFirst: boolean) {
    const entry = this.events.get(event);

    if (!entry) {
      this.events.set(event, listener);
      return;
    }

    if (typeof entry === "function") {
      const counts = new Map<Listener, number>();
      if (entry === listener) {
        counts.set(listener, 2);
      } else if (isFirst) {
        counts.set(listener, 1).set(entry, 1);
      } else {
        counts.set(entry, 1).set(listener, 1);
      }
      this.events.set(event, { counts, size: 2, snapshot: null });
      return;
    }

    const count = entry.counts.get(listener);
    if (count === undefined && isFirst) {
      entry.counts = new Map<Listener, number>([[listener, 1], ...entry.counts]);
    } else {
      entry.counts.set(listener, (count ?? 0) + 1);
    }
    entry.size += 1;
    entry.snapshot = null;
  }

  private removeListenerFrom(event: EventName, listener: Listener): boolean {
    const entry = this.events.get(event);

    if (!entry) {
      return false;
    }

    if (typeof entry === "function") {
      if (entry !== listener && getOriginalListener(entry) !== listener) {
        return false;
      }
      this.events.delete(event);
      return true;
    }

    const stored = entry.counts.has(listener) ? listener : this.findOnceListener(entry, listener);
    if (!stored) {
      return false;
    }

    const count = entry.counts.get(stored) ?? 0;
    if (count > 1) {
      entry.counts.set(stored, count - 1);
    } else {
      entry.counts.delete(stored);
    }
    entry.size -= 1;
    entry.snapshot = null;

    if (entry.size === 1) {
      // Back to the form of an event with one listener
      const [last] = entry.counts.keys();
      this.events.set(event, last);
    }
    return true;
  }

  /** The function passed to `once` is stored as its wrapper - removing it by the original has to look for it */
  private findOnceListener(group: ListenersGroup, listener: Listener): Listener | undefined {
    let found: Listener | undefined;
    group.counts.forEach((_, stored) => {
      if (isOnceListener(stored) && stored.listener === listener) {
        found = stored;
      }
    });
    return found;
  }

  private announceListeners(event: EventName) {
    if (!this.observers) {
      return;
    }
    const observers = this.events.get(getListenName(event));
    if (observers) {
      this.callListeners(observers, this.listenerCount(event));
    }
  }

  private countObservers() {
    let count = 0;
    this.events.forEach((entry, name) => {
      if (typeof name === "string" && name.startsWith("listen_")) {
        count += typeof entry === "function" ? 1 : entry.size;
      }
    });
    return count;
  }
}
