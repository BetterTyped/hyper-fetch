/* oxlint-disable max-lines -- a generated fixture of 20 collections */
/* A db of 20 Convex query collections with writes, typed from an api shaped like Convex's generated one.
 * `scripts/type-budget.mjs` type-checks it and fails when the instantiations grow past the budget, so a type change
 * that slows `tsc` for apps with many collections is caught in CI. */
import { createClient } from "@hyper-fetch/core";
import { and, createDb, eq, gt, rowType } from "@hyper-fetch/db";
import { Socket } from "@hyper-fetch/sockets";
import type { ConvexClient } from "convex/browser";
import type { FunctionReference } from "convex/server";
import type { GenericId } from "convex/values";

import { ConvexAdapter, ConvexSocketAdapter, createConvexSdk } from "../../src";
import { convexQueryCollection } from "../../src/db";

declare const convex: ConvexClient;
declare const channel: GenericId<"channels">;

type Row0 = {
  _id: GenericId<"t0">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f0: boolean;
};
type Module0 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row0[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row0
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t0">; body?: string; likes?: number }, Row0>;
};

type Row1 = {
  _id: GenericId<"t1">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f1: boolean;
};
type Module1 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row1[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row1
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t1">; body?: string; likes?: number }, Row1>;
};

type Row2 = {
  _id: GenericId<"t2">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f2: boolean;
};
type Module2 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row2[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row2
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t2">; body?: string; likes?: number }, Row2>;
};

type Row3 = {
  _id: GenericId<"t3">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f3: boolean;
};
type Module3 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row3[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row3
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t3">; body?: string; likes?: number }, Row3>;
};

type Row4 = {
  _id: GenericId<"t4">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f4: boolean;
};
type Module4 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row4[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row4
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t4">; body?: string; likes?: number }, Row4>;
};

type Row5 = {
  _id: GenericId<"t5">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f5: boolean;
};
type Module5 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row5[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row5
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t5">; body?: string; likes?: number }, Row5>;
};

type Row6 = {
  _id: GenericId<"t6">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f6: boolean;
};
type Module6 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row6[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row6
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t6">; body?: string; likes?: number }, Row6>;
};

type Row7 = {
  _id: GenericId<"t7">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f7: boolean;
};
type Module7 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row7[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row7
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t7">; body?: string; likes?: number }, Row7>;
};

type Row8 = {
  _id: GenericId<"t8">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f8: boolean;
};
type Module8 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row8[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row8
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t8">; body?: string; likes?: number }, Row8>;
};

type Row9 = {
  _id: GenericId<"t9">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f9: boolean;
};
type Module9 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row9[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row9
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t9">; body?: string; likes?: number }, Row9>;
};

type Row10 = {
  _id: GenericId<"t10">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f10: boolean;
};
type Module10 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row10[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row10
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t10">; body?: string; likes?: number }, Row10>;
};

type Row11 = {
  _id: GenericId<"t11">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f11: boolean;
};
type Module11 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row11[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row11
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t11">; body?: string; likes?: number }, Row11>;
};

type Row12 = {
  _id: GenericId<"t12">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f12: boolean;
};
type Module12 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row12[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row12
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t12">; body?: string; likes?: number }, Row12>;
};

type Row13 = {
  _id: GenericId<"t13">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f13: boolean;
};
type Module13 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row13[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row13
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t13">; body?: string; likes?: number }, Row13>;
};

type Row14 = {
  _id: GenericId<"t14">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f14: boolean;
};
type Module14 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row14[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row14
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t14">; body?: string; likes?: number }, Row14>;
};

type Row15 = {
  _id: GenericId<"t15">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f15: boolean;
};
type Module15 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row15[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row15
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t15">; body?: string; likes?: number }, Row15>;
};

type Row16 = {
  _id: GenericId<"t16">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f16: boolean;
};
type Module16 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row16[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row16
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t16">; body?: string; likes?: number }, Row16>;
};

type Row17 = {
  _id: GenericId<"t17">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f17: boolean;
};
type Module17 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row17[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row17
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t17">; body?: string; likes?: number }, Row17>;
};

type Row18 = {
  _id: GenericId<"t18">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f18: boolean;
};
type Module18 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row18[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row18
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t18">; body?: string; likes?: number }, Row18>;
};

