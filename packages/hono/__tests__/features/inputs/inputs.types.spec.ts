import { createClient, createSdk } from "@hyper-fetch/core";
import type {
  ExtractLocalErrorType,
  ExtractPayloadType,
  ExtractQueryParamsType,
  ExtractResponseType,
} from "@hyper-fetch/core";
import type { MiddlewareHandler, TypedResponse } from "hono";
import { Hono } from "hono";
import { expectTypeOf } from "vitest";

import type { HonoSchema } from "../../../src";
import type { inputsApp } from "../../utils/inputs.app";

type Schema = HonoSchema<typeof inputsApp>;

describe("HonoSchema [ Validator inputs ]", () => {
  it("should take the payload from the json validator, optional fields included", () => {
    expectTypeOf<ExtractPayloadType<Schema["posts"]["$post"]>>().toEqualTypeOf<{ title: string; draft?: boolean }>();
    expect(true).toBe(true);
  });

  it("should take the query params from an untyped query validator", () => {
    expectTypeOf<ExtractQueryParamsType<Schema["search"]["$get"]>>().toEqualTypeOf<{
      [key: string]: string | string[];
    }>();
    expect(true).toBe(true);
  });

  it("should leave the payload undefined for a form validator", () => {
    expectTypeOf<ExtractPayloadType<Schema["upload"]["$post"]>>().toEqualTypeOf<undefined>();
    expect(true).toBe(true);
  });

  it("should leave header and cookie validators out of the request", () => {
    expectTypeOf<ExtractPayloadType<Schema["whoami"]["$get"]>>().toEqualTypeOf<undefined>();
    expectTypeOf<ExtractQueryParamsType<Schema["whoami"]["$get"]>>().toEqualTypeOf<undefined>();
    expect(true).toBe(true);
  });

  it("should combine param, json and query validators on one route", () => {
    type Update = Schema["posts"]["$postId"]["$put"];

    expectTypeOf<ExtractPayloadType<Update>>().toEqualTypeOf<{ title: string; draft?: boolean }>();
    expectTypeOf<ExtractQueryParamsType<Update>>().toEqualTypeOf<{ notify: string | string[] }>();
    expectTypeOf<ExtractResponseType<Update>>().toEqualTypeOf<{
      title: string;
      draft?: boolean;
      postId: number;
      notify: boolean;
    }>();
    expect(true).toBe(true);
  });

  it("should put the 400 body a validator returns in the error, not the response", () => {
    expectTypeOf<ExtractResponseType<Schema["strict"]["$post"]>>().toEqualTypeOf<{ name: string }>();
    expectTypeOf<ExtractLocalErrorType<Schema["strict"]["$post"]>>().toEqualTypeOf<{ error: "Name is required" }>();
    expect(true).toBe(true);
  });

  it("should put the failure body of a zod-validator-like middleware in the error", () => {
    type Row = { id: number };
    type Failure = { success: false; error: { issues: { message: string }[] } };
    // `@hono/zod-validator` types its middleware this way: the failed validation answers with a 400 JSON body
    const zodLikeValidator = (() => {}) as unknown as MiddlewareHandler<
      {},
      "/rows",
      { in: { query: { page?: string } }; out: { query: { page?: number } } },
      Response & TypedResponse<Failure, 400, "json">
    >;
    const app = new Hono().get("/rows", zodLikeValidator, (c) => c.json<Row[]>([]));
    type Rows = HonoSchema<typeof app>["rows"]["$get"];

    expectTypeOf<ExtractResponseType<Rows>>().toEqualTypeOf<Row[]>();
    expectTypeOf<ExtractLocalErrorType<Rows>>().toEqualTypeOf<Failure>();
    expectTypeOf<ExtractQueryParamsType<Rows>>().toEqualTypeOf<{ page?: string }>();
    expect(true).toBe(true);
  });
});

describe("HonoSchema [ Validator inputs on createSdk ]", () => {
  const client = createClient({ url: "http://localhost" });
  const sdk = createSdk<typeof client, Schema>(client);

  it("should accept a payload without its optional fields", () => {
    sdk.posts.$post.setPayload({ title: "Hello" });
    sdk.posts.$post.setPayload({ title: "Hello", draft: true });
    // @ts-expect-error - draft is a boolean
    sdk.posts.$post.setPayload({ title: "Hello", draft: "yes" });
    expect(true).toBe(true);
  });

  it("should accept arrays in the query params", () => {
    sdk.search.$get.setQueryParams({ q: "hono", tags: ["a", "b"] });
    // @ts-expect-error - query values are strings or string arrays
    sdk.search.$get.setQueryParams({ page: 1 });
    expect(true).toBe(true);
  });

  it("should take the params of a param validator from the Hono path", () => {
    sdk.posts.$postId.$put.setParams({ postId: "1" });
    // @ts-expect-error - the Hono path names the param postId
    sdk.posts.$postId.$put.setParams({ id: "1" });
    expect(true).toBe(true);
  });

  it("should split the response of send() into data and error by status", () => {
    const check = async () => {
      const { data, error } = await sdk.strict.$post.send({ payload: { name: "John" } });

      expectTypeOf(data).toEqualTypeOf<{ name: string } | null>();
      expectTypeOf(error).toEqualTypeOf<Error | { error: "Name is required" } | null>();
    };

    expectTypeOf(check).toBeFunction();
    expect(true).toBe(true);
  });

  it("should reject a payload on a form route", () => {
    // @ts-expect-error - the payload of a form route is undefined
    sdk.upload.$post.setPayload(new FormData());
    expect(true).toBe(true);
  });
});
