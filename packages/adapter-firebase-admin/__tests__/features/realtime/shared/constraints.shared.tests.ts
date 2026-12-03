import { Client } from "@hyper-fetch/core";

import type { FirebaseAdminAdapter, RealtimeDBQueryParams } from "../../../../src";
import { $endAt, $limitToFirst, $orderByChild, $orderByKey, $startAfter, $startAt } from "../../../../src";
import type { Tea } from "../../../utils";

export const constraintsSharedTestCases = (adapterFunction: () => ReturnType<typeof FirebaseAdminAdapter>) => {
  describe("Ordering", () => {
    it("Should allow ordering by child", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[] }>()({
        endpoint: "",
        method: "get",
      });
      const { data } = await req.send({
        queryParams: [$orderByChild("origin")],
      });
      expect(data?.map((el) => el.origin)).toStrictEqual([
        "China",
        "China",
        "China",
        "China",
        "China",
        "China",
        "China",
        "Japan",
        "Taiwan",
        "Taiwan",
      ]);
    });
  });
  describe("Filtering and ordering", () => {
    it("Should allow to limit the result and order it", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[] }>()({
        endpoint: "",
        method: "get",
      });
      const { data } = await req.send({
        queryParams: [$orderByChild("origin"), $limitToFirst(5)],
      });
      expect(data?.map((tea) => tea.origin)).toStrictEqual(["China", "China", "China", "China", "China"]);
    });
    it("Should allow to combine multiple filters", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[] }>()({
        endpoint: "",
        method: "get",
      });
      const { data } = await req.send({
        queryParams: [$orderByChild("year"), $startAt(2021), $endAt(2022)],
      });
      expect(data).toHaveLength(5);
      expect(data?.map((tea) => tea.year)).toStrictEqual([2021, 2021, 2021, 2022, 2022]);
    });
    it("Should pass the key to cursors as the tie-breaker", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[] }>()({
        endpoint: "",
        method: "get",
      });
      const { data } = await req.send({
        queryParams: [$orderByChild("year"), $startAfter(2022, "0")],
      });
      expect(data?.map((tea) => tea.name)).toStrictEqual(["Yunnan Golden Silk", "Taiping Hou Kui", "Hong Yu"]);
    });
  });
  describe("constraints callback", () => {
    it("should order, filter and page with a callback", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[]; queryParams?: RealtimeDBQueryParams<Tea> }>()({
        endpoint: "",
        method: "get",
      });

      const { data: page } = await req.send({ queryParams: (c) => c.orderByChild("year").startAfter(2022, "0") });
      const { data: green } = await req.send({ queryParams: (c) => c.orderByChild("year").equalTo(2023) });
      const { data: last } = await req.send({ queryParams: (c) => c.orderByChild("year").limitToLast(1) });

      expect(page?.map((tea) => tea.name)).toStrictEqual(["Yunnan Golden Silk", "Taiping Hou Kui", "Hong Yu"]);
      expect(green?.map((tea) => tea.name)).toStrictEqual(["Taiping Hou Kui", "Hong Yu"]);
      expect(last?.map((tea) => tea.year)).toStrictEqual([2023]);
    });
    it("should break equalTo ties with the key", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[]; queryParams?: RealtimeDBQueryParams<Tea> }>()({
        endpoint: "",
        method: "get",
      });

      const { data } = await req.send({ queryParams: (c) => c.orderByChild("year").equalTo(2023, "4") });

      expect(data?.map((tea) => tea.name)).toStrictEqual(["Hong Yu"]);
    });
    it("should keep the deprecated constraints object working", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[]; queryParams?: RealtimeDBQueryParams<Tea> }>()({
        endpoint: "",
        method: "get",
      });

      const { data } = await req.send({ queryParams: { constraints: [$orderByChild("year"), $limitToFirst(2)] } });

      expect(data?.map((tea) => tea.year)).toStrictEqual([1980, 2011]);
    });
  });
  describe("key and value ordering", () => {
    it("should page by key with every cursor", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[]; queryParams?: RealtimeDBQueryParams<Tea> }>()({
        endpoint: "",
        method: "get",
      });

      const { data: middle } = await req.send({ queryParams: (c) => c.orderByKey().startAt("3").endBefore("6") });
      const { data: last } = await req.send({ queryParams: [$orderByKey(), $startAfter("7"), $endAt("9")] });

      expect(middle?.map((tea) => tea.__key)).toStrictEqual(["3", "4", "5"]);
      expect(last?.map((tea) => tea.__key)).toStrictEqual(["8", "9"]);
    });

    it("should break ties of the start and end cursors with the key", async () => {
      const client = new Client({ url: "teas/" }).setAdapter(adapterFunction());
      const req = client.createRequest<{ response: Tea[]; queryParams?: RealtimeDBQueryParams<Tea> }>()({
        endpoint: "",
        method: "get",
      });

      const { data: between } = await req.send({
        queryParams: (c) => c.orderByChild("year").startAt(2021, "5").endAt(2022, "0"),
      });
      const { data: before } = await req.send({
        queryParams: (c) => c.orderByChild("year").startAt(2021).endBefore(2021, "6"),
      });

      expect(between?.map((tea) => tea.name)).toStrictEqual(["Ming Jian GABA Oolong", "Da hong pao", "Bi Luo Chun"]);
      expect(before?.map((tea) => tea.name)).toStrictEqual(["Hon.yama Sencha", "Ming Jian GABA Oolong"]);
    });

    it("should order primitive children by their value", async () => {
      const client = new Client({ url: "scores/" }).setAdapter(adapterFunction());
      const setReq = client.createRequest<{ response: Record<string, number>; payload: Record<string, number> }>()({
        endpoint: "",
        method: "set",
      });
      const getReq = client.createRequest<{
        response: { __key: string }[];
        queryParams?: RealtimeDBQueryParams<number>;
      }>()({
        endpoint: "",
        method: "get",
      });

      await setReq.send({ payload: { a: 3, b: 1, c: 2, d: 5 } });
      const { data } = await getReq.send({ queryParams: (c) => c.orderByValue().startAt(2) });

      expect(data?.map(({ __key }) => __key)).toStrictEqual(["c", "a", "d"]);
    });
  });
};