type Row19 = {
  _id: GenericId<"t19">;
  _creationTime: number;
  channelId: GenericId<"channels">;
  body: string;
  likes: number;
  f19: boolean;
};
type Module19 = {
  list: FunctionReference<"query", "public", { channelId: GenericId<"channels">; limit?: number }, Row19[]>;
  send: FunctionReference<
    "mutation",
    "public",
    { channelId: GenericId<"channels">; body: string; likes: number },
    Row19
  >;
  edit: FunctionReference<"mutation", "public", { id: GenericId<"t19">; body?: string; likes?: number }, Row19>;
};

type Api = {
  m0: Module0;
  m1: Module1;
  m2: Module2;
  m3: Module3;
  m4: Module4;
  m5: Module5;
  m6: Module6;
  m7: Module7;
  m8: Module8;
  m9: Module9;
  m10: Module10;
  m11: Module11;
  m12: Module12;
  m13: Module13;
  m14: Module14;
  m15: Module15;
  m16: Module16;
  m17: Module17;
  m18: Module18;
  m19: Module19;
};
declare const api: Api;

const client = createClient({ url: "https://happy-otter-123.convex.cloud" }).setAdapter(ConvexAdapter(convex));
const socket = new Socket({ url: "https://happy-otter-123.convex.cloud", adapter: ConvexSocketAdapter(convex) });
const sdk = createConvexSdk(api, { client, socket });

