/**
 * TanStack DB as its docs set up a collection backed by a server: query collections (`queryCollectionOptions`) that
 * load with a query function and write through `onInsert`, `onUpdate` and `onDelete`. A local-only collection would
 * commit at once and skip the optimistic layer, while `@hyper-fetch/db` always sends its writes, so both go through a
 * server. Used by the Node store and by the React page.
 *
 * The handlers write what the server confirmed back with the collection's direct writes, which is what the 1.0 RC asks
 * of them ("Mutation handlers must await an explicit refetch or write confirmed data before settling"). A refetch of
 * the whole collection after every write would make every write cost a full load.
 *
 * `indexed` turns on `autoIndex: "eager"`, which indexes the fields of simple `where` expressions. The default is off.
 */
import { BasicIndex, createCollection } from "@tanstack/db";
import { QueryClient } from "@tanstack/query-core";
import { queryCollectionOptions } from "@tanstack/query-db-collection";

import type { Issue, User } from "../fixture";
import { type Server, tick } from "../server";

let created = 0;

export const createTanstackDb = (server: Server, indexed: boolean) => {
  const queryClient = new QueryClient();
  const indexes = indexed ? { autoIndex: "eager" as const, defaultIndexType: BasicIndex } : {};
  /* Collection ids must be unique, and a process builds one set of collections after another */
  created += 1;

  const issues = createCollection(
    queryCollectionOptions({
      id: `issues-${created}`,
      queryClient,
      queryKey: ["issues", created],
      getKey: (issue: Issue): number => issue.id,
      queryFn: async () => {
        await tick();
        return server.listIssues();
      },
      onInsert: async ({ transaction, collection }) => {
        await tick();
        const saved = server.insertIssues(transaction.mutations.map((mutation) => mutation.modified));
        await collection.utils.writeInsert(saved);
      },
      onUpdate: async ({ transaction, collection }) => {
        await tick();
        const saved = transaction.mutations.map((mutation) =>
          server.updateIssue(mutation.original.id, mutation.changes),
        );
        await collection.utils.writeUpdate(saved);
      },
      onDelete: async ({ transaction, collection }) => {
        await tick();
        const keys = transaction.mutations.map((mutation) => mutation.original.id);
        keys.forEach((key) => server.deleteIssue(key));
        await collection.utils.writeDelete(keys);
      },
      ...indexes,
    }),
  );

  const users = createCollection(
    queryCollectionOptions({
      id: `users-${created}`,
      queryClient,
      queryKey: ["users", created],
      getKey: (user: User): number => user.id,
      queryFn: async () => {
        await tick();
        return server.listUsers();
      },
      onUpdate: async ({ transaction, collection }) => {
        await tick();
        const saved = transaction.mutations.map((mutation) =>
          server.updateUser(mutation.original.id, mutation.changes),
        );
        await collection.utils.writeUpdate(saved);
      },
      ...indexes,
    }),
  );

  return { queryClient, issues, users };
};

export type TanstackDb = ReturnType<typeof createTanstackDb>;
