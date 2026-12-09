import type { LoggerArgs } from "@hyper-fetch/core";
import { Client, LoggerManager } from "@hyper-fetch/core";
import { act, renderHook } from "@testing-library/react";
import type { UseFetchOptionsType } from "hooks/use-fetch";
import { useFetch } from "hooks/use-fetch";

import { client, createRequest } from "../../utils";
import { advance, gateRequest, settle } from "../../utils/gate.utils";

type Data = { search: string };
type Options = UseFetchOptionsType<ReturnType<typeof createRequest<Data>>>;

const bounceTime = 1000;

/**
 * A hook is created with what it uses: the bounce timers, the logger and the lists of the requests followed by their
 * ids are made when they are first needed. A feature turned on after the mount has to work like one which was on
 * from the start, and hooks which do not use a feature must not share anything a hook using it could notice.
 */
describe("useFetch [ Lazy features ]", () => {
  let request = createRequest<Data>();
  let calls = gateRequest(request);

  const renderSearch = (options: Options = {}) => {
    const renders = { count: 0 };
    const view = renderHook(
      ({ search, ...rest }: { search: string } & Options) => {
        renders.count += 1;
        const { data, bounce } = useFetch(request.setQueryParams({ search }), { ...options, ...rest } as never);
        return { data, active: bounce.active, reset: bounce.reset };
      },
      { initialProps: { search: "a" } as { search: string } & Options },
    );
    return { ...view, renders };
  };

  const searches = () => calls.map((call) => call.request.queryParams.search);

  beforeEach(() => {
    vi.useFakeTimers();
    client.clear();
    request = createRequest<Data>();
    calls = gateRequest(request);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe("when the bounce is turned on after the mount", () => {
    const debounce: Options = { bounce: true, bounceType: "debounce", bounceTime };
    const throttle: Options = { bounce: true, bounceType: "throttle", bounceTime, bounceTimeout: bounceTime };

    it("should debounce the request of the next change", async () => {
      const { result, rerender } = renderSearch();
      await advance();
      rerender({ search: "ab" });
      await advance();
      expect(searches()).toStrictEqual(["a", "ab"]);

      rerender({ search: "abc", ...debounce });
      await advance(bounceTime - 1);
      expect(searches()).toStrictEqual(["a", "ab"]);
      expect(result.current.active).toBeTrue();

      await advance(1);
      expect(searches()).toStrictEqual(["a", "ab", "abc"]);
      expect(result.current.active).toBeFalse();
    });
    it("should render when the debounced call ends", async () => {
      const { rerender, renders } = renderSearch();
      await advance();
      rerender({ search: "ab", ...debounce });
      await advance();
      const rendersWhileWaiting = renders.count;

      await advance(bounceTime);

      expect(renders.count).toBeGreaterThan(rendersWhileWaiting);
    });
    it("should drop the waiting call with the reset", async () => {
      const { result, rerender } = renderSearch();
      await advance();
      rerender({ search: "ab", ...debounce });
      await advance();

      act(() => result.current.reset());
      await advance(bounceTime * 2);

      expect(searches()).toStrictEqual(["a"]);
    });
    it("should throttle the requests of the next changes", async () => {
      const { rerender } = renderSearch();
      await advance();

      rerender({ search: "ab", ...throttle });
      await advance();
      rerender({ search: "abc", ...throttle });
      rerender({ search: "abcd", ...throttle });
      await advance(bounceTime - 1);
      expect(searches()).toStrictEqual(["a", "ab"]);

      await advance(1);
      expect(searches()).toStrictEqual(["a", "ab", "abcd"]);
    });
    it("should not send the waiting call after the unmount", async () => {
      const { rerender, unmount } = renderSearch();
      await advance();
      rerender({ search: "ab", ...debounce });
      await advance();

      unmount();
      await advance(bounceTime * 2);

      expect(searches()).toStrictEqual(["a"]);
    });
    it("should keep the reset between the renders once the bounce is on", async () => {
      const { result, rerender } = renderSearch();
      await advance();
      rerender({ search: "a", ...debounce });
      const { reset } = result.current;

      rerender({ search: "ab", ...debounce });
      await advance(bounceTime);
      rerender({ search: "abc", ...debounce });

      expect(result.current.reset).toBe(reset);
    });
    it("should keep waiting when the bounce is turned off again", async () => {
      const { rerender } = renderSearch(debounce);
      await advance();
      rerender({ search: "ab" });
      await advance();

      rerender({ search: "ab", bounce: false });
      await advance(bounceTime);

      expect(searches()).toStrictEqual(["a", "ab"]);
    });
  });

  describe("when a hook does not use the bounce", () => {
    it("should tell that the bounce is not active", async () => {
      const { result, rerender } = renderSearch();
      await advance();
      rerender({ search: "ab" });
      await advance();

      expect(result.current.active).toBeFalse();
      expect(() => act(() => result.current.reset())).not.toThrow();
      expect(searches()).toStrictEqual(["a", "ab"]);
    });
    it("should keep the reset between the renders", async () => {
      const { result, rerender } = renderSearch();
      const { reset } = result.current;

      rerender({ search: "ab" });
      await advance();

      expect(result.current.reset).toBe(reset);
    });
    it("should not drop the waiting call of another hook with its reset", async () => {
      const idle = renderSearch();
      const bounced = renderSearch({ bounce: true, bounceType: "debounce", bounceTime });
      await advance();
      bounced.rerender({ search: "ab" });
      await advance();

      act(() => idle.result.current.reset());
      await advance(bounceTime);

      expect(searches()).toContain("ab");
    });
    it("should not drop the waiting call of another hook when it unmounts", async () => {
      const idle = renderSearch();
      const bounced = renderSearch({ bounce: true, bounceType: "debounce", bounceTime });
      await advance();
      bounced.rerender({ search: "ab" });
      await advance();

      idle.unmount();
      await advance(bounceTime);

      expect(searches()).toContain("ab");
      expect(bounced.result.current.active).toBeFalse();
    });
    it("should not be shown as active while another hook waits", async () => {
      const idle = renderSearch();
      const bounced = renderSearch({ bounce: true, bounceType: "debounce", bounceTime });
      await advance();

      bounced.rerender({ search: "ab" });
      await advance();
      idle.rerender({ search: "a" });

      expect(bounced.result.current.active).toBeTrue();
      expect(idle.result.current.active).toBeFalse();
    });
  });

  describe("when two hooks use the bounce", () => {
    it("should keep their waiting calls apart", async () => {
      const options: Options = { bounce: true, bounceType: "debounce", bounceTime };
      const first = renderSearch(options);
      const second = renderSearch(options);
      await advance();
      first.rerender({ search: "first" });
      second.rerender({ search: "second" });
      await advance();

      act(() => first.result.current.reset());
      await advance(bounceTime);

      expect(searches()).toContain("second");
      expect(searches()).not.toContain("first");
      expect(first.result.current.reset).not.toBe(second.result.current.reset);
    });
  });

  describe("when the refresh and the window events are turned on after the mount", () => {
    it("should refresh once the refresh is turned on", async () => {
      const { rerender } = renderSearch({ refresh: false, refreshTime: 500 });
      await advance();
      calls[0].succeed({ search: "a" });
      await settle();
      await advance(2000);
      expect(calls).toHaveLength(1);

      rerender({ search: "a", refresh: true });
      await advance(500);

      expect(calls).toHaveLength(2);
    });
    it("should refetch on focus once it is turned on", async () => {
      const { rerender } = renderSearch({ refetchOnFocus: false });
      await advance();
      calls[0].succeed({ search: "a" });
      await settle();
      act(() => client.appManager.setFocused(true));
      await advance();
      expect(calls).toHaveLength(1);

      rerender({ search: "a", refetchOnFocus: true });
      act(() => client.appManager.setFocused(true));
      await advance();

      expect(calls).toHaveLength(2);
    });
  });

  describe("when the hooks log", () => {
    const createLoggedClient = () => {
      const logs: LoggerArgs[] = [];
      const logged = new Client({ url: "logged-client/" })
        .setDebug(true)
        .setLogger(() => new LoggerManager({ level: "debug", logger: (log) => logs.push(log) }));
      const loggedRequest = logged.createRequest<{ response: Data }>()({ endpoint: "/logged" });
      const loggedCalls = gateRequest(loggedRequest);
      const fetchLogs = () => logs.filter((log) => log.module === "useFetch" && log.title === "Fetching data");
      return { logged, loggedRequest, loggedCalls, logs, fetchLogs };
    };

    it("should log the fetching of every hook under the module of the hook", async () => {
      const { loggedRequest, fetchLogs } = createLoggedClient();

      // Two requests - a second hook of the same request joins the first one and fetches nothing
      const otherRequest = loggedRequest.setQueryParams({ search: "other" } as never);
      renderHook(() => [useFetch(loggedRequest).data, useFetch(otherRequest).data]);
      await advance();

      expect(fetchLogs()).toHaveLength(2);
      fetchLogs().forEach((log) => {
        expect(log.level).toBe("debug");
        expect(log.extra).toStrictEqual({ request: expect.objectContaining({ endpoint: "/logged" }) });
      });
    });
    it("should log nothing while the debug mode is off", async () => {
      const { logged, loggedRequest, logs } = createLoggedClient();
      logged.setDebug(false);

      renderHook(() => useFetch(loggedRequest).data);
      await advance();

      expect(logs.filter((log) => log.module === "useFetch")).toStrictEqual([]);
    });
    it("should log to the logger set on the client after a hook has mounted", async () => {
      const { logged, loggedRequest, fetchLogs } = createLoggedClient();
      renderHook(() => useFetch(loggedRequest).data);
      await advance();
      expect(fetchLogs()).toHaveLength(1);

      const laterLogs: LoggerArgs[] = [];
      logged.setLogger(() => new LoggerManager({ level: "debug", logger: (log) => laterLogs.push(log) }));
      renderHook(() => useFetch(loggedRequest.setQueryParams({ search: "later" } as never)).data);
      await advance();

      expect(fetchLogs()).toHaveLength(1);
      expect(laterLogs.filter((log) => log.module === "useFetch" && log.title === "Fetching data")).toHaveLength(1);
    });
    it("should keep the logs of two clients apart", async () => {
      const first = createLoggedClient();
      const second = createLoggedClient();

      renderHook(() => useFetch(first.loggedRequest).data);
      renderHook(() => useFetch(second.loggedRequest).data);
      await advance();

      expect(first.fetchLogs()).toHaveLength(1);
      expect(second.fetchLogs()).toHaveLength(1);
    });
  });
});
