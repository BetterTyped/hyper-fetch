import { Client } from "@hyper-fetch/core";
import { PostgrestAdapter } from "@hyper-fetch/postgrest";
import { Socket } from "@hyper-fetch/sockets";
import type { RealtimeChannel, SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "@supabase/supabase-js";
import { z } from "zod";

import {
  createFakePostgrest,
  onFakeWrite,
  resetFakePostgrest,
} from "../../../adapter-postgrest/__tests__/utils/fake-postgrest";
import type { SupabaseRealtimeChannel, SupabaseRealtimeClient } from "../../src";
import { SupabaseSocketAdapter } from "../../src";
import type { FakeRealtime } from "./fake-realtime";
import { createFakeRealtime } from "./fake-realtime";

/**
 * The Supabase project the specs talk to: the local Supabase stack when `pnpm test:backend` sets `SUPABASE_URL`, and
 * fakes of PostgREST and Realtime in memory otherwise. Both start every test from the rows of
 * `supabase/migrations/*_spec_tables.sql`.
 */
export const SUPABASE_URL = process.env.SUPABASE_URL ?? "http://supabase.test";
export const isRealBackend = Boolean(process.env.SUPABASE_URL);
export const REST_URL = `${SUPABASE_URL}/rest/v1`;

/** The anon key of every local Supabase stack, signed with the stack's demo JWT secret */
export const ANON_KEY =
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";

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

/** The spec tables as `supabase gen types` types them: columns with defaults are optional in `Insert` */
export type Database = {
  public: {
    Tables: {
      posts: {
        Row: { id: number; team_id: number; title: string; likes: number; author_id: number | null };
        Insert: { id?: number; team_id: number; title: string; likes?: number; author_id?: number | null };
        Update: { id?: number; team_id?: number; title?: string; likes?: number; author_id?: number | null };
        Relationships: [];
      };
    };
  };
};

/** Waits for Realtime, which takes a few hundred milliseconds to stream a change from the local stack */
export const eventually = (assertion: () => void) =>
  vi.waitFor(assertion, { timeout: isRealBackend ? 10_000 : 1000, interval: 20 });

const fakePostgrest = isRealBackend ? null : createFakePostgrest(REST_URL);
export const fakeRealtime: FakeRealtime | null = isRealBackend ? null : createFakeRealtime();

let supabase: SupabaseClient | undefined;
let stopFakeWrites: (() => void) | undefined;
/** The markers whose insert Realtime has streamed */
const markers = new Set<number>();
let markerChannel: RealtimeChannel | undefined;

export const startBackend = async () => {
  if (fakePostgrest) {
    fakePostgrest.listen({ onUnhandledRequest: "error" });
    stopFakeWrites = onFakeWrite((write) => fakeRealtime!.receive(write));
    return;
  }
  supabase = createClient(SUPABASE_URL, ANON_KEY);
  await new Promise<void>((resolve, reject) => {
    markerChannel = supabase!
      .channel("spec-markers", { config: { postgres_changes_options: { wait: true } } })
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "markers" }, (payload) => {
        markers.add(payload.new.id as number);
      })
      .subscribe((status, error) => {
        if (status === "SUBSCRIBED") {
          resolve();
        } else {
          reject(error ?? new Error(`The marker channel reported ${status}`));
        }
      });
  });
};

export const stopBackend = async () => {
  if (fakePostgrest) {
    stopFakeWrites?.();
    fakePostgrest.close();
    return;
  }
  if (markerChannel) {
    await supabase!.removeChannel(markerChannel);
  }
  await supabase!.removeAllChannels();
  supabase!.realtime.disconnect();
};

/**
 * Puts the seed rows back. On the local stack it then waits until Realtime streamed the reset's marker row, so the
 * changes of the reset never reach the channels of the next test.
 */
export const resetBackend = async () => {
  if (fakePostgrest) {
    resetFakePostgrest();
    return;
  }
  const response = await fetch(`${REST_URL}/rpc/reset`, { method: "POST", headers: { apikey: ANON_KEY } });
  if (!response.ok) {
    throw new Error(`Resetting Supabase failed with ${response.status}: ${await response.text()}`);
  }
  const marker = (await response.json()) as number;
  await eventually(() => expect(markers.has(marker)).toBe(true));
};

/** The client Realtime channels open on: a supabase-js client on the local stack, or the fake */
export const getRealtimeClient = (): SupabaseRealtimeClient => fakeRealtime ?? supabase!;

/** A write from outside the db, as another client would make it */
export const writeFromOutside = async (method: "POST" | "PATCH" | "DELETE", path: string, body?: unknown) => {
  const response = await fetch(`${REST_URL}${path}`, {
    method,
    headers: { apikey: ANON_KEY, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  if (!response.ok) {
    throw new Error(`${method} ${path} failed with ${response.status}: ${await response.text()}`);
  }
};

/** A client on `PostgrestAdapter` for the project's REST API */
export const createRestClient = () =>
  new Client({ url: REST_URL })
    .setAdapter(PostgrestAdapter())
    .onAuth((request) => request.setHeaders({ ...request.headers, apikey: ANON_KEY }));

/** A client that records the Realtime filter of every channel it opens, and the channels themselves */
export const recordChannels = (client: SupabaseRealtimeClient) => {
  const opened: { name: string; filter: Record<string, unknown> }[] = [];
  const removed: string[] = [];
  const inner = new Map<SupabaseRealtimeChannel, { name: string; channel: SupabaseRealtimeChannel }>();
  const recording: SupabaseRealtimeClient = {
    channel: (name, options) => {
      const channel = client.channel(name, options);
      const wrapper: SupabaseRealtimeChannel = {
        on: (type, filter, callback) => {
          opened.push({ name, filter });
          channel.on(type, filter, callback);
          return wrapper;
        },
        subscribe: (callback) => {
          channel.subscribe(callback);
          return wrapper;
        },
      };
      inner.set(wrapper, { name, channel });
      return wrapper;
    },
    removeChannel: (wrapper) => {
      const { name, channel } = inner.get(wrapper)!;
      removed.push(name);
      return client.removeChannel(channel);
    },
  };
  return { client: recording, opened, removed };
};

/** A socket on the Supabase socket adapter, over a client that records its channels */
export const createRealtimeSocket = () => {
  const recorded = recordChannels(getRealtimeClient());
  // Reconnects at once, so the specs of a lost channel need not wait for the default backoff
  const socket = new Socket({
    url: SUPABASE_URL,
    adapter: SupabaseSocketAdapter(recorded.client),
    reconnectDelay: () => 0,
  });
  return { socket, ...recorded };
};
