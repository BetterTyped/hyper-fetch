type BounceTimer = ReturnType<typeof setTimeout> | null;

export type BounceController = {
  /**
   * Postpones the callback until the calls stop for the given time. Every call starts the wait again.
   */
  debounce: (callback: VoidFunction, delay: number) => void;
  /**
   * Runs the callback at most once per interval. A call made during the interval is postponed by the timeout,
   * or dropped when the timeout is turned off.
   */
  throttle: (callback: VoidFunction, interval: number, timeout: number | false) => void;
  /** Whether a debounced call waits for its timer. Reading it makes the changes of the state re-render. */
  getIsDebouncing: () => boolean;
  /** Whether a throttled call waits for its timer. Reading it makes the changes of the state re-render. */
  getIsThrottling: () => boolean;
  /** Drops the debounced call which waits for its timer */
  resetDebounce: VoidFunction;
  /** Drops the throttled call which waits for its timer */
  resetThrottle: VoidFunction;
  /** Drops every waiting call - the timers must not outlive the component */
  clear: VoidFunction;
};

/**
 * Debounce and throttle of a single hook, kept outside of the React state. The hook creates it once and keeps it
 * in a ref, so it costs nothing on the renders which do not bounce anything.
 * The debounce and the throttle have their own timers and their own state, like two separate hooks would.
 *
 * @param onChange called when a state which was read has changed, to render it
 * @internal
 */
export const createBounceController = (onChange: VoidFunction): BounceController => {
  let debounceTimer: BounceTimer = null;
  let isDebounceObserved = false;

  let throttleTimer: BounceTimer = null;
  let isThrottleObserved = false;
  let isThrottleIdle = true;
  let lastThrottleRun = 0;

  const resetDebounce = () => {
    if (debounceTimer !== null) {
      clearTimeout(debounceTimer);
    }
    debounceTimer = null;
  };

  const resetThrottle = () => {
    if (throttleTimer !== null) {
      clearTimeout(throttleTimer);
    }
    throttleTimer = null;
  };

  const emitDebounceChange = () => {
    if (isDebounceObserved) {
      onChange();
    }
  };

  const emitThrottleChange = () => {
    isThrottleIdle = false;
    if (isThrottleObserved) {
      onChange();
    }
  };

  return {
    debounce: (callback, delay) => {
      resetDebounce();
      debounceTimer = setTimeout(() => {
        debounceTimer = null;
        callback();
        emitDebounceChange();
      }, delay);
      emitDebounceChange();
    },
    throttle: (callback, interval, timeout) => {
      const run = () => {
        lastThrottleRun = Date.now();
        callback();
        emitThrottleChange();
      };
      const canRun = Date.now() >= lastThrottleRun + interval;

      if (isThrottleIdle) {
        emitThrottleChange();
      }
      resetThrottle();

      if (canRun) {
        run();
      } else if (timeout) {
        throttleTimer = setTimeout(() => {
          throttleTimer = null;
          isThrottleIdle = true;
          run();
        }, timeout);
      }
    },
    getIsDebouncing: () => {
      isDebounceObserved = true;
      return debounceTimer !== null;
    },
    getIsThrottling: () => {
      isThrottleObserved = true;
      return throttleTimer !== null;
    },
    resetDebounce,
    resetThrottle,
    clear: () => {
      resetDebounce();
      resetThrottle();
    },
  };
};
