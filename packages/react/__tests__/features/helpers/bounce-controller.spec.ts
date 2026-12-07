import { createBounceController } from "utils/bounce-controller.utils";

/**
 * The controller replaces the debounce and throttle hooks of useFetch. It keeps their behavior: the timers, the state
 * of a waiting call and the re-render requested only by a state which was read.
 */
describe("Bounce controller", () => {
  const time = 100;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(10_000);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("when a call is debounced", () => {
    it("should run the callback after the delay", () => {
      const callback = vi.fn();
      const controller = createBounceController(vi.fn());

      controller.debounce(callback, time);
      vi.advanceTimersByTime(time - 1);
      expect(callback).not.toHaveBeenCalled();

      vi.advanceTimersByTime(1);
      expect(callback).toHaveBeenCalledTimes(1);
    });

    it("should run only the last callback when the calls repeat during the delay", () => {
      const first = vi.fn();
      const second = vi.fn();
      const controller = createBounceController(vi.fn());

      controller.debounce(first, time);
      vi.advanceTimersByTime(time - 1);
      controller.debounce(second, time);
      vi.advanceTimersByTime(time);

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });

    it("should be active until the callback runs", () => {
      const controller = createBounceController(vi.fn());

      expect(controller.getIsDebouncing()).toBe(false);
      controller.debounce(vi.fn(), time);
      expect(controller.getIsDebouncing()).toBe(true);

      vi.advanceTimersByTime(time);
      expect(controller.getIsDebouncing()).toBe(false);
    });

    it("should not report the changes of a state which was not read", () => {
      const onChange = vi.fn();
      const controller = createBounceController(onChange);

      controller.debounce(vi.fn(), time);
      vi.advanceTimersByTime(time);

      expect(onChange).not.toHaveBeenCalled();
    });

    it("should report the start and the end of the wait once the state was read", () => {
      const onChange = vi.fn();
      const controller = createBounceController(onChange);
      controller.getIsDebouncing();

      controller.debounce(vi.fn(), time);
      expect(onChange).toHaveBeenCalledTimes(1);

      vi.advanceTimersByTime(time);
      expect(onChange).toHaveBeenCalledTimes(2);
    });

    it("should report the end of the wait after the callback has run", () => {
      const order: string[] = [];
      const controller = createBounceController(() => order.push("change"));
      controller.getIsDebouncing();

      controller.debounce(() => order.push("callback"), time);
      vi.advanceTimersByTime(time);

      expect(order).toStrictEqual(["change", "callback", "change"]);
    });

    it("should drop the waiting call on reset", () => {
      const callback = vi.fn();
      const controller = createBounceController(vi.fn());

      controller.debounce(callback, time);
      controller.resetDebounce();
      vi.advanceTimersByTime(time);

      expect(callback).not.toHaveBeenCalled();
      expect(controller.getIsDebouncing()).toBe(false);
    });

    it("should not report a change on reset", () => {
      const onChange = vi.fn();
      const controller = createBounceController(onChange);
      controller.getIsDebouncing();
      controller.debounce(vi.fn(), time);
      onChange.mockClear();

      controller.resetDebounce();

      expect(onChange).not.toHaveBeenCalled();
    });
  });

  describe("when a call is throttled", () => {
    it("should run the first callback at once", () => {
      const callback = vi.fn();
      const controller = createBounceController(vi.fn());

      controller.throttle(callback, time, time);

      expect(callback).toHaveBeenCalledTimes(1);
      expect(controller.getIsThrottling()).toBe(false);
    });

    it("should postpone a call made during the interval by the timeout", () => {
      const callback = vi.fn();
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, time / 2);

      controller.throttle(callback, time, time / 2);
      expect(callback).not.toHaveBeenCalled();
      expect(controller.getIsThrottling()).toBe(true);

      vi.advanceTimersByTime(time / 2);
      expect(callback).toHaveBeenCalledTimes(1);
      expect(controller.getIsThrottling()).toBe(false);
    });

    it("should run only the last call made during the interval", () => {
      const first = vi.fn();
      const second = vi.fn();
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, time);

      controller.throttle(first, time, time);
      vi.advanceTimersByTime(time / 2);
      controller.throttle(second, time, time);
      vi.advanceTimersByTime(time);

      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
    });

    it("should drop a call made during the interval when the timeout is turned off", () => {
      const callback = vi.fn();
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, false);

      controller.throttle(callback, time, false);
      vi.advanceTimersByTime(time * 10);

      expect(callback).not.toHaveBeenCalled();
      expect(controller.getIsThrottling()).toBe(false);
    });

    it("should run a call made after the interval at once", () => {
      const callback = vi.fn();
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, time);
      vi.advanceTimersByTime(time);

      controller.throttle(callback, time, time);

      expect(callback).toHaveBeenCalledTimes(1);
    });

    it("should not report the changes of a state which was not read", () => {
      const onChange = vi.fn();
      const controller = createBounceController(onChange);

      controller.throttle(vi.fn(), time, time);
      controller.throttle(vi.fn(), time, time);
      vi.advanceTimersByTime(time);

      expect(onChange).not.toHaveBeenCalled();
    });

    it("should report the first call and its run once the state was read", () => {
      const onChange = vi.fn();
      const controller = createBounceController(onChange);
      controller.getIsThrottling();

      controller.throttle(vi.fn(), time, time);

      expect(onChange).toHaveBeenCalledTimes(2);
    });

    it("should report the run of a postponed call", () => {
      const onChange = vi.fn();
      const controller = createBounceController(onChange);
      controller.getIsThrottling();
      controller.throttle(vi.fn(), time, time);
      controller.throttle(vi.fn(), time, time);
      onChange.mockClear();

      vi.advanceTimersByTime(time);

      expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("should drop the waiting call on reset", () => {
      const callback = vi.fn();
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, time);
      controller.throttle(callback, time, time);

      controller.resetThrottle();
      vi.advanceTimersByTime(time);

      expect(callback).not.toHaveBeenCalled();
      expect(controller.getIsThrottling()).toBe(false);
    });
  });

  describe("when both are used", () => {
    it("should keep their states apart", () => {
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, time);

      controller.debounce(vi.fn(), time);

      expect(controller.getIsDebouncing()).toBe(true);
      expect(controller.getIsThrottling()).toBe(false);
    });

    it("should keep the throttled call when the debounce is reset", () => {
      const throttled = vi.fn();
      const debounced = vi.fn();
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, time);
      controller.throttle(throttled, time, time);
      controller.debounce(debounced, time);

      controller.resetDebounce();
      vi.advanceTimersByTime(time);

      expect(throttled).toHaveBeenCalledTimes(1);
      expect(debounced).not.toHaveBeenCalled();
    });

    it("should drop every waiting call on clear", () => {
      const throttled = vi.fn();
      const debounced = vi.fn();
      const controller = createBounceController(vi.fn());
      controller.throttle(vi.fn(), time, time);
      controller.throttle(throttled, time, time);
      controller.debounce(debounced, time);

      controller.clear();
      vi.advanceTimersByTime(time);

      expect(throttled).not.toHaveBeenCalled();
      expect(debounced).not.toHaveBeenCalled();
      expect(vi.getTimerCount()).toBe(0);
    });
  });
});
