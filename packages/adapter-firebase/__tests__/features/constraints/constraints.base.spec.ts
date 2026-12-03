import {
  $endAt,
  $endBefore,
  $equalTo,
  $limit,
  $limitToFirst,
  $limitToLast,
  $orderBy,
  $orderByChild,
  $orderByKey,
  $orderByValue,
  $startAfter,
  $startAt,
  $where,
  createFirestoreConstraints,
  createRealtimeConstraints,
} from "constraints";

const shape = (constraints: { type: string; values: unknown[] }[]) =>
  constraints.map(({ type, values }) => ({ type, values }));

describe("Constraints [ Base ]", () => {
  it("should prefix every constraint description with its own type", () => {
    const constraints = [
      $where("year", "==", 2023),
      $orderBy("year", "desc"),
      $limit(2),
      $startAt(2),
      $startAfter(2),
      $endAt(2),
      $endBefore(2),
      $orderByChild("year"),
      $orderByKey(),
      $orderByValue(),
      $limitToFirst(2),
      $limitToLast(2),
      $equalTo(2),
    ];

    constraints.forEach((constraint) => {
      expect(String(constraint).split("_")[0]).toBe(constraint.type);
    });
  });

  it("should describe equalTo and limitToLast with the same value differently", () => {
    expect(String($equalTo(2))).toBe("equalTo_2");
    expect(String($equalTo(2))).not.toBe(String($limitToLast(2)));
  });

  it("should not print a missing orderBy direction", () => {
    expect(String($orderBy("year"))).not.toContain("undefined");
    expect(String($orderBy("year"))).not.toBe(String($orderBy("year", "desc")));
  });

  it("should describe equalTo with a key differently than without it", () => {
    expect(String($equalTo(2023, "4"))).not.toBe(String($equalTo(2023)));
    expect($equalTo(2023, "4").values).toStrictEqual([2023, "4"]);
  });

  it("should accept a null cursor value", () => {
    [$startAt, $startAfter, $endAt, $endBefore].forEach((cursor) => {
      expect(cursor(null).values).toStrictEqual([[null]]);
      expect(String(cursor(null)).split("_")[0]).toBe(cursor(null).type);
    });
  });

  it("should collect the same Firestore constraints from the chain as from the helpers", () => {
    const chain = createFirestoreConstraints()
      .where("type", "==", "Green")
      .orderBy("year", "desc")
      .orderBy("name")
      .limit(2)
      .startAt(2023, "a")
      .startAfter(2023, "b")
      .endAt(2021, "c")
      .endBefore(2021, "d");

    expect(shape(chain.toJSON())).toStrictEqual(
      shape([
        $where("type", "==", "Green"),
        $orderBy("year", "desc"),
        $orderBy("name"),
        $limit(2),
        $startAt(2023, "a"),
        $startAfter(2023, "b"),
        $endAt(2021, "c"),
        $endBefore(2021, "d"),
      ]),
    );
  });

  it("should collect the same Realtime Database constraints from the chain as from the helpers", () => {
    const withoutKeys = createRealtimeConstraints().orderByValue().startAt(1).startAfter(2).endAt(3).endBefore(4);
    const withKeys = createRealtimeConstraints()
      .orderByKey()
      .limitToFirst(5)
      .limitToLast(4)
      .equalTo("a", "a")
      .startAt("b", "b")
      .startAfter("c", "c")
      .endAt("d", "d")
      .endBefore("e", "e");
    const byChild = createRealtimeConstraints().orderByChild("year").equalTo(2023);

    expect(shape(withoutKeys.toJSON())).toStrictEqual(
      shape([$orderByValue(), $startAt(1), $startAfter(2), $endAt(3), $endBefore(4)]),
    );
    expect(shape(withKeys.toJSON())).toStrictEqual(
      shape([
        $orderByKey(),
        $limitToFirst(5),
        $limitToLast(4),
        $equalTo("a", "a"),
        $startAt("b", "b"),
        $startAfter("c", "c"),
        $endAt("d", "d"),
        $endBefore("e", "e"),
      ]),
    );
    expect(shape(byChild.toJSON())).toStrictEqual(shape([$orderByChild("year"), $equalTo(2023)]));
  });
});
