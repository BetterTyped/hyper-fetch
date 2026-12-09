/** One page for both TanStack DB rows: `?indexed=1` turns on `autoIndex: "eager"` */
import { useLiveQuery } from "@tanstack/react-db";

import { createFixture } from "../fixture";
import { createServer } from "../server";
import { createTanstackDb } from "../setup/tanstack-db";
import { type DbPage, IssueList, install } from "./harness";

const search = new URLSearchParams(location.search);
const rows = Number(search.get("rows") ?? 1000);
const { issues } = createTanstackDb(createServer(createFixture(rows)), search.get("indexed") === "1");

const List = () => {
  const { data } = useLiveQuery((q) => q.from({ issue: issues }).orderBy(({ issue }) => issue.createdAt, "desc"));
  return <IssueList issues={data} />;
};

install(
  {
    List,
    change: (id, title) =>
      issues
        .update(id, (draft) => {
          draft.title = title;
        })
        .when("settled")
        .then(
          () => true,
          () => false,
        ),
  } satisfies DbPage,
  rows,
);
