/**
 * Seeded rows for the `db` suite, shaped like TanStack DB's own benchmark: issues and the users who wrote them, the
 * same number of each. The same seed gives the same rows in every process and in the browser page, so both libraries
 * read the same data, and the expected result of every query can be computed here without either library.
 */

export type IssueStatus = "open" | "in_progress" | "closed";

export type Issue = {
  id: number;
  title: string;
  status: IssueStatus;
  priority: number;
  authorId: number;
  createdAt: number;
};

export type User = { id: number; name: string; email: string };

export type Fixture = { size: number; issues: Issue[]; users: User[] };

/** mulberry32: small, fast and the same on every platform */
const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const BASE_TIME = 1_700_000_000_000;

export const createFixture = (size: number, seed = 42): Fixture => {
  const next = random(seed);
  const users: User[] = Array.from({ length: size }, (_, i) => ({
    id: i + 1,
    name: `User ${i + 1}`,
    email: `user${i + 1}@example.com`,
  }));
  /*
   * Every issue gets its own creation time, from a shuffled order: two equal sort values would let the libraries put
   * the rows in different orders and both be right.
   */
  const order = Array.from({ length: size }, (_, i) => i);
  for (let i = order.length - 1; i > 0; i -= 1) {
    const j = Math.floor(next() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  const issues: Issue[] = Array.from({ length: size }, (_, i) => {
    const roll = next();
    return {
      id: i + 1,
      title: `Issue ${i + 1}`,
      status: roll < 0.4 ? "open" : roll < 0.6 ? "in_progress" : "closed",
      priority: 1 + Math.floor(next() * 4),
      authorId: 1 + Math.floor(next() * size),
      createdAt: BASE_TIME + order[i] * 60_000,
    };
  });
  return { size, issues, users };
};

/** New issues for the bulk insert: open and newer than every seeded one, so they take over the newest-50 window */
export const newIssues = (fixture: Fixture, count: number): Issue[] =>
  Array.from({ length: count }, (_, i) => ({
    id: fixture.size + i + 1,
    title: `New issue ${i + 1}`,
    status: "open",
    priority: 1,
    authorId: 1 + (i % fixture.size),
    createdAt: BASE_TIME + (fixture.size + i) * 60_000,
  }));

/* ------------------------------------------------------------------------------------------------------------------ */
/* Expected results, computed without either library                                                                  */
/* ------------------------------------------------------------------------------------------------------------------ */

const newestFirst = (a: Issue, b: Issue) => b.createdAt - a.createdAt;

export const expectOpen = (issues: Issue[], limit = Infinity) =>
  issues
    .filter((issue) => issue.status === "open")
    .sort(newestFirst)
    .slice(0, limit)
    .map((issue) => issue.id);

export const expectByAuthor = (issues: Issue[], authorId: number, limit: number) =>
  issues
    .filter((issue) => issue.authorId === authorId)
    .sort(newestFirst)
    .slice(0, limit)
    .map((issue) => issue.id);
