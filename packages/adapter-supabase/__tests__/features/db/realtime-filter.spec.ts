import type { ComparisonNode } from "@hyper-fetch/db";

import { getRealtimeFilter, maxInValues } from "../../../src/db/realtime-filter";

const stable = new Set(["team_id", "slug"]);
const node = (field: string, op: ComparisonNode["op"], value: unknown) => ({ field, op, value }) as ComparisonNode;

describe("getRealtimeFilter", () => {
  it("filters on the first eq of a stable field, before any inArray", () => {
    const conditions = [node("likes", "eq", 5), node("slug", "inArray", ["a", "b"]), node("team_id", "eq", 2)];
    expect(getRealtimeFilter(conditions, stable)).toBe("team_id=eq.2");
  });

  it("filters on an inArray of a stable field", () => {
    expect(getRealtimeFilter([node("slug", "inArray", ["a", "b", true, 3n])], stable)).toBe("slug=in.(a,b,true,3)");
  });

  it("sends nothing for conditions only the client matches the same way", () => {
    const cases = [
      [node("likes", "eq", 5)],
      [node("team_id", "gt", 1)],
      [node("team_id", "eq", null)],
      [node("team_id", "eq", Number.NaN)],
      [node("slug", "eq", "with,comma")],
      [node("slug", "eq", "with space")],
      [node("slug", "eq", 'with "quote"')],
      [node("slug", "eq", "(parenthesis)")],
      [node("slug", "eq", new Date(0))],
      [node("slug", "inArray", [])],
      [node("slug", "inArray", ["a", null])],
      [
        node(
          "team_id",
          "inArray",
          Array.from({ length: maxInValues + 1 }, (_, index) => index),
        ),
      ],
    ];
    cases.forEach((conditions) => expect(getRealtimeFilter(conditions, stable)).toBeUndefined());
  });

  it("filters on a list of the most values Realtime accepts", () => {
    const values = Array.from({ length: maxInValues }, (_, index) => index);
    expect(getRealtimeFilter([node("team_id", "inArray", values)], stable)).toBe(`team_id=in.(${values.join(",")})`);
  });
});
