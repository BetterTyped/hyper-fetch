/**
 * The backend both libraries load from and write to, in the same process. HyperFetch reaches it through an adapter
 * and TanStack DB through its query function and mutation handlers. Each call answers after one macrotask, as a
 * response from the network would, and hands out copies, as parsed JSON would, so neither library can keep a reference
 * to the server's own rows.
 */
import type { Fixture, Issue, User } from "./fixture";

/**
 * One turn of the event loop. Node has `setImmediate`. The browser clamps nested `setTimeout(0)` to 4 ms, so the page
 * posts a message to itself instead.
 */
export const tick: () => Promise<void> =
  typeof setImmediate === "function"
    ? () => new Promise((resolve) => setImmediate(resolve))
    : (() => {
        const channel = new MessageChannel();
        const queue: (() => void)[] = [];
        channel.port1.onmessage = () => queue.shift()?.();
        return () =>
          new Promise<void>((resolve) => {
            queue.push(resolve);
            channel.port2.postMessage(0);
          });
      })();

export class ServerError extends Error {}

export type Server = ReturnType<typeof createServer>;

export const createServer = (fixture: Fixture) => {
  const issues = new Map<number, Issue>(fixture.issues.map((issue) => [issue.id, { ...issue }]));
  const users = new Map<number, User>(fixture.users.map((user) => [user.id, { ...user }]));

  const state = {
    /** Every request that reached the server: loads, writes and failed writes */
    calls: 0,
    /** While true, every write is refused, so the client has to roll it back */
    fail: false,
  };

  const write = () => {
    state.calls += 1;
    if (state.fail) throw new ServerError("The server refused the write");
  };

  return {
    state,
    listIssues: (): Issue[] => {
      state.calls += 1;
      return Array.from(issues.values(), (issue) => ({ ...issue }));
    },
    listUsers: (): User[] => {
      state.calls += 1;
      return Array.from(users.values(), (user) => ({ ...user }));
    },
    updateIssue: (id: number, changes: Partial<Issue>): Issue => {
      write();
      const saved = { ...issues.get(id)!, ...changes, id };
      issues.set(id, saved);
      return { ...saved };
    },
    deleteIssue: (id: number) => {
      write();
      issues.delete(id);
    },
    insertIssues: (rows: Issue[]): Issue[] => {
      write();
      return rows.map((row) => {
        issues.set(row.id, { ...row });
        return { ...row };
      });
    },
    updateUser: (id: number, changes: Partial<User>): User => {
      write();
      const saved = { ...users.get(id)!, ...changes, id };
      users.set(id, saved);
      return { ...saved };
    },
  };
};
