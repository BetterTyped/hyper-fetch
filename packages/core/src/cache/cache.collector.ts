import { runUserCode } from "utils";

type Timer = ReturnType<typeof setTimeout>;

/** Checks of elements scheduled again or removed which the heap keeps above twice the number of the elements */
const STALE_CHECKS_ALLOWED = 32;

/**
 * In Node.js a pending timer keeps the process alive. The garbage collection is housekeeping, so its timer is
 * detached - a script which got its responses can exit without waiting for their cache time.
 */
const detachTimer = (timer: Timer) => {
  const handle: unknown = timer;
  if (typeof handle === "object" && handle !== null && "unref" in handle && typeof handle.unref === "function") {
    handle.unref();
  }
  return timer;
};

/**
 * The garbage collection of a cache: the time at which each element is checked, and one timer for all of them, set to
 * the earliest time. A timer for every element would cost a few hundred bytes of memory for each one.
 *
 * It is the `garbageCollectors` map of the cache: the keys are the scheduled elements and the value of each is the
 * timer which checks it - the same timer for all of them.
 */
export class CollectionSchedule implements Map<string, Timer> {
  readonly [Symbol.toStringTag] = "Map";

  /** Time at which each scheduled element is checked */
  private times = new Map<string, number>();
  /**
   * Min-heap of the checks, in three lists: their times, keys and the order they were scheduled in, which settles the
   * ties. A check of an element scheduled again or removed since stays in it, and is skipped when it comes up.
   */
  private heapTimes: number[] = [];
  private heapKeys: string[] = [];
  private heapOrders: number[] = [];
  private scheduledCount = 0;
  private timer: Timer | undefined = undefined;
  /** Time the timer fires at */
  private timerTime = Infinity;

  /** @param collect checks the element once its time comes - it is not scheduled anymore when it is called */
  constructor(private collect: (key: string) => void) {}

  get size(): number {
    return this.times.size;
  }

  /** Time at which the element is checked, or `undefined` when it is not scheduled */
  getTime = (key: string): number | undefined => {
    return this.times.get(key);
  };

  /** Check the element at the given time, instead of the time it was scheduled for */
  schedule = (key: string, time: number) => {
    this.times.set(key, time);
    this.push(time, key);
    // Dropped checks leave the heap only from its top - an element observed again and again behind an earlier one
    // would grow it without end
    if (this.heapTimes.length > 2 * this.times.size + STALE_CHECKS_ALLOWED) {
      this.compact();
    }
    this.arm();
  };

  get(key: string): Timer | undefined {
    return this.times.has(key) ? this.timer : undefined;
  }

  has(key: string): boolean {
    return this.times.has(key);
  }

  /** Schedules the element for the next time the timer fires. The given timer is not kept - one timer checks them all. */
  set(key: string, _timer: Timer): this {
    this.schedule(key, Number.isFinite(this.timerTime) ? this.timerTime : Date.now());
    return this;
  }

  /** Timer of the element. A missing element is scheduled, as with `set`. */
  getOrInsert(key: string, timer: Timer): Timer {
    if (!this.has(key)) {
      this.set(key, timer);
    }
    return this.get(key) ?? timer;
  }

  /** Timer of the element. A missing element is scheduled, as with `set`, with the timer the callback creates. */
  getOrInsertComputed(key: string, callback: (key: string) => Timer): Timer {
    const timer = this.get(key);
    if (timer) {
      return timer;
    }
    const created = callback(key);
    this.set(key, created);
    return this.get(key) ?? created;
  }

  delete(key: string): boolean {
    const isDeleted = this.times.delete(key);
    if (this.times.size === 0) {
      this.clear();
    }
    return isDeleted;
  }

  clear(): void {
    this.times.clear();
    this.heapTimes = [];
    this.heapKeys = [];
    this.heapOrders = [];
    this.stopTimer();
  }

  forEach(callback: (value: Timer, key: string, map: Map<string, Timer>) => void, thisArg?: unknown): void {
    const timer = this.timer as Timer;
    this.times.forEach((_, key) => callback.call(thisArg, timer, key, this));
  }

  keys(): ReturnType<Map<string, Timer>["keys"]> {
    return this.times.keys();
  }

  values(): ReturnType<Map<string, Timer>["values"]> {
    return this.toMap().values();
  }

  entries(): ReturnType<Map<string, Timer>["entries"]> {
    return this.toMap().entries();
  }

  [Symbol.iterator](): ReturnType<Map<string, Timer>["entries"]> {
    return this.entries();
  }

