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
});
