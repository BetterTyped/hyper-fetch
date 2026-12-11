/**
 * The SDKs the type snapshot prints: the apps of the specs (mounted routers, `basePath`, validators, optional and
 * regex params, responses with statuses, WebSocket routes) and two routers registering methods on the same paths.
 */
import { createClient, createSdk } from "@hyper-fetch/core";
import { Hono } from "hono";

import type { HonoSchema } from "../../../src";
import type { apiApp, app } from "../../utils/app";
import type { inputsApp } from "../../utils/inputs.app";
import type { pathsApp, rootOptionalApp } from "../../utils/paths.app";
import type { RealtimeApp } from "../../utils/realtime-server";
import type { responsesApp } from "../../utils/responses.app";

const client = createClient({ url: "http://localhost:3000" });

export const appSdk = createSdk<typeof client, HonoSchema<typeof app>>(client);
export const apiSdk = createSdk<typeof client, HonoSchema<typeof apiApp>>(client);
export const inputsSdk = createSdk<typeof client, HonoSchema<typeof inputsApp>>(client);
export const pathsSdk = createSdk<typeof client, HonoSchema<typeof pathsApp>>(client);
export const rootOptionalSdk = createSdk<typeof client, HonoSchema<typeof rootOptionalApp>>(client);
export const responsesSdk = createSdk<typeof client, HonoSchema<typeof responsesApp>>(client);
export const realtimeSdk = createSdk<typeof client, HonoSchema<RealtimeApp>>(client);

const first = new Hono().get("/items", (c) => c.json({ first: 1 })).post("/items/:id", (c) => c.json({ id: 1 }, 201));
const second = new Hono()
  .put("/items", (c) => c.json({ second: 2 }))
  .get("/items/:id", (c) => c.json({ missing: true }, 404));
const everyMethod = new Hono()
  .all("/any", (c) => c.json({ all: true }))
  .get("/any", (c) => c.text("get"))
  /* `send` is a property of every request, so the SDK types it as an error below the top level */
  .post("/mail/send", (c) => c.json({ sent: true }));
const mergedApp = new Hono().route("/merged", first).route("/merged", second).route("/", everyMethod);

export const mergedSdk = createSdk<typeof client, HonoSchema<typeof mergedApp>>(client);

/** The keys `$configure` accepts */
export type AppConfigurationKeys = keyof Parameters<typeof appSdk.$configure>[0];
