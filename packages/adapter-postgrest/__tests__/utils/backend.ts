import { Client } from "@hyper-fetch/core";
import { z } from "zod";

import { PostgrestAdapter } from "../../src";
import { createFakePostgrest, resetFakePostgrest } from "./fake-postgrest";

/**
 * The PostgREST server the specs talk to: real PostgREST when `pnpm test:backend` sets `POSTGREST_URL`, and the fake
 * in memory otherwise. Both start every test from the rows of `__tests__/backend/seed.sql`.
 */
export const POSTGREST_URL = process.env.POSTGREST_URL ?? "http://postgrest.test";
export const isRealBackend = Boolean(process.env.POSTGREST_URL);

export const PostSchema = z.object({
  id: z.number(),
  team_id: z.number(),
  title: z.string().min(1),
  likes: z.number(),
  author_id: z.number().nullable(),
});

export const UserSchema = z.object({ id: z.number(), name: z.string() });

export const PostWithAuthorSchema = PostSchema.extend({ author: UserSchema.nullable() });

export type Post = z.infer<typeof PostSchema>;

const fake = isRealBackend ? null : createFakePostgrest(POSTGREST_URL);

export const startBackend = () => fake?.listen({ onUnhandledRequest: "error" });
export const stopBackend = () => fake?.close();

/** Puts the seed rows back */
export const resetBackend = async () => {
  if (!fake) {
    const response = await fetch(`${POSTGREST_URL}/rpc/reset`, { method: "POST" });
    if (!response.ok) {
      throw new Error(`Resetting PostgREST failed with ${response.status}: ${await response.text()}`);
    }
    return;
  }
  resetFakePostgrest();
};

/** A write from outside the db, as another client would make it */
export const writeFromOutside = async (method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => {
  const response = await fetch(`${POSTGREST_URL}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`${method} ${path} failed with ${response.status}: ${await response.text()}`);
  }
};

/** Reads rows as the server has them, outside the db */
export const readFromServer = async (path: string): Promise<Record<string, unknown>[]> => {
  const response = await fetch(`${POSTGREST_URL}${path}`);
  return (await response.json()) as Record<string, unknown>[];
};

/** A client on `PostgrestAdapter` that records the URL, method and headers of every request it sends */
export const createPostgrestClient = () => {
  const sent: { method: string; url: string; headers: Record<string, string> }[] = [];
  const client = new Client({ url: POSTGREST_URL }).setAdapter(PostgrestAdapter()).onRequest((request) => {
    const queryParams = request.client.adapter.unstable_queryParamsMapper(request.queryParams);
    sent.push({
      method: String(request.method),
      url: `${request.endpoint}${queryParams}`,
      headers: { ...(request.headers as Record<string, string> | undefined) },
    });
    return request;
  });
  return { client, sent };
};
