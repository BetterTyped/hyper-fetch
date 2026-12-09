import { createClient } from "@hyper-fetch/core";
import type { DevtoolsDb } from "@hyper-fetch/plugin-devtools";
import { Socket } from "@hyper-fetch/sockets";
import { createHttpMockingServer } from "@hyper-fetch/testing";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import type { DbInspection } from "@/store/applications/db.store";
import { useModuleViews } from "@/store/general/module-views.store";

const { startServer, stopServer, resetMocks, mockRequest } = createHttpMockingServer();

/** The Stats item every module has in its navigator */
const getStatsItem = () => screen.getByTestId("module-stats-nav");

/** A table of a stats panel as rows of cell texts, without its header */
const getTable = (name: string) =>
  within(screen.getByRole("table", { name }))
    .getAllByRole("row")
    .slice(1)
    .map((row) => within(row).getAllByRole("cell").map((cell) => cell.textContent));

/** The value under a headline number of a strip */
const getKpi = (strip: string, label: string) => within(screen.getByLabelText(strip)).getByText(label).nextElementSibling;

describe("Module stats [ Navigator ]", () => {
  const env = createHyperFlowEnv();

  beforeAll(() => startServer());
  afterAll(() => stopServer());

  beforeEach(async () => {
    resetMocks();
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  describe("given the Network module", () => {
    const setup = async () => {
      const client = createClient({ url: "http://localhost:5000" });
      const { plugin } = env.connectApp({ client });
      const view = env.renderApp();
      await env.waitForApp(plugin);
      const getUsers = client.createRequest<{ response: { id: number }[] }>()({ endpoint: "/users" });
      const getPosts = client.createRequest<{ response: { id: number }[] }>()({ endpoint: "/posts" });
      mockRequest(getUsers, { data: [{ id: 1 }] });
      mockRequest(getPosts, { status: 500, data: null });
      await getUsers.send();
      await getUsers.send();
      await getPosts.send();
      await view.navigate("/applications/App/network");
      await screen.findByTestId("network-list");
      return { view };
    };

    it("should swap the list for the numbers of the requests and back", async () => {
      const { view } = await setup();

      await view.user.click(getStatsItem());

      const stats = await screen.findByRole("region", { name: "Network stats" });
      expect(getStatsItem()).toHaveAttribute("aria-pressed", "true");
      expect(screen.queryByTestId("network-list")).not.toBeInTheDocument();
      await waitFor(() => {
        expect(getKpi("Totals", "Requests")).toHaveTextContent("3");
      });
      expect(getKpi("Totals", "Failed")).toHaveTextContent("1");
      expect(within(stats).getByRole("table", { name: "Endpoints by requests" })).toHaveTextContent("/users");
      expect(within(stats).getByLabelText("Response times")).toBeInTheDocument();

      await view.user.click(screen.getByRole("button", { name: /^All requests/ }));

      expect(await screen.findByTestId("network-list")).toBeInTheDocument();
      expect(screen.queryByRole("region", { name: "Network stats" })).not.toBeInTheDocument();
      expect(getStatsItem()).toHaveAttribute("aria-pressed", "false");
    });

    it("should keep the numbers open when coming back to the module", async () => {
      const { view } = await setup();
      await view.user.click(getStatsItem());
      await screen.findByRole("region", { name: "Network stats" });

      await view.navigate("/applications/App/cache");
      await screen.findByTestId("cache-page");
      // Every module keeps its own view
      expect(screen.queryByRole("region", { name: "Cache stats" })).not.toBeInTheDocument();
      await view.navigate("/applications/App/network");

      expect(await screen.findByRole("region", { name: "Network stats" })).toBeInTheDocument();
      expect(useModuleViews.getState().views).toStrictEqual({ network: "stats" });
    });
  });

  describe("given the Cache and Queues modules", () => {
    it("should show the cache entries and the processed queues", async () => {
      const client = createClient({ url: "http://localhost:5000" });
      const { plugin } = env.connectApp({ client });
      const view = env.renderApp();
      await env.waitForApp(plugin);
      const getUsers = client.createRequest<{ response: { id: number }[] }>()({ endpoint: "/users" });
      mockRequest(getUsers, { data: [{ id: 1 }] });
      await getUsers.send();
      await getUsers.send();

      await view.navigate("/applications/App/cache");
      await screen.findByTestId("cache-list");
      await view.user.click(getStatsItem());
      await screen.findByRole("region", { name: "Cache stats" });
      expect(getKpi("Cache totals", "Entries")).toHaveTextContent("1");

      await view.navigate("/applications/App/queues");
      await screen.findByTestId("queues-list");
      await view.user.click(getStatsItem());
      await screen.findByRole("region", { name: "Queues stats" });
      expect(getKpi("Queue totals", "Processed")).toHaveTextContent("2");
      expect(getTable("Queues by requests")).toStrictEqual([["GET/users_", "", "2", "–", expect.any(String)]]);
      expect(screen.getByText("Nothing in the queues")).toBeInTheDocument();
    });
  });

  describe("given the Sockets module", () => {
    it("should rank the topics and count what each connection received, sent and failed", async () => {
      const socket = new Socket({ url: "ws://localhost:6000", reconnect: 0, adapterOptions: { autoConnect: false } });
      const { plugin } = env.connectApp({ sockets: [socket] });
      const view = env.renderApp();
      await env.waitForApp(plugin);
      await view.navigate("/applications/App/sockets");
      await screen.findByTestId("sockets-page");

      socket.events.emitListenerEvent({ topic: "prices", data: { symbol: "BTC" }, extra: {} });
      socket.events.emitListenerEvent({ topic: "prices", data: { symbol: "ETH" }, extra: {} });
      socket.events.emitListenerEvent({ topic: "news", data: "Released", extra: {} });
      const emitter = socket.createEmitter<string>()({ topic: "chat" }).setPayload("lost");
      socket.events.emitEmitterError({ error: new Error("Socket is closed"), emitter });

      await view.user.click(await screen.findByTestId("module-stats-nav"));
      await screen.findByRole("region", { name: "Sockets stats" });

      await waitFor(() => {
        expect(getKpi("Socket totals", "Received")).toHaveTextContent("3");
      });
      expect(getKpi("Socket totals", "Failed sends")).toHaveTextContent("1");
      expect(getKpi("Socket totals", "Topics")).toHaveTextContent("2");
      expect(getTable("Topics by messages").map((row) => [row[0], ...row.slice(2)])).toStrictEqual([
        ["prices", "2", "–"],
        ["news", "1", "–"],
      ]);
      expect(getTable("Connections")[0].slice(1, 4)).toStrictEqual(["3", "0", "1"]);
      // The tabs of the log are for the list, so they step aside while the numbers show
      expect(screen.queryByRole("tablist", { name: "Views" })).not.toBeInTheDocument();
    });
  });

  describe("given the DB module", () => {
    const inspection: DbInspection = {
      collections: [
        { name: "post", rows: 3, layers: [{ id: "w1", key: 1, type: "update" }], subsets: [] },
        { name: "user", rows: 7, layers: [], subsets: [] },
      ],
      queries: [],
      outbox: [
        { id: "w1", collection: "post", op: "update", key: 1, sent: true, createdAt: 1 },
        { id: "w2", collection: "post", op: "insert", key: 9, sent: false, createdAt: 2 },
      ],
    };

    it("should rank the collections by rows and count the pending writes of each", async () => {
      const db: DevtoolsDb = { inspect: () => inspection, onChange: () => () => {} };
      const { plugin } = env.connectApp({ dbs: [db] });
      const view = env.renderApp();
      await env.waitForApp(plugin);
      await view.navigate("/applications/App/db");
      await view.user.click(await screen.findByTestId("module-stats-nav"));
      await screen.findByRole("region", { name: "Db stats" });

      expect(getKpi("Db totals", "Rows")).toHaveTextContent("10");
      expect(getKpi("Db totals", "Pending writes")).toHaveTextContent("2");
      expect(getTable("Collections by rows").map((row) => [row[0], row[2], row[3]])).toStrictEqual([
        ["user", "7", "–"],
        ["post", "3", "1"],
      ]);
      expect(getTable("Pending writes by collection")).toStrictEqual([["post", "1", "1", "–", "1"]]);
    });
  });
});
