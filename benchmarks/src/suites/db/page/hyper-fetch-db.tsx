import { useLiveQuery } from "@hyper-fetch/react";

import { createFixture } from "../fixture";
import { createServer } from "../server";
import { createHyperFetchDb } from "../setup/hyper-fetch-db";
import { type DbPage, IssueList, install } from "./harness";

const rows = Number(new URLSearchParams(location.search).get("rows") ?? 1000);
const db = createHyperFetchDb(createServer(createFixture(rows)));

const List = () => {
  const { data } = useLiveQuery(db.issue.orderBy((issue) => issue.createdAt, "desc"));
  return <IssueList issues={data} />;
};

install(
  {
    List,
    change: async (id, title) => (await db.issue.update(id, { title })).success,
  } satisfies DbPage,
  rows,
);
