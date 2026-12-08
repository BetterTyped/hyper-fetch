import { act, renderHook } from "@testing-library/react";
import type { UseFetchOptionsType } from "hooks/use-fetch";
import { useFetch } from "hooks/use-fetch";
import { isEqual } from "utils";

import { client, createRequest } from "../../utils";
import { advance, gateRequest, setCacheResponse, settle } from "../../utils/gate.utils";

type User = { id: number; name: string; label?: string };

/** The cache keeps the references of equal data by itself - without it, the hooks get equal data in new objects */
const createUserRequest = () =>
  createRequest<User, any, "/users/:id">({ endpoint: "/users/:id", structuralSharing: false });
type Request = ReturnType<ReturnType<typeof createUserRequest>["setParams"]>;

/**
 * Hooks of one request get the same cache event with the same previous data. The built-in comparison gives the same
 * answer for all of them, so it runs once for the event - a hook with its own selector, its own comparison or its
 * own previous data is still compared on its own.
 */
describe("useFetch [ Compare once ]", () => {
  let request = createUserRequest();
  let calls = gateRequest(request);
  const reads = { name: 0 };

  /** An equal user whose name counts the reads - the deep comparison reads it to compare it */
  const countedUser = (name = "Maciej"): User => {
    const user = { id: 1 } as User;
    Object.defineProperty(user, "name", {
      enumerable: true,
      get: () => {
        reads.name += 1;
        return name;
      },
    });
    return user;
  };

  const renderUser = (options?: UseFetchOptionsType<Request, User>) =>
    renderHook(() => {
      const state = useFetch(request.setParams({ id: 1 }), options);
      return { data: state.data, responseTimestamp: state.responseTimestamp, setData: state.setData };
    });

  const renderUsers = (count: number, options?: UseFetchOptionsType<Request, User>) =>
    Array.from({ length: count }, () => renderUser(options));

  /** Puts an equal user into the cache and counts how many times its name was read on the way to the hooks */
  const pushEqualUser = () => {
    reads.name = 0;
    act(() => {
      client.cache.update(request.setParams({ id: 1 }), { data: countedUser() });
    });
    return reads.name;
  };

  beforeEach(async () => {
    vi.useFakeTimers();
    client.clear();
    request = createUserRequest();
    calls = gateRequest(request);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.useRealTimers();
  });

  const answer = async () => {
    await advance();
    calls.forEach((call) => call.succeed({ id: 1, name: "Maciej" }));
    await settle();
  };

  describe("when many hooks get the same cache event", () => {
    it("should compare the data once for all of them", async () => {
      // All the hooks got the first response from one event, so they hold the same previous data
      renderUsers(100);
      await answer();

      // The comparison reads the name of the new user once - for every hook it would read it a hundred times
      expect(pushEqualUser()).toBe(1);
    });
    it("should compare every pair of the previous and the new data once", async () => {
      renderUsers(50);
      await answer();
      // An equal user goes to the cache - the mounted hooks keep the data they hold
      pushEqualUser();
      // Mounted now - they start with the user of the cache, which is another object
      renderUsers(50);
      await advance();

      // Two pairs: the name of the new user is read for both, the counted previous user for its own pair
      expect(pushEqualUser()).toBe(3);
    });
    it("should compare the hooks with their own previous data on their own", async () => {
      const views = renderUsers(20);
      await answer();
      // Every hook holds another equal user
      views.forEach((view) => {
        act(() => {
          view.result.current.setData({ id: 1, name: "Maciej" });
        });
      });
      const previous = views.map((view) => view.result.current.data);

      // The name of the new user is read once for every pair
      expect(pushEqualUser()).toBe(20);
      views.forEach((view, index) => {
        expect(view.result.current.data).toBe(previous[index]);
      });
    });
    it("should keep the previous data of every hook when the new one is equal", async () => {
      const views = renderUsers(10);
      await answer();
      const previous = views.map((view) => view.result.current.data);

      pushEqualUser();

      views.forEach((view, index) => {
        expect(view.result.current.data).toBe(previous[index]);
      });
    });
    it("should give the changed data to every hook", async () => {
      const views = renderUsers(10);
      await answer();

      act(() => {
        client.cache.update(request.setParams({ id: 1 }), { data: { id: 1, name: "Changed" } });
      });

      expect(views.every((view) => view.result.current.data?.name === "Changed")).toBeTrue();
    });
    it("should give the hooks the same time of the response", async () => {
      const views = renderUsers(10);
      await answer();
      await advance(1000);

      act(() => {
        client.cache.update(request.setParams({ id: 1 }), { data: { id: 1, name: "Changed" } });
      });

      const timestamps = views.map((view) => view.result.current.responseTimestamp?.getTime());
      expect(new Set(timestamps).size).toBe(1);
      expect(timestamps[0]).toBe(Date.now());
    });
    it("should keep the date of the response when its time did not change", async () => {
      const views = renderUsers(3);
      await answer();
      const previous = views.map((view) => view.result.current.responseTimestamp);

      act(() => {
        const entry = client.cache.get(request.setParams({ id: 1 }).cacheKey);
        setCacheResponse(request.setParams({ id: 1 }), { id: 1, name: "Changed" }, entry?.responseTimestamp);
      });

      views.forEach((view, index) => {
        expect(view.result.current.responseTimestamp).toBe(previous[index]);
      });
    });
  });

  describe("when a hook has its own comparison", () => {
    it("should select the data of a hook with a selector on its own", async () => {
      const plain = renderUsers(3);
      const selected = renderHook(
        () =>
          useFetch(request.setParams({ id: 1 }), {
            select: (user) => ({ ...user, label: user.name.toUpperCase() }),
          }).data,
      );
      await answer();

      act(() => {
        client.cache.update(request.setParams({ id: 1 }), { data: { id: 1, name: "Changed" } });
      });

      expect(selected.result.current).toStrictEqual({ id: 1, name: "Changed", label: "CHANGED" });
      expect(plain.every((view) => view.result.current.data?.label === undefined)).toBeTrue();
      expect(plain.every((view) => view.result.current.data?.name === "Changed")).toBeTrue();
    });
    it("should call the comparison of every hook which has its own", async () => {
      const deepCompare = vi.fn(isEqual);
      renderUsers(5, { deepCompare });
      await answer();
      deepCompare.mockClear();

      pushEqualUser();

      // Every hook compares the fields which changed their references: the data and the extra
      expect(deepCompare.mock.calls.length).toBeGreaterThanOrEqual(5);
      expect(deepCompare.mock.calls.length % 5).toBe(0);
    });
    it("should compare a hook with other previous data on its own", async () => {
      const views = renderUsers(3);
      await answer();
      act(() => {
        views[0].result.current.setData({ id: 1, name: "Local" });
      });
      const kept = views.slice(1).map((view) => view.result.current.data);

      act(() => {
        client.cache.update(request.setParams({ id: 1 }), { data: { id: 1, name: "Maciej" } });
      });

      expect(views[0].result.current.data).toStrictEqual({ id: 1, name: "Maciej" });
      views.slice(1).forEach((view, index) => {
        expect(view.result.current.data).toBe(kept[index]);
      });
    });
    it("should not compare when the comparison is turned off", async () => {
      const views = renderUsers(3, { deepCompare: false });
      await answer();
      const previous = views.map((view) => view.result.current.data);

      pushEqualUser();

      views.forEach((view, index) => {
        expect(view.result.current.data).not.toBe(previous[index]);
      });
    });
  });
});
