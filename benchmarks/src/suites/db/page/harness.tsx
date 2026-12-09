/**
 * Runs inside the browser page of the `db` suite. Each library renders the same list with its own `useLiveQuery` and
 * changes a row with its own write; this file renders the rows, counts their renders and times the phases. Puppeteer
 * calls `window.bench.*`.
 *
 * Rows are `memo` components, as in any long list: a row renders again only when it gets a new object, so the count of
 * row renders after one change shows how many rows the library handed out anew.
 */
import { type FC, memo, useLayoutEffect } from "react";
import { type Root, createRoot } from "react-dom/client";

import type { Issue } from "../fixture";

export type DbPage = {
  /** Reads every issue, newest first, with the library's hook and renders them with `<IssueList>` */
  List: FC;
  /** Changes the title of one issue with the library's optimistic write; resolves once the server confirmed it */
  change: (id: number, title: string) => Promise<boolean>;
};

const tracker = {
  rowRenders: 0,
  listRenders: 0,
  rows: [] as readonly Issue[],
  expectedRows: 0,
  mounted: undefined as undefined | ((at: number) => void),
  expected: undefined as undefined | { id: number; title: string },
  shown: undefined as undefined | ((at: number) => void),
};

const IssueRow = memo(({ issue }: { issue: Issue }) => {
  tracker.rowRenders += 1;
  useLayoutEffect(() => {
    const { expected } = tracker;
    if (expected && issue.id === expected.id && issue.title === expected.title) tracker.shown?.(performance.now());
  }, [issue]);
  return (
    <li>
      {issue.title} · {issue.status} · P{issue.priority}
    </li>
  );
});

export const IssueList = ({ issues }: { issues: readonly Issue[] | undefined }) => {
  tracker.listRenders += 1;
  useLayoutEffect(() => {
    tracker.rows = issues ?? [];
    if (issues?.length === tracker.expectedRows) tracker.mounted?.(performance.now());
  }, [issues]);
  return (
    <ul>
      {issues?.map((issue) => (
        <IssueRow key={issue.id} issue={issue} />
      ))}
    </ul>
  );
};

const waitFor = (label: string, set: (resolve: (at: number) => void) => void) =>
  new Promise<number>((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error(`${label} timed out`)), 20_000);
    set((at) => {
      clearTimeout(timeout);
      resolve(at);
    });
  });

const nextTask = () => new Promise((resolve) => setTimeout(resolve, 0));

export const install = (page: DbPage, rows: number) => {
  let root: Root | undefined;
  let changes = 0;

  const bench = {
    /** Mounts the list, until every row is on screen. The rows arrive from the in-page server. */
    mount: async () => {
      tracker.expectedRows = rows;
      const mounted = waitFor("mount", (resolve) => {
        tracker.mounted = resolve;
      });
      const start = performance.now();
      root = createRoot(document.getElementById("root")!);
      root.render(<page.List />);
      const at = await mounted;
      tracker.mounted = undefined;
      await nextTask();
      return { ms: at - start, rows: tracker.rows.length };
    },

    /**
     * Changes the title of the row in the middle: time until it is on screen, and the renders until the server
     * confirmed the change and React settled
     */
    change: async () => {
      changes += 1;
      const target = tracker.rows[Math.floor(tracker.rows.length / 2)];
      const title = `Changed ${changes}`;
      tracker.expected = { id: target.id, title };
      tracker.rowRenders = 0;
      tracker.listRenders = 0;
      const shown = waitFor("change", (resolve) => {
        tracker.shown = resolve;
      });
      const start = performance.now();
      const write = page.change(target.id, title);
      const at = await shown;
      const confirmed = await write;
      await nextTask();
      await nextTask();
      tracker.shown = undefined;
      tracker.expected = undefined;
      const row = tracker.rows.find((issue) => issue.id === target.id);
      return {
        ms: at - start,
        confirmed,
        rowRenders: tracker.rowRenders,
        listRenders: tracker.listRenders,
        title: row?.title,
        expectedTitle: title,
        rows: tracker.rows.length,
        text: document.getElementById("root")!.textContent?.includes(title) ?? false,
      };
    },
  };

  (window as unknown as { bench: typeof bench }).bench = bench;
  document.title = "ready";
};