const C0 = convexQueryCollection(rowType<Row0>(), {
  query: sdk.m0.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m0.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m0.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C1 = convexQueryCollection(rowType<Row1>(), {
  query: sdk.m1.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m1.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m1.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C2 = convexQueryCollection(rowType<Row2>(), {
  query: sdk.m2.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m2.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m2.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C3 = convexQueryCollection(rowType<Row3>(), {
  query: sdk.m3.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m3.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m3.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C4 = convexQueryCollection(rowType<Row4>(), {
  query: sdk.m4.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m4.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m4.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C5 = convexQueryCollection(rowType<Row5>(), {
  query: sdk.m5.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m5.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m5.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C6 = convexQueryCollection(rowType<Row6>(), {
  query: sdk.m6.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m6.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m6.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C7 = convexQueryCollection(rowType<Row7>(), {
  query: sdk.m7.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m7.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m7.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C8 = convexQueryCollection(rowType<Row8>(), {
  query: sdk.m8.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m8.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m8.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C9 = convexQueryCollection(rowType<Row9>(), {
  query: sdk.m9.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m9.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m9.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C10 = convexQueryCollection(rowType<Row10>(), {
  query: sdk.m10.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m10.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m10.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C11 = convexQueryCollection(rowType<Row11>(), {
  query: sdk.m11.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m11.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m11.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C12 = convexQueryCollection(rowType<Row12>(), {
  query: sdk.m12.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m12.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m12.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C13 = convexQueryCollection(rowType<Row13>(), {
  query: sdk.m13.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m13.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m13.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C14 = convexQueryCollection(rowType<Row14>(), {
  query: sdk.m14.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m14.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m14.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C15 = convexQueryCollection(rowType<Row15>(), {
  query: sdk.m15.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m15.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m15.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C16 = convexQueryCollection(rowType<Row16>(), {
  query: sdk.m16.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m16.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m16.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C17 = convexQueryCollection(rowType<Row17>(), {
  query: sdk.m17.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m17.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m17.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C18 = convexQueryCollection(rowType<Row18>(), {
  query: sdk.m18.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m18.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m18.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

const C19 = convexQueryCollection(rowType<Row19>(), {
  query: sdk.m19.list.$listener,
  where: { channelId: "channelId" },
  key: "_id",
}).mutate({
  insert: {
    request: sdk.m19.send.$mutation,
    map: ({ channelId, body, likes }) => ({ payload: { channelId, body, likes } }),
  },
  update: {
    request: sdk.m19.edit.$mutation,
    map: (id, { body, likes }) => ({ payload: { id, body, likes } }),
  },
});

export const db = createDb({
  c0: C0,
  c1: C1,
  c2: C2,
  c3: C3,
  c4: C4,
  c5: C5,
  c6: C6,
  c7: C7,
  c8: C8,
  c9: C9,
  c10: C10,
  c11: C11,
  c12: C12,
  c13: C13,
  c14: C14,
  c15: C15,
  c16: C16,
  c17: C17,
  c18: C18,
  c19: C19,
});

export const q0 = db.c0
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write0 = (id: GenericId<"t0">) => db.c0.update(id, { body: "b" });
export const add0 = () =>
  db.c0.insert({ _id: "x" as GenericId<"t0">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f0: true });

export const q1 = db.c1
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write1 = (id: GenericId<"t1">) => db.c1.update(id, { body: "b" });
export const add1 = () =>
  db.c1.insert({ _id: "x" as GenericId<"t1">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f1: true });

export const q2 = db.c2
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write2 = (id: GenericId<"t2">) => db.c2.update(id, { body: "b" });
export const add2 = () =>
  db.c2.insert({ _id: "x" as GenericId<"t2">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f2: true });

export const q3 = db.c3
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write3 = (id: GenericId<"t3">) => db.c3.update(id, { body: "b" });
export const add3 = () =>
  db.c3.insert({ _id: "x" as GenericId<"t3">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f3: true });

export const q4 = db.c4
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write4 = (id: GenericId<"t4">) => db.c4.update(id, { body: "b" });
export const add4 = () =>
  db.c4.insert({ _id: "x" as GenericId<"t4">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f4: true });

export const q5 = db.c5
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write5 = (id: GenericId<"t5">) => db.c5.update(id, { body: "b" });
export const add5 = () =>
  db.c5.insert({ _id: "x" as GenericId<"t5">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f5: true });

export const q6 = db.c6
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write6 = (id: GenericId<"t6">) => db.c6.update(id, { body: "b" });
export const add6 = () =>
  db.c6.insert({ _id: "x" as GenericId<"t6">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f6: true });

export const q7 = db.c7
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write7 = (id: GenericId<"t7">) => db.c7.update(id, { body: "b" });
export const add7 = () =>
  db.c7.insert({ _id: "x" as GenericId<"t7">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f7: true });

export const q8 = db.c8
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write8 = (id: GenericId<"t8">) => db.c8.update(id, { body: "b" });
export const add8 = () =>
  db.c8.insert({ _id: "x" as GenericId<"t8">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f8: true });

export const q9 = db.c9
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write9 = (id: GenericId<"t9">) => db.c9.update(id, { body: "b" });
export const add9 = () =>
  db.c9.insert({ _id: "x" as GenericId<"t9">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f9: true });

export const q10 = db.c10
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write10 = (id: GenericId<"t10">) => db.c10.update(id, { body: "b" });
export const add10 = () =>
  db.c10.insert({ _id: "x" as GenericId<"t10">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f10: true });

export const q11 = db.c11
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write11 = (id: GenericId<"t11">) => db.c11.update(id, { body: "b" });
export const add11 = () =>
  db.c11.insert({ _id: "x" as GenericId<"t11">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f11: true });

export const q12 = db.c12
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write12 = (id: GenericId<"t12">) => db.c12.update(id, { body: "b" });
export const add12 = () =>
  db.c12.insert({ _id: "x" as GenericId<"t12">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f12: true });

export const q13 = db.c13
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write13 = (id: GenericId<"t13">) => db.c13.update(id, { body: "b" });
export const add13 = () =>
  db.c13.insert({ _id: "x" as GenericId<"t13">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f13: true });

export const q14 = db.c14
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write14 = (id: GenericId<"t14">) => db.c14.update(id, { body: "b" });
export const add14 = () =>
  db.c14.insert({ _id: "x" as GenericId<"t14">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f14: true });

export const q15 = db.c15
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write15 = (id: GenericId<"t15">) => db.c15.update(id, { body: "b" });
export const add15 = () =>
  db.c15.insert({ _id: "x" as GenericId<"t15">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f15: true });

export const q16 = db.c16
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write16 = (id: GenericId<"t16">) => db.c16.update(id, { body: "b" });
export const add16 = () =>
  db.c16.insert({ _id: "x" as GenericId<"t16">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f16: true });

export const q17 = db.c17
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write17 = (id: GenericId<"t17">) => db.c17.update(id, { body: "b" });
export const add17 = () =>
  db.c17.insert({ _id: "x" as GenericId<"t17">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f17: true });

export const q18 = db.c18
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write18 = (id: GenericId<"t18">) => db.c18.update(id, { body: "b" });
export const add18 = () =>
  db.c18.insert({ _id: "x" as GenericId<"t18">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f18: true });

export const q19 = db.c19
  .where((row) => and(eq(row.channelId, channel), gt(row.likes, 2)))
  .orderBy((row) => row.likes, "desc")
  .select((row) => ({ id: row._id, body: row.body }));
export const write19 = (id: GenericId<"t19">) => db.c19.update(id, { body: "b" });
export const add19 = () =>
  db.c19.insert({ _id: "x" as GenericId<"t19">, _creationTime: 0, channelId: channel, body: "b", likes: 0, f19: true });
