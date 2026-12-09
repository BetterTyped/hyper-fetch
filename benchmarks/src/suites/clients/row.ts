/**
 * The row every generated backend answers a read with. It lives apart from `generate.ts`, so the child process that
 * checks a client against it does not load the TypeScript compiler.
 */
export const CREATED_AT = "2026-01-01T00:00:00.000Z";

export const expectedRow = (index: number, id: string) => ({
  id,
  name: `name-${id}`,
  index,
  count: 1,
  tags: ["a", "b"],
  status: "active",
  meta: { createdAt: CREATED_AT, owner: { id: "1", email: "a@b.c" } },
});
