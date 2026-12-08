import { createClient } from "@hyper-fetch/core";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import { getColumns, getKpi, getPanel, getTableRows, parseTime } from "./stats-page.helpers";
import { useCacheStatsStore } from "@/store/applications/cache-stats.store";
import { useNetworkStore } from "@/store/applications/network.store";
import { formatSize } from "@/utils/size.utils";

const { startServer, stopServer, resetMocks, mockRequest } = createHttpMockingServer();

/**
 * Scenario used by most specs, sent one request at a time:
 * - GET    /users      cached,     200, x3
 * - GET    /users/:id  not cached, 200, x1 (id 1), 150ms delay - the slowest endpoint
 * - POST   /users      not cached, 400, x2, payload {"name":"Maciej"} (17 bytes each)
 * - DELETE /users/:id  not cached, 500, x1 (id 1)
 *
 * Expected by hand: 7 requests, 4 successful, 3 failed, 3 cached, 34 bytes sent.
 */
const SLOW_DELAY = 150;

/** React reports colliding list keys through console.error; rows with the same key can be dropped or mixed up. */
const spyOnDuplicateKeys = () => {
  const spy = vi.spyOn(console, "error");
  return () => {
    const duplicates = spy.mock.calls.filter((args) => args.some((arg) => String(arg).includes("same key")));
    spy.mockRestore();
    return duplicates;
  };
};

