import type { DevtoolsDb } from "@hyper-fetch/plugin-devtools";
import { screen, waitFor, within } from "@testing-library/react";

import { createHyperFlowEnv } from "../../utils/hyper-flow";
import type { DbInspection } from "@/store/applications/db.store";
import { useDbStore } from "@/store/applications/db.store";

/** A db as the plugin reads it, holding the snapshot `inspect` returns */
const createInspectedDb = (initial: DbInspection) => {
  let inspection = initial;
  const listeners = new Set<() => void>();
  const db: DevtoolsDb = {
    inspect: () => inspection,
    onChange: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const update = (next: DbInspection) => {
    inspection = next;
    listeners.forEach((listener) => listener());
  };
  return { db, update };
};

const inspection: DbInspection = {
  collections: [
    {
      name: "post",
      rows: 3,
      layers: [{ id: "w1", key: 1, type: "update" }],
      subsets: [
        {
          id: "team-1",
          kind: "list",
          loader: 0,
          rows: 2,
          fresh: true,
          live: true,
          loading: false,
          error: null,
          loadedAt: 1,
          observers: 1,
        },
        {
          id: "7",
          kind: "key",
          loader: 1,
          rows: 1,
          fresh: false,
          live: false,
          loading: true,
          error: null,
          loadedAt: 0,
          observers: 1,
        },
      ],
    },
    { name: "user", rows: 0, layers: [], subsets: [] },
  ],
  queries: [
    {
      key: "q1",
      collection: "post",
      subscribers: 2,
      status: "ready",
      rows: 2,
      plan: {
        kind: "list",
        loader: 0,
        sent: [{ op: "eq", field: "teamId", value: 1 }],
        local: [{ op: "gt", field: "likes", value: 5 }],
        answeredLocally: false,
        syncs: [{ type: "update", topic: "teams/1/posts/changed" }],
      },
    },
  ],
  outbox: [],
};

/** The rows of a list, without its header */
const getRows = (testId: string) => [
  ...(screen.queryByTestId(testId)?.querySelectorAll<HTMLElement>('[role="row"][data-key]') ?? []),
];
/** The text of each cell that has any, so status glyphs are left out */
const getCells = (row: HTMLElement) =>
  within(row)
    .getAllByRole(row.dataset.key === undefined ? "cell" : "gridcell")
    .map((cell) => cell.textContent)
    .filter(Boolean);

describe("DB [ E2E ]", () => {
  const env = createHyperFlowEnv();

  beforeEach(async () => {
    await env.start();
  });

  afterEach(async () => {
    await env.stop();
  });

  const setup = async (dbs: DevtoolsDb[]) => {
    const { plugin } = env.connectApp({ dbs });
    const view = env.renderApp();
    await env.waitForApp(plugin);
    await view.navigate("/applications/App/db");
    return view;
  };

  it("explains how to inspect a db when there is none", async () => {
    await setup([]);
    expect(await screen.findByText("No dbs inspected")).toBeInTheDocument();
    expect(screen.getByText(/dbs: \[db\]/)).toBeInTheDocument();
  });

  it("shows collections, their subsets, live queries with plans, and follows changes", async () => {
    const inspected = createInspectedDb(inspection);
    const view = await setup([inspected.db]);

    await waitFor(() => expect(getRows("db-collections")).toHaveLength(2));
    // Name, rows, subsets and pending writes
    expect(getRows("db-collections").map(getCells)).toStrictEqual([
      ["post", "3", "2", "1 write", "live"],
      ["user", "0", "0", "–", "idle"],
    ]);

    await view.user.click(screen.getByRole("tab", { name: /Live queries/ }));
    const [query] = getRows("db-queries");
    expect(within(query).getByRole("img", { name: "Ready" })).toBeInTheDocument();
    expect(within(query).getByText(/Loader 0/)).toBeInTheDocument();
    expect(query.textContent).toContain("teamId = 1");
    expect(query.textContent).toContain("update teams/1/posts/changed");

    await view.user.click(screen.getByRole("tab", { name: /Collections/ }));
    await view.user.click(getRows("db-collections")[0]);
    await view.user.click(await screen.findByRole("tab", { name: /^Subsets/ }));
    const subsets = await screen.findAllByTestId("db-subset");
    expect(subsets.map(getCells)).toStrictEqual([
      ["team-1", "0", "2", "live fresh", "1"],
      ["key 7", "1", "1", "loading stale", "1"],
    ]);
    await view.user.click(screen.getByRole("tab", { name: /Outbox/ }));
    expect(screen.getByText("The outbox is empty.")).toBeInTheDocument();

    inspected.update({
      ...inspection,
      queries: [],
      outbox: [{ id: "w2", collection: "post", op: "insert", key: 9, sent: false, createdAt: 1 }],
    });
    await waitFor(() => expect(getRows("db-outbox")).toHaveLength(1));
    await view.user.click(screen.getByRole("tab", { name: /Live queries/ }));
    expect(screen.getByText("No live queries.")).toBeInTheDocument();
    await view.user.click(screen.getByRole("tab", { name: /Collections/ }));
    expect(screen.getAllByTestId("db-subset")).toHaveLength(2);
    await view.user.click(getRows("db-collections")[0]);
    expect(screen.queryAllByTestId("db-subset")).toHaveLength(0);
    expect(screen.queryByRole("complementary", { name: "Db details" })).not.toBeInTheDocument();
  });

  it("shows waiting and sent writes of the outbox, and filters them", async () => {
    const inspected = createInspectedDb({
      ...inspection,
      outbox: [
        {
          id: "w1",
          collection: "post",
          op: "update",
          key: 1,
          sent: true,
          createdAt: 1,
          values: { title: "Renamed" },
        },
        { id: "w2", collection: "post", op: "insert", key: 9, sent: false, createdAt: 2, dependsOn: ["w1"] },
      ],
    });
    const view = await setup([inspected.db]);
    await view.user.click(await screen.findByRole("tab", { name: /Outbox/ }));
    expect(getRows("db-outbox").map((row) => within(row).getAllByRole("gridcell")[2].textContent)).toStrictEqual([
      "Sent",
      "Waiting",
    ]);

    await view.user.click(
      within(screen.getByRole("group", { name: "Filter writes" })).getByRole("button", { name: "Waiting" }),
    );
    await waitFor(() => expect(getRows("db-outbox")).toHaveLength(1));

    await view.user.click(getRows("db-outbox")[0]);
    const details = within(await screen.findByTestId("db-write-details"));
    expect(details.getByText("Applied optimistically")).toBeInTheDocument();
    expect(details.getByText(/sent after the 1 write it depends on/)).toBeInTheDocument();

    await view.user.click(details.getByRole("button", { name: "Close" }));
    expect(screen.queryByRole("complementary", { name: "Db details" })).not.toBeInTheDocument();
  });

  it("shows a write without a valid queue time instead of crashing", async () => {
    // HyperFlow reads snapshots as data, so a db that reports no time must not take the page down
    const write = { id: "w1", collection: "post", op: "insert", key: 9, sent: false, queuedAt: 2 };
    const inspected = createInspectedDb({
      ...inspection,
      outbox: [write as unknown as DbInspection["outbox"][number]],
    });
    const view = await setup([inspected.db]);
    await view.user.click(await screen.findByRole("tab", { name: /Outbox/ }));

    const [row] = getRows("db-outbox");
    expect(within(row).getAllByRole("gridcell")[4]).toHaveTextContent("–");

    await view.user.click(row);
    const details = within(await screen.findByTestId("db-write-details"));
    expect(details.getByText("Queued")).toBeInTheDocument();
  });

  it("switches between several dbs", async () => {
    const first = createInspectedDb(inspection);
    const second = createInspectedDb({
      collections: [{ name: "order", rows: 1, layers: [], subsets: [] }],
      queries: [],
      outbox: [],
    });
    const view = await setup([first.db, second.db]);
    await waitFor(() => expect(getRows("db-collections")).toHaveLength(2));
    const databases = screen.getByRole("navigation", { name: "Browse dbs" });
    await view.user.click(within(databases).getByRole("button", { name: /db #2/ }));
    await waitFor(() =>
      expect(getRows("db-collections").map(getCells)).toStrictEqual([["order", "1", "0", "–", "idle"]]),
    );
    expect(useDbStore.getState().applications.App.selectedDbId).toBe("db #2");
  });

  describe("given a db that reports its rows", () => {
    const withRows: DbInspection = {
      collections: [
        {
          ...inspection.collections[0],
          layers: [
            { id: "w1", key: 1, type: "update" },
            { id: "w2", key: 9, type: "insert" },
          ],
          data: [
            {
              key: 1,
              server: { id: 1, title: "Draft", likes: 2 },
              current: { id: 1, title: "Published", likes: 2 },
              pending: [{ id: "w1", type: "update", values: { title: "Published" } }],
            },
            {
              key: 2,
              server: { id: 2, title: "Hello", likes: 7 },
              current: { id: 2, title: "Hello", likes: 7 },
              pending: [],
            },
            {
              key: 9,
              current: { id: 9, title: "New", likes: 0 },
              pending: [{ id: "w2", type: "insert", values: { id: 9 } }],
            },
          ],
        },
        { ...inspection.collections[1], data: [] },
      ],
      queries: [],
      outbox: [
        {
          id: "w1",
          collection: "post",
          op: "update",
          key: 1,
          sent: false,
          createdAt: 1,
          values: { title: "Published" },
        },
        { id: "w2", collection: "post", op: "insert", key: 9, sent: false, createdAt: 2 },
      ],
    };

    const openData = async () => {
      const view = await setup([createInspectedDb(withRows).db]);
      await view.user.click(await screen.findByRole("tab", { name: /^Data/ }));
      await waitFor(() => expect(getRows("db-rows")).toHaveLength(3));
      return view;
    };

    it("lists the rows of a collection with their fields and what pending writes do to them", async () => {
      const view = await openData();

      expect(
        within(screen.getByTestId("db-rows"))
          .getAllByRole("columnheader")
          .map((cell) => cell.textContent),
      ).toStrictEqual(["", "id", "title", "likes"]);
      expect(getRows("db-rows").map(getCells)).toStrictEqual([
        ["1", "Published", "2"],
        ["2", "Hello", "7"],
        ["9", "New", "0"],
      ]);
      expect(within(getRows("db-rows")[0]).getByRole("img", { name: "Pending update" })).toBeInTheDocument();
      expect(within(getRows("db-rows")[2]).getByRole("img", { name: "Pending insert" })).toBeInTheDocument();
      // The changed field shows the server value on hover
      expect(within(getRows("db-rows")[0]).getByText("Published")).toHaveAttribute("title", "Server: Draft");

      await view.user.click(
        within(screen.getByRole("group", { name: "Filter rows" })).getByRole("button", { name: /Pending writes/ }),
      );
      await waitFor(() => expect(getRows("db-rows")).toHaveLength(2));
      await view.user.type(screen.getByRole("searchbox", { name: "Search rows" }), "New");
      await waitFor(() => expect(getRows("db-rows").map(getCells)).toStrictEqual([["9", "New", "0"]]));

      const navigator = screen.getByRole("navigation", { name: "Browse dbs" });
      await view.user.click(within(navigator).getByRole("button", { name: /^user/ }));
      expect(await screen.findByText("user holds no rows yet.")).toBeInTheDocument();
    });

    it("shows a row as the server has it, as the app shows it and what changed, and opens its write", async () => {
      const view = await openData();
      await view.user.click(getRows("db-rows")[0]);
      const details = within(await screen.findByTestId("db-row-details"));

      expect(details.getByRole("region", { name: "Current row" })).toHaveTextContent("Published");
      await view.user.click(details.getByRole("tab", { name: "Server" }));
      expect(details.getByRole("region", { name: "Server row" })).toHaveTextContent("Draft");
      await view.user.click(details.getByRole("tab", { name: /^Changes/ }));
      expect(details.getByText("Changed in the app first")).toBeInTheDocument();
      const changed = within(details.getByRole("table", { name: "Changed fields" }))
        .getAllByRole("row")
        .slice(1);
      expect(
        changed.map((row) =>
          within(row)
            .getAllByRole("cell")
            .map((cell) => cell.textContent),
        ),
      ).toStrictEqual([["title", "Draft", "Published"]]);

      await view.user.click(details.getByRole("button", { name: /w1/ }));

      const write = within(await screen.findByTestId("db-write-details"));
      expect(screen.getByRole("tab", { name: /^Outbox/ })).toHaveAttribute("aria-selected", "true");
      expect(write.getByRole("heading")).toHaveTextContent("post / 1");
    });

    it("compares the row of a write with the server and goes back to the row", async () => {
      const view = await setup([createInspectedDb(withRows).db]);
      await view.user.click(await screen.findByRole("tab", { name: /^Outbox/ }));
      await view.user.click(getRows("db-outbox")[1]);
      const write = within(await screen.findByTestId("db-write-details"));

      await view.user.click(write.getByRole("tab", { name: "Changes" }));
      expect(write.getByText("Not on the server yet")).toBeInTheDocument();
      await view.user.click(write.getByRole("button", { name: "Open row" }));

      const row = within(await screen.findByTestId("db-row-details"));
      expect(row.getByRole("heading")).toHaveTextContent("post / 9");
      // The Changes tab was picked last in a row too, and Server says the row is not there yet
      await view.user.click(row.getByRole("tab", { name: "Server" }));
      expect(row.getByText("Not on the server")).toBeInTheDocument();
    });

    it("says to update the packages when the db does not report rows", async () => {
      const view = await setup([createInspectedDb(inspection).db]);
      await view.user.click(await screen.findByRole("tab", { name: /^Data/ }));

      expect(await screen.findByText("Rows are not reported")).toBeInTheDocument();
    });
  });
});
