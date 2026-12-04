/* eslint-disable max-params */
import { Client } from "@hyper-fetch/core";
import { Socket } from "@hyper-fetch/sockets";
import type {
  FirebaseAdminAdapterTypes,
  FirebaseAdminSocketAdapterTypes,
  RealtimeAdminSocketAdapterType,
} from "adapter";
import { $orderByValue } from "constraints";
import waitForExpect from "wait-for-expect";

type Primitive = string | number | boolean;
type PrimitiveItem<Value extends Primitive = Primitive> = { __key: string; __value: Value };

const scores = { ann: 30, bob: 10, cid: 20 };
const mixed = { a: "chai", b: false, c: 0, d: "", e: true };

/**
 * Lists of primitive children, such as `scores/{name}: number`. Every test writes to its own path under `scores`,
 * indexed by value in `database.rules.json`, so listeners and requests never see each other's data.
 */
export const primitivesTestSuite = (
  db: Promise<any>,
  socketsAdapter: (database: any) => FirebaseAdminSocketAdapterTypes<any>,
  coreAdapter: (database: any) => FirebaseAdminAdapterTypes<any>,
) => {
  describe("when the children are primitives", () => {
    let initializedDb: any;
    const createClient = () => new Client({ url: "" }).setAdapter(coreAdapter(initializedDb));
    let client: ReturnType<typeof createClient>;
    let path = "";
    let pathIndex = 0;

    const seed = async (data: Record<string, Primitive>) => {
      await client
        .createRequest<{ response: null; payload: Record<string, Primitive> }>()({ endpoint: path, method: "set" })
        .send({ payload: data });
    };

    beforeAll(async () => {
      initializedDb = await db;
    });

    beforeEach(() => {
      pathIndex += 1;
      path = `scores/admin/${pathIndex}`;
      client = createClient();
    });

    afterEach(async () => {
      await client
        .createRequest<{ response: null; payload: null }>()({ endpoint: path, method: "set" })
        .send({ payload: null });
    });

    it("should return each value with its key when ordered by value", async () => {
      await seed(scores);
      const getScores = client.createRequest<{ response: PrimitiveItem<number>[] }>()({
        endpoint: path,
        method: "get",
      });

      const { data, status } = await getScores.send({ queryParams: [$orderByValue()] });

      expect(status).toBe("success");
      expect(data).toStrictEqual([
        { __key: "bob", __value: 10 },
        { __key: "cid", __value: 20 },
        { __key: "ann", __value: 30 },
      ]);
    });

    it("should keep strings, booleans and falsy values whole", async () => {
      await seed(mixed);
      const getMixed = client.createRequest<{ response: PrimitiveItem[] }>()({ endpoint: path, method: "get" });

      const { data } = await getMixed.send();

      expect(data).toStrictEqual([
        { __key: "a", __value: "chai" },
        { __key: "b", __value: false },
        { __key: "c", __value: 0 },
        { __key: "d", __value: "" },
        { __key: "e", __value: true },
      ]);
    });

    it("should deliver each value with its key to a listener ordered by value", async () => {
      await seed(scores);
      const socket = new Socket({ url: "", adapter: socketsAdapter(initializedDb) as RealtimeAdminSocketAdapterType });
      const onScores = socket
        .createListener<PrimitiveItem<number>[]>()({ topic: path })
        .setQueryParams((c) => c.orderByValue());

      const received: (PrimitiveItem<number>[] | null)[] = [];
      const unmount = onScores.listen(({ data }) => {
        received.push(data);
      });

      await waitForExpect(async () => {
        expect(received).toHaveLength(1);
      });
      expect(received[0]).toStrictEqual([
        { __key: "bob", __value: 10 },
        { __key: "cid", __value: 20 },
        { __key: "ann", __value: 30 },
      ]);

      unmount();
    });

    it("should deliver a primitive document with its key to a document listener", async () => {
      await seed(scores);
      const socket = new Socket({ url: "", adapter: socketsAdapter(initializedDb) });
      const onScore = socket.createListener<PrimitiveItem<number>>()({ topic: `${path}/bob` });

      const received: { data: PrimitiveItem<number> | null; status: string }[] = [];
      const unmount = onScore.listen(({ data, extra }) => {
        received.push({ data, status: extra.status });
      });

      await waitForExpect(async () => {
        expect(received).toHaveLength(1);
      });
      expect(received[0]).toStrictEqual({ data: { __key: "bob", __value: 10 }, status: "success" });

      unmount();
    });

    it("should deliver a falsy primitive document instead of an empty resource", async () => {
      await seed(mixed);
      const socket = new Socket({ url: "", adapter: socketsAdapter(initializedDb) });
      const onZero = socket.createListener<PrimitiveItem<number>>()({ topic: `${path}/c` });

      const received: { data: PrimitiveItem<number> | null; status: string }[] = [];
      const unmount = onZero.listen(({ data, extra }) => {
        received.push({ data, status: extra.status });
      });

      await waitForExpect(async () => {
        expect(received).toHaveLength(1);
      });
      expect(received[0]).toStrictEqual({ data: { __key: "c", __value: 0 }, status: "success" });

      unmount();
    });
  });
};