describe("Stats page [ E2E ]", () => {
  const env = createHyperFlowEnv();

  beforeAll(async () => {
    startServer();
    // The first request of the process pays for warming up fetch, which would distort the timing specs.
    const warmUp = createClient({
      url: "http://localhost:5000",
    }).createRequest()({ endpoint: "/warm-up" });
    mockRequest(warmUp, { data: null });
    await warmUp.send();
  });
  afterAll(() => stopServer());

  beforeEach(async () => {
    resetMocks();
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  const setup = async () => {
    const client = createClient({ url: "http://localhost:5000" });
    const { plugin } = env.connectApp({ client });

    const getUsers = client.createRequest<{ response: { id: number }[] }>()({
      endpoint: "/users",
      cache: true,
    });
    const getUser = client.createRequest<{ response: { id: number } }>()({
      endpoint: "/users/:id",
      cache: false,
    });
    const postUser = client.createRequest<{
      response: { id: number };
      payload: { name: string };
      error: { message: string };
    }>()({
      endpoint: "/users",
      method: "POST",
      cache: false,
    });
    const deleteUser = client.createRequest<{ response: null; error: { message: string } }>()({
      endpoint: "/users/:id",
      method: "DELETE",
      cache: false,
    });

    const view = env.renderApp();
    await env.waitForApp(plugin);
    await view.navigate("/applications/App/stats");
    await screen.findByRole("region", { name: "Endpoints" });

    const sendScenario = async () => {
      mockRequest(getUsers, { data: [{ id: 1 }, { id: 2 }] });
      // Mocks match by endpoint prefix and the newest wins, so `/users` goes first and params are resolved.
      mockRequest(getUser.setParams({ id: 1 }), {
        data: { id: 1 },
        delay: SLOW_DELAY,
      });
      mockRequest(postUser, { status: 400, error: { message: "Invalid" } });
      mockRequest(deleteUser.setParams({ id: 1 }), {
        status: 500,
        error: { message: "Boom" },
      });

      await getUsers.send();
      await getUsers.send();
      await getUsers.send();
      await getUser.send({ params: { id: 1 } });
      await postUser.send({ payload: { name: "Maciej" } });
      await postUser.send({ payload: { name: "Maciej" } });
      await deleteUser.send({ params: { id: 1 } });

      await waitFor(() => {
        expect(getKpi("Requests").value).toBe("7");
      });
      await waitFor(() => {
        const { requests } = useNetworkStore.getState().applications.App;
        expect(requests).toHaveLength(7);
        expect(requests.every((item) => item.isFinished)).toBeTrue();
      });
    };

    return {
      client,
      plugin,
      view,
      getUsers,
      getUser,
      postUser,
      deleteUser,
      sendScenario,
    };
  };

  /** Response time of every finished request, measured the same way the page describes it. */
  const getMeasuredResponseTimes = () =>
    useNetworkStore
      .getState()
      .applications.App.requests.map((item) => item.details!.responseTimestamp - item.response!.requestTimestamp);

  const openView = async (view: Awaited<ReturnType<typeof setup>>["view"], name: "Performance" | "Cache") => {
    await view.user.click(screen.getByRole("tab", { name }));
    await waitFor(() => expect(screen.getByRole("tab", { name })).toHaveAttribute("aria-selected", "true"));
  };

  describe("Overview", () => {
    it("should show empty states and no rates before any request", async () => {
      await setup();

      expect(getKpi("Requests").value).toBe("0");
      expect(getKpi("Success rate")).toStrictEqual({ value: "–", note: "No finished requests yet" });
      expect(getKpi("Failed")).toStrictEqual({ value: "0", note: "None so far" });
      expect(getPanel("Endpoints").getByText("No requests yet")).toBeInTheDocument();
      expect(getPanel("Failures").getByText("No failed requests")).toBeInTheDocument();
      expect(screen.getByRole("img", { name: "0 requests in the last 5 minutes" })).toBeInTheDocument();
    });

    it("should count total and successful requests and the success rate", async () => {
      const { sendScenario } = await setup();
      await sendScenario();

      // 4 / 7
      expect(getKpi("Success rate")).toStrictEqual({ value: "57.1%", note: "4 of 7 succeeded" });
      expect(getKpi("Failed")).toStrictEqual({ value: "3", note: "42.9% of requests" });
    });

    it("should sum only the payloads that were actually sent", async () => {
      const { sendScenario } = await setup();
      await sendScenario();

      // Two POSTs with {"name":"Maciej"} = 2 * 17 bytes. GET and DELETE send no body.
      await waitFor(() => {
        expect(getKpi("Sent").value).toBe("34 B");
      });
    });

    it("should chart every finished request in the traffic of the last minutes", async () => {
      const { sendScenario } = await setup();
      await sendScenario();

      expect(await screen.findByRole("img", { name: "7 requests in the last 5 minutes" })).toBeInTheDocument();
    });

    it("should count errors per endpoint and status", async () => {
      const { sendScenario } = await setup();
      await sendScenario();

      const failures = getPanel("Failures");
      await waitFor(() => {
        expect(failures.queryByText("No failed requests")).not.toBeInTheDocument();
      });
      expect(getColumns(getTableRows(failures), 3)).toStrictEqual([
        ["POST/users", "400", "2"],
        ["DELETE/users/:id", "500", "1"],
      ]);
      const statuses = within(failures.getByRole("list", { name: "Status codes" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent);
      expect(statuses).toStrictEqual(["400×2", "500×1"]);
    });

    it("should list every failing endpoint even when they share a status", async () => {
      const getDuplicateKeys = spyOnDuplicateKeys();
      const { client, view } = await setup();
      const getPosts = client.createRequest<{ error: { message: string } }>()({ endpoint: "/posts" });
      const getComments = client.createRequest<{ error: { message: string } }>()({ endpoint: "/comments" });
      mockRequest(getPosts, { status: 500, error: { message: "Boom" } });
      mockRequest(getComments, { status: 500, error: { message: "Boom" } });

      await getPosts.send();
      await getComments.send();
      await getComments.send();
      await waitFor(() => {
        expect(getKpi("Requests").value).toBe("3");
      });

      // Re-render with fresh stats to make sure rows keep their identity.
      await view.navigate("/applications/App/network");
      await view.navigate("/applications/App/stats");
      await waitFor(() => {
        expect(getColumns(getTableRows(getPanel("Failures")), 3)).toStrictEqual([
          ["GET/comments", "500", "2"],
          ["GET/posts", "500", "1"],
        ]);
      });
      expect(getDuplicateKeys()).toStrictEqual([]);
    });

    it("should rank endpoints by requests with their share, failures and time", async () => {
      const getDuplicateKeys = spyOnDuplicateKeys();
      const { sendScenario } = await setup();
      await sendScenario();

      const rows = getTableRows(getPanel("Endpoints"));
      expect(getColumns(rows, 4)).toStrictEqual([
        ["GET/users", "42.9%", "3", "–"],
        ["POST/users", "28.6%", "2", "2"],
        ["GET/users/:id", "14.3%", "1", "–"],
        ["DELETE/users/:id", "14.3%", "1", "1"],
      ]);
      const delayed = rows.find((row) => row.startsWith("GET/users/:id | "))!;
      expect(parseTime(delayed.split(" | ")[4])).toBeGreaterThanOrEqual(SLOW_DELAY);
      expect(getDuplicateKeys()).toStrictEqual([]);
    });

    it("should split the requests by method", async () => {
      const { sendScenario } = await setup();
      await sendScenario();

      // Each row reads method, count, share and average time
      const methods = within(getPanel("Methods").getByRole("list", { name: "Methods" }))
        .getAllByRole("listitem")
        .map((item) => item.textContent);
      expect(methods).toHaveLength(3);
      expect(methods[0]).toMatch(/^GET457\.1%\d+ ms$/);
      expect(methods[1]).toMatch(/^POST228\.6%\d+ ms$/);
      expect(methods[2]).toMatch(/^DELETE114\.3%\d+ ms$/);
    });

    it("should open the network page from the endpoints panel", async () => {
      const { view } = await setup();

      await view.user.click(screen.getByRole("link", { name: /Open Network/ }));

      await waitFor(() => {
        expect(view.router.state.location.pathname).toBe("/applications/App/network");
      });
    });
  });

  describe("Performance", () => {
    it("should show no data before any request", async () => {
      const { view } = await setup();
      await openView(view, "Performance");

      ["p50", "p95", "p99", "Average", "Slowest", "Fastest"].forEach((label) => {
        expect(getKpi(label, "Response times").value).toBe("–");
      });
      expect(getPanel("Latency").getByText("No responses yet")).toBeInTheDocument();
      expect(getPanel("Slowest endpoints").getByText("No endpoints measured")).toBeInTheDocument();
      expect(screen.queryByText(/NaN/)).not.toBeInTheDocument();
    });

    it("should show response time percentiles of the measured requests", async () => {
      const { view, sendScenario } = await setup();
      await sendScenario();
      await openView(view, "Performance");

      const sorted = getMeasuredResponseTimes().toSorted((a, b) => a - b);
      const nearestRank = (percentile: number) => sorted[Math.ceil((percentile / 100) * sorted.length) - 1];
      const shownTime = (label: string) => parseTime(getKpi(label, "Response times").value);

      // Shown rounded to whole ms
      expect(Math.abs(shownTime("p50") - nearestRank(50))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(shownTime("p95") - nearestRank(95))).toBeLessThanOrEqual(0.5);
      expect(Math.abs(shownTime("p99") - nearestRank(99))).toBeLessThanOrEqual(0.5);
      // The request delayed on purpose is in the tail
      expect(shownTime("p99")).toBeGreaterThanOrEqual(SLOW_DELAY);
    });

    it("should show the arithmetic mean and the extremes of all response times", async () => {
      const { view, sendScenario } = await setup();
      await sendScenario();
      await openView(view, "Performance");

      const times = getMeasuredResponseTimes();
      const mean = times.reduce((acc, time) => acc + time, 0) / times.length;
      expect(Math.abs(parseTime(getKpi("Average", "Response times").value) - mean)).toBeLessThanOrEqual(0.5);
      expect(getKpi("Average", "Response times").note).toBe("Mean of 7 responses");
      expect(Math.abs(parseTime(getKpi("Slowest", "Response times").value) - Math.max(...times))).toBeLessThanOrEqual(
        0.5,
      );
      expect(Math.abs(parseTime(getKpi("Fastest", "Response times").value) - Math.min(...times))).toBeLessThanOrEqual(
        0.5,
      );
    });

    it("should put every measured response into the latency histogram", async () => {
      const { view, sendScenario } = await setup();
      await sendScenario();
      await openView(view, "Performance");

      const bins = within(getPanel("Latency").getByRole("list", { name: "Responses by time" })).getAllByRole(
        "listitem",
      );
      const counts = bins.map((bin) => Number(/: (\d+)$/.exec(bin.getAttribute("aria-label")!)![1]));
      expect(counts.reduce((sum, count) => sum + count, 0)).toBe(7);
      // The delayed request lands in the 100 - 250 ms bin or a later one
      expect(counts.slice(4).reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(1);
    });

    it("should rank the slowest endpoints, not methods", async () => {
      const { view, sendScenario } = await setup();
      await sendScenario();
      await openView(view, "Performance");

      const rows = getTableRows(getPanel("Slowest endpoints"));
      // One row per endpoint and method, slowest first. The ranking follows measured times, which a busy machine
      // can reorder, so it is checked against the times the panel shows rather than assumed from the mock delays.
      expect(rows).toHaveLength(4);
      const times = rows.map((row) => parseTime(row.split(" | ")[2]));
      expect(times).toStrictEqual(times.toSorted((a, b) => b - a));
      const delayed = rows.find((row) => row.startsWith("GET/users/:id | "))!;
      expect(parseTime(delayed.split(" | ")[2])).toBeGreaterThanOrEqual(SLOW_DELAY);
      expect(rows.map((row) => row.split(" | ")[0])).toIncludeSameMembers([
        "GET/users/:id",
        "GET/users",
        "POST/users",
        "DELETE/users/:id",
      ]);
    });

    it("should split the average time into queue, preparation and server time", async () => {
      const { view, sendScenario } = await setup();
      await sendScenario();
      await openView(view, "Performance");

      const panel = getPanel("Where time goes");
      const server = panel.getByText("Server", { selector: "dt" }).closest("div")!.parentElement!;
      const times = getMeasuredResponseTimes();
      const mean = times.reduce((acc, time) => acc + time, 0) / times.length;
      expect(
        Math.abs(parseTime(server.querySelector("dd")!.firstElementChild!.textContent) - mean),
      ).toBeLessThanOrEqual(0.5);
      expect(panel.getByText("Queued", { selector: "dt" })).toBeInTheDocument();
      expect(panel.getByText("Preparing", { selector: "dt" })).toBeInTheDocument();
    });
  });

  describe("Cache", () => {
    it("should show empty cache panels before any request", async () => {
      const { view } = await setup();
      await openView(view, "Cache");

      expect(getKpi("Entries", "Cache totals").value).toBe("0");
      expect(getKpi("Cached requests", "Cache totals")).toStrictEqual({ value: "–", note: "No requests yet" });
      expect(getPanel("Distribution").getByText("The cache is empty")).toBeInTheDocument();
      expect(getPanel("Cached endpoints").getByText("No cached endpoints")).toBeInTheDocument();
      expect(getPanel("Not cached").getByText("Nothing skipped the cache")).toBeInTheDocument();
    });

    it("should show the share of cached requests", async () => {
      const { view, sendScenario } = await setup();
      await sendScenario();
      await openView(view, "Cache");

      // 3 cached out of 7
      expect(getKpi("Cached requests", "Cache totals")).toStrictEqual({ value: "42.9%", note: "3 of 7 requests" });
    });

    it("should show the cache size in a byte unit that matches its value", async () => {
      const { view, sendScenario } = await setup();
      await sendScenario();
      await openView(view, "Cache");

      const { cacheSize } = useCacheStatsStore.getState().applications.App.generalStats;
      expect(cacheSize).toBeGreaterThan(0);
      expect(getKpi("Cache size", "Cache totals").value).toBe(formatSize(cacheSize));
    });

    it("should list cached and not cached endpoints with their entries", async () => {
      const getDuplicateKeys = spyOnDuplicateKeys();
      const { view, sendScenario, getUser } = await setup();
      await sendScenario();
      // A second id adds a second not-cached entry for the same endpoint.
      mockRequest(getUser.setParams({ id: 2 }), { data: { id: 2 } });
      await getUser.send({ params: { id: 2 } });
      await waitFor(() => {
        expect(getKpi("Requests").value).toBe("8");
      });
      await openView(view, "Cache");

      expect(getColumns(getTableRows(getPanel("Cached endpoints")), 2)).toStrictEqual([["GET/users", "1"]]);
      expect(getColumns(getTableRows(getPanel("Not cached")), 2)).toIncludeSameMembers([
        ["GET/users/:id", "2"],
        ["POST/users", "1"],
        ["DELETE/users/:id", "1"],
      ]);
      expect(getDuplicateKeys()).toStrictEqual([]);
    });
  });
});
