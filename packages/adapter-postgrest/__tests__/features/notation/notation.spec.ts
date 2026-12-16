import { embeddedFields, filterParams, formatIn, orderParam } from "../../../src/db/notation";

describe("PostgREST notation", () => {
  it("writes each operator", () => {
    expect(filterParams("likes", "eq", 3)).toStrictEqual([["likes", "eq.3"]]);
    expect(filterParams("likes", "gt", 3)).toStrictEqual([["likes", "gt.3"]]);
    expect(filterParams("likes", "gte", 3)).toStrictEqual([["likes", "gte.3"]]);
    expect(filterParams("likes", "lt", 3)).toStrictEqual([["likes", "lt.3"]]);
    expect(filterParams("likes", "lte", 3)).toStrictEqual([["likes", "lte.3"]]);
    expect(filterParams("done", "eq", false)).toStrictEqual([["done", "eq.false"]]);
    expect(filterParams("id", "inArray", [1, 2])).toStrictEqual([["id", "in.(1,2)"]]);
  });

  it("writes dates as ISO strings", () => {
    const date = new Date("2026-12-16T10:00:00.000Z");
    expect(filterParams("created_at", "gte", date)).toStrictEqual([["created_at", "gte.2026-12-16T10:00:00.000Z"]]);
    expect(formatIn([date])).toBe('in.("2026-12-16T10:00:00.000Z")');
  });

  it("quotes strings in lists and escapes quotes and backslashes", () => {
    expect(formatIn(["a,b", 'say "hi"', String.raw`back\slash`, 7])).toBe(
      String.raw`in.("a,b","say \"hi\"","back\\slash",7)`,
    );
  });

  it("matches null as the client does", () => {
    expect(filterParams("author_id", "eq", null)).toStrictEqual([["author_id", "is.null"]]);
    // oxlint-disable-next-line unicorn/no-useless-undefined -- a field the row leaves out compares as null
    expect(filterParams("author_id", "eq", undefined)).toStrictEqual([["author_id", "is.null"]]);
    expect(filterParams("author_id", "inArray", [null])).toStrictEqual([["author_id", "is.null"]]);
    expect(filterParams("author_id", "inArray", [1, null])).toStrictEqual([
      ["or", "(author_id.is.null,author_id.in.(1))"],
    ]);
    // Every present value follows null, so gt and gte match them all, and lt and lte match nothing
    expect(filterParams("likes", "gt", null)).toStrictEqual([["likes", "not.is.null"]]);
    expect(filterParams("likes", "gte", null)).toStrictEqual([["likes", "not.is.null"]]);
    expect(filterParams("likes", "lt", null)).toStrictEqual([
      ["likes", "is.null"],
      ["likes", "not.is.null"],
    ]);
  });

  it("orders nulls as the client does", () => {
    expect(orderParam("likes", "asc")).toStrictEqual(["order", "likes.asc.nullsfirst"]);
    expect(orderParam("likes", "desc")).toStrictEqual(["order", "likes.desc.nullslast"]);
  });

  it("finds the fields a select embeds", () => {
    expect(embeddedFields()).toStrictEqual([]);
    expect(embeddedFields("*")).toStrictEqual([]);
    expect(embeddedFields("*,author:users(*)")).toStrictEqual(["author"]);
    expect(embeddedFields("id, users!author_id(name, teams(id)), ...owners(name), title")).toStrictEqual(["users"]);
  });
});