  /** The elements with their timer, as a plain map */
  private toMap() {
    const map = new Map<string, Timer>();
    this.forEach((timer, key) => map.set(key, timer));
    return map;
  }

  /** The timer fired: the elements whose time came are checked, then the timer is set for the next one */
  private fire = () => {
    this.timer = undefined;
    this.timerTime = Infinity;

    const now = Date.now();
    const due: string[] = [];
    while (this.heapTimes.length > 0 && this.heapTimes[0] <= now) {
      const time = this.heapTimes[0];
      const key = this.heapKeys[0];
      this.pop();
      if (this.times.get(key) === time) {
        this.times.delete(key);
        due.push(key);
      }
    }
    this.arm();
    // Elements scheduled again while they are checked wait for the timer, even when their time already came.
    // A check runs the code of the user (a storage, a logger) - one which throws leaves the others to run.
    due.forEach((key) => runUserCode(() => this.collect(key)));
  };

  /** Sets the timer for the earliest check, unless it fires early enough already */
  private arm() {
    // Checks of elements scheduled again or removed are skipped, so the timer is not set for them
    while (this.heapTimes.length > 0 && this.times.get(this.heapKeys[0]) !== this.heapTimes[0]) {
      this.pop();
    }
    if (this.heapTimes.length === 0) {
      this.stopTimer();
      return;
    }

    const earliest = this.heapTimes[0];
    const now = Date.now();
    // A timer whose time passed without firing may have been cleared by hand - every value of the map is this timer,
    // so it is set again. A timer which is only late gets replaced once a millisecond at most.
    if (this.timer !== undefined && this.timerTime <= earliest && this.timerTime >= now) {
      return;
    }
    this.stopTimer();
    this.timerTime = Math.max(earliest, now);
    this.timer = detachTimer(setTimeout(this.fire, this.timerTime - now));
  }

  private stopTimer() {
    if (this.timer !== undefined) {
      clearTimeout(this.timer);
    }
    this.timer = undefined;
    this.timerTime = Infinity;
  }

  /**
   * Builds the heap again from the checks which still count, in the order they were scheduled in. An element
   * scheduled again for the same time has more of them - the first one is kept, as it is the one which would run.
   */
  private compact() {
    const { heapTimes, heapKeys, heapOrders, times } = this;
    const current: number[] = [];
    for (let index = 0; index < heapTimes.length; index += 1) {
      if (times.get(heapKeys[index]) === heapTimes[index]) {
        current.push(index);
      }
    }
    current.sort((a, b) => heapOrders[a] - heapOrders[b]);

    this.heapTimes = [];
    this.heapKeys = [];
    this.heapOrders = [];
    const kept = new Set<string>();
    current.forEach((index) => {
      const key = heapKeys[index];
      if (!kept.has(key)) {
        kept.add(key);
        this.push(heapTimes[index], key);
      }
    });
  }

  /** Whether the check at index `a` of the heap comes before the one at `b` */
  private isBefore(a: number, b: number) {
    const { heapTimes, heapOrders } = this;
    return heapTimes[a] < heapTimes[b] || (heapTimes[a] === heapTimes[b] && heapOrders[a] < heapOrders[b]);
  }

  private swap(a: number, b: number) {
    const { heapTimes, heapKeys, heapOrders } = this;
    const time = heapTimes[a];
    heapTimes[a] = heapTimes[b];
    heapTimes[b] = time;
    const key = heapKeys[a];
    heapKeys[a] = heapKeys[b];
    heapKeys[b] = key;
    const order = heapOrders[a];
    heapOrders[a] = heapOrders[b];
    heapOrders[b] = order;
  }

  private push(time: number, key: string) {
    this.scheduledCount += 1;
    let index = this.heapTimes.length;
    this.heapTimes.push(time);
    this.heapKeys.push(key);
    this.heapOrders.push(this.scheduledCount);

    while (index > 0) {
      const parent = (index - 1) >> 1;
      if (!this.isBefore(index, parent)) {
        break;
      }
      this.swap(index, parent);
      index = parent;
    }
  }

  /** Removes the earliest check */
  private pop() {
    const last = this.heapTimes.length - 1;
    this.swap(0, last);
    this.heapTimes.pop();
    this.heapKeys.pop();
    this.heapOrders.pop();

    let index = 0;
    const { length } = this.heapTimes;
    for (;;) {
      const left = index * 2 + 1;
      const right = left + 1;
      let first = index;
      if (left < length && this.isBefore(left, first)) {
        first = left;
      }
      if (right < length && this.isBefore(right, first)) {
        first = right;
      }
      if (first === index) {
        return;
      }
      this.swap(index, first);
      index = first;
    }
  }
}
