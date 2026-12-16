import { toTrailBaseQuery } from "../../../src/db/trailbase-query";

/** The query string as TrailBase reads it, one param per entry, without the page size every query sends */
const read = (parts: Parameters<typeof toTrailBaseQuery>[0]) => {
  return [...new URLSearchParams(toTrailBaseQuery(parts, { key: "id", pageSize: 50 })).entries()]
    .map(([name, value]) => `${name}=${value}`)
    .filter((param) => param !== "limit=50");
};

describe("toTrailBaseQuery", () => {
  it("should order by the key when nothing else is asked", () => {
    expect(read([])).toStrictEqual(["order=id"]);
  });

  it("should send every condition in one $and group", () => {
    expect(
      read(
        [
          { where: { field: "team", op: "eq", value: "a" } },
          { where: { field: "priority", op: "gt", value: 1 } },
          { where: { field: "priority", op: "gte", value: 2 } },
          { where: { field: "priority", op: "lt", value: 9 } },
          { where: { field: "priority", op: "lte", value: 8 } },
        ],
      ),
    ).toStrictEqual([
      "filter[$and][0][team][$eq]=a",
      "filter[$and][1][priority][$gt]=1",
      "filter[$and][2][priority][$gte]=2",
      "filter[$and][3][priority][$lt]=9",
      "filter[$and][4][priority][$lte]=8",
      "order=id",
    ]);
  });

  it("should percent-encode the brackets, as a form would", () => {
    expect(toTrailBaseQuery([{ where: { field: "team", op: "eq", value: "a b&c" } }], { key: "id", pageSize: 50 })).toBe(
      "filter%5B%24and%5D%5B0%5D%5Bteam%5D%5B%24eq%5D=a+b%26c&order=id&limit=50",
    );
  });

  it("should send a missing value as IS NULL, booleans as 1 and 0, and dates as ISO text", () => {
    expect(
      read(
        [
          { where: { field: "priority", op: "eq", value: null } },
          { where: { field: "note", op: "eq", value: undefined } },
          { where: { field: "done", op: "eq", value: true } },
          { where: { field: "archived", op: "eq", value: false } },
          { where: { field: "due", op: "lt", value: new Date("2026-01-02T03:04:05.000Z") } },
        ],
      ),
    ).toStrictEqual([
      "filter[$and][0][priority][$is]=NULL",
      "filter[$and][1][note][$is]=NULL",
      "filter[$and][2][done][$eq]=1",
      "filter[$and][3][archived][$eq]=0",
      "filter[$and][4][due][$lt]=2026-01-02T03:04:05.000Z",
      "order=id",
    ]);
  });

  it("should send inArray as $or of $eq, since TrailBase has no in", () => {
    expect(read([{ where: { field: "priority", op: "inArray", value: [1, null] } }])).toStrictEqual([
      "filter[$and][0][$or][0][priority][$eq]=1",
      "filter[$and][0][$or][1][priority][$is]=NULL",
      "order=id",
    ]);
  });

  it("should match nothing for an empty inArray, since no record misses its key", () => {
    expect(read([{ where: { field: "priority", op: "inArray", value: [] } }])).toStrictEqual([
      "filter[$and][0][id][$is]=NULL",
      "order=id",
    ]);
  });

  it("should send the orders in turn and end with the key, unless an order has it", () => {
    expect(
      read(
        [
          { order: { field: "priority", direction: "desc" } },
          { order: { field: "title", direction: "asc" } },
        ],
      ),
    ).toStrictEqual(["order=-priority,title,id"]);
    expect(read([{ order: { field: "id", direction: "desc" } }])).toStrictEqual(["order=-id"]);
  });

  it("should load a page of the given size", () => {
    expect(toTrailBaseQuery([], { key: "id", pageSize: 20 })).toBe("order=id&limit=20");
  });

  it("should load a page of the query's limit, the last one it asks for, and count the records from it on", () => {
    expect(toTrailBaseQuery([{ limit: 10 }, { limit: 5 }], { key: "id", pageSize: 20 })).toBe(
      "order=id&limit=5&count=true",
    );
  });

  describe("when loading the page after a record", () => {
    it("should load the records after it in key order", () => {
      expect(read([{ after: { id: 5 } }])).toStrictEqual([
        "filter[$or][0][$and][0][id][$gt]=5",
        "order=id",
      ]);
    });

    it("should come after on the first field, or tie on it and come after on the key", () => {
      expect(
        read(
          [
            { where: { field: "team", op: "eq", value: "a" } },
            { order: { field: "priority", direction: "asc" } },
            { after: { id: 5, priority: 3 } },
          ],
        ),
      ).toStrictEqual([
        "filter[$and][0][team][$eq]=a",
        "filter[$or][0][$and][0][priority][$gt]=3",
        "filter[$or][1][$and][0][priority][$eq]=3",
        "filter[$or][1][$and][1][id][$gt]=5",
        "order=priority,id",
      ]);
    });

    it("should place missing values first in ascending order", () => {
      expect(
        read([{ order: { field: "priority", direction: "asc" } }, { after: { id: 5, priority: null } }]),
      ).toStrictEqual([
        "filter[$or][0][$and][0][priority][$is]=!NULL",
        "filter[$or][1][$and][0][priority][$is]=NULL",
        "filter[$or][1][$and][1][id][$gt]=5",
        "order=priority,id",
      ]);
    });

    it("should place missing values last in descending order", () => {
      expect(
        read([{ order: { field: "priority", direction: "desc" } }, { after: { id: 5, priority: 3 } }]),
      ).toStrictEqual([
        "filter[$or][0][$and][0][priority][$lt]=3",
        "filter[$or][1][$and][0][priority][$is]=NULL",
        "filter[$or][2][$and][0][priority][$eq]=3",
        "filter[$or][2][$and][1][id][$gt]=5",
        "order=-priority,id",
      ]);
      expect(
        read([{ order: { field: "priority", direction: "desc" } }, { after: { id: 5, priority: null } }]),
      ).toStrictEqual([
        "filter[$or][0][$and][0][priority][$is]=NULL",
        "filter[$or][0][$and][1][id][$gt]=5",
        "order=-priority,id",
      ]);
    });

    it("should load the records before it on a descending key", () => {
      expect(read([{ order: { field: "id", direction: "desc" } }, { after: { id: 5 } }])).toStrictEqual([
        "filter[$or][0][$and][0][id][$lt]=5",
        "order=-id",
      ]);
    });
  });
});
