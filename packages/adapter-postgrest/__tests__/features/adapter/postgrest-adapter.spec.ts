import { Client, stringifyQueryParams } from "@hyper-fetch/core";

import type { PostgrestQueryParams } from "../../../src";
import { PostgrestAdapter, isPostgrestAdapter, postgrestQueryParams } from "../../../src";
import { POSTGREST_URL, resetBackend, startBackend, stopBackend } from "../../utils/backend";

describe("postgrestQueryParams", () => {
  it("keeps every repeated name and joins the orders into one parameter", () => {
    expect(
      postgrestQueryParams([
        ["likes", "gte.3"],
        ["likes", "lt.8"],
        ["order", "team_id.asc"],
        ["order", "likes.desc.nullslast"],
        ["limit", "10"],
      ]),
    ).toBe(`?likes=gte.3&likes=lt.8&limit=10&order=${encodeURIComponent("team_id.asc,likes.desc.nullslast")}`);
  });

  it("encodes names and values", () => {
    expect(postgrestQueryParams([["title", 'in.("a&b","c d")']])).toBe(
      `?title=${encodeURIComponent('in.("a&b","c d")')}`,
    );
  });

  it("writes nothing for no params", () => {
    expect(postgrestQueryParams([])).toBe("");
    expect(postgrestQueryParams(null)).toBe("");
  });

  it("writes any other value as the fetch adapter does", () => {
    expect(postgrestQueryParams({ select: "*", limit: 5 })).toBe(stringifyQueryParams({ select: "*", limit: 5 }));
    expect(postgrestQueryParams("select=id")).toBe("?select=id");
  });
});

describe("PostgrestAdapter", () => {
  beforeAll(() => startBackend());
  beforeEach(() => resetBackend());
  afterAll(() => stopBackend());

  it("sends PostgREST pairs and plain query params", async () => {
    const client = new Client({ url: POSTGREST_URL }).setAdapter(PostgrestAdapter());
    const getPosts = client.createRequest<{ response: { id: number }[]; queryParams: PostgrestQueryParams }>()({
      endpoint: "/posts",
    });
    const getPostsByObject = client.createRequest<{
      response: { id: number }[];
      queryParams: { select: string; team_id: string };
    }>()({ endpoint: "/posts" });

    const range = await getPosts.send({
      queryParams: [
        ["select", "id"],
        ["likes", "gte.3"],
        ["likes", "lt.8"],
        ["order", "id.desc"],
      ],
    });
    expect(range.data).toStrictEqual([{ id: 3 }, { id: 2 }, { id: 1 }]);

    const plain = await getPostsByObject.send({ queryParams: { select: "id", team_id: "eq.2" } });
    expect(plain.data).toStrictEqual([{ id: 4 }, { id: 5 }]);
  });

  it("is recognized only when made by PostgrestAdapter", () => {
    expect(isPostgrestAdapter(PostgrestAdapter())).toBe(true);
    expect(isPostgrestAdapter(new Client({ url: POSTGREST_URL }).adapter)).toBe(false);
  });
});
