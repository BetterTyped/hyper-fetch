/** The longest delay a timer takes. A longer one fires at once. */
const MAX_TIMER_DELAY = 2 ** 31 - 1;

/**
 * Runs a callback once `delay` milliseconds have passed, and returns a function that cancels it. An infinite delay
 * never runs it, and a delay longer than a timer takes is waited in parts.
 */
export const startTimer = (callback: () => void, delay: number): (() => void) => {
  if (delay === Infinity) {
    return () => {};
  }
  let timer: ReturnType<typeof setTimeout>;
  const wait = (left: number) => {
    timer = setTimeout(
      () => {
        if (left > MAX_TIMER_DELAY) {
          wait(left - MAX_TIMER_DELAY);
        } else {
          callback();
        }
      },
      Math.min(left, MAX_TIMER_DELAY),
    );
  };
  wait(delay);
  return () => clearTimeout(timer);
};
