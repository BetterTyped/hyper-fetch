import { act, renderHook } from "@testing-library/react";
import { useFetch } from "hooks/use-fetch";
import { useSubmit } from "hooks/use-submit";

import { client, createRequest } from "../../../utils";
import { advance, gateRequest, settle } from "../../../utils/gate.utils";

type User = { id: number };

/**
 * The hooks remember which requests got their last response, to tell a request removed from the queue after it
 * from one removed before it. A hook lives as long as its component - one which refreshes every second for a day
 * answers 86 400 requests - so the id of a request must be forgotten once nothing can ask about it anymore.
 *
 * The ids are kept in a `Set` inside of the hook, which no test can reach. Every `Set` which received one of the
 * ids is recorded instead, and none of them may still hold it when the request is over.
 */
describe("useRequestEvents [ Request ids ]", () => {
  let request = createRequest<User>();
  let calls = gateRequest(request);
  let sets = new Set<Set<unknown>>();

  const setsHolding = (ids: string[]) => {
    return [...sets].filter((set) => ids.some((id) => set.has(id))).map((set) => [...set]);
  };

  beforeEach(() => {
    vi.useFakeTimers();
    client.clear();
    request = createRequest<User>();
    calls = gateRequest(request);
    sets = new Set();
    const { add } = Set.prototype;
    vi.spyOn(Set.prototype, "add").mockImplementation(function addAndRecord(this: Set<unknown>, value: unknown) {
      if (typeof value === "string" && this !== sets) {
        add.call(sets, this);
      }
      return add.call(this, value);
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  describe("when useFetch answers many requests", () => {
    it("should not keep the ids of the answered requests", async () => {
      const { result } = renderHook(() => {
        const state = useFetch(request);
        return { data: state.data, refetch: state.refetch };
      });
      await advance();
      calls[0].succeed({ id: 0 });
      await settle();

      for (let index = 1; index <= 5; index += 1) {
        act(() => result.current.refetch());
        // eslint-disable-next-line no-await-in-loop -- the requests are answered one after another
        await advance();
        calls[index].succeed({ id: index });
        // eslint-disable-next-line no-await-in-loop
        await settle();
      }

      expect(calls).toHaveLength(6);
      expect(result.current.data).toStrictEqual({ id: 5 });
      expect(setsHolding(calls.map((call) => call.requestId))).toStrictEqual([]);
    });
    it("should not keep the ids of the failed requests", async () => {
      const { result } = renderHook(() => {
        const state = useFetch(request);
        return { error: state.error, refetch: state.refetch };
      });
      await advance();
      calls[0].fail();
      await settle();
      act(() => result.current.refetch());
      await advance();
      calls[1].fail();
      await settle();

      expect(result.current.error).not.toBeNull();
      expect(setsHolding(calls.map((call) => call.requestId))).toStrictEqual([]);
    });
    it("should not keep the ids of the requests sent by another hook of the same request", async () => {
      const { result } = renderHook(() => {
        const first = useFetch(request);
        const second = useFetch(request);
        return { data: [first.data, second.data], refetch: first.refetch };
      });
      await advance();
      calls[0].succeed({ id: 0 });
      await settle();
      act(() => result.current.refetch());
      await advance();
      calls[1].succeed({ id: 1 });
      await settle();

      expect(result.current.data).toStrictEqual([{ id: 1 }, { id: 1 }]);
      expect(setsHolding(calls.map((call) => call.requestId))).toStrictEqual([]);
    });
  });

  describe("when useSubmit answers many requests", () => {
    it("should not keep the ids of the submitted requests after their response", async () => {
      const { result } = renderHook(() => {
        const state = useSubmit(request);
        return { data: state.data, submit: state.submit };
      });

      for (let index = 0; index < 4; index += 1) {
        let response: Promise<unknown> = Promise.resolve();
        act(() => {
          response = result.current.submit();
        });
        // eslint-disable-next-line no-await-in-loop -- the requests are answered one after another
        await advance();
        calls[index].succeed({ id: index });
        // eslint-disable-next-line no-await-in-loop
        await settle();
        // eslint-disable-next-line no-await-in-loop
        await act(async () => {
          await response;
        });
      }

      expect(calls).toHaveLength(4);
      expect(result.current.data).toStrictEqual({ id: 3 });
      expect(setsHolding(calls.map((call) => call.requestId))).toStrictEqual([]);
    });
    it("should not keep the ids of the submitted requests which failed", async () => {
      const { result } = renderHook(() => {
        const state = useSubmit(request);
        return { error: state.error, submit: state.submit };
      });

      let response: Promise<unknown> = Promise.resolve();
      act(() => {
        response = result.current.submit();
      });
      await advance();
      calls[0].fail();
      await settle();
      await act(async () => {
        await response;
      });

      expect(result.current.error).not.toBeNull();
      expect(setsHolding(calls.map((call) => call.requestId))).toStrictEqual([]);
    });
  });
});
