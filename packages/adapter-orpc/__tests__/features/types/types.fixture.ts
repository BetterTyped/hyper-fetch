/**
 * The SDKs the type snapshot prints: the e2e router, a router with every input and output kind the schema types
 * differently, typed `.errors()`, event iterators that are left out, and a contract-first client.
 */
import { createClient, createSdk } from "@hyper-fetch/core";
import { oc } from "@orpc/contract";
import type { ContractRouterClient } from "@orpc/contract";
import { os } from "@orpc/server";
import { z } from "zod";

import { OrpcAdapter } from "../../../src/adapter";
import type { OrpcSchema } from "../../../src/adapter";
import type { AppRouter } from "../../e2e/e2e.orpc-server";

const client = createClient({ url: "http://localhost:3000/rpc" }).setAdapter(OrpcAdapter());

export const appSdk = createSdk<typeof client, OrpcSchema<AppRouter>>(client, { camelCaseToKebabCase: false });

const withErrors = os.errors({ NOT_FOUND: { data: z.object({ id: z.number() }) }, FORBIDDEN: {} });
const edgeRouter = {
  nothing: os.handler(() => {}),
  maybe: os.handler((): { found: true } | undefined => undefined),
  unknownOutput: os.handler((): unknown => 1),
  onlyThrows: os.handler((): never => {
    throw new Error("never");
  }),
  optional: os.input(z.object({ page: z.number() }).optional()).handler(() => [1]),
  union: os.input(z.union([z.string(), z.number()])).handler(() => new Date()),
  typedErrors: withErrors.input(z.object({ id: z.number() })).handler(({ input }) => input),
  events: os.handler(async function* events() {
    yield 1;
  }),
  nested: { deep: { leaf: os.handler(() => "deep" as const) } },
};

export const edgeSdk = createSdk<typeof client, OrpcSchema<typeof edgeRouter>>(client, {
  camelCaseToKebabCase: false,
});

const contract = {
  get: oc.input(z.object({ id: z.number() })).output(z.object({ id: z.number(), name: z.string() })),
  sub: { list: oc.output(z.array(z.string())) },
};

export const contractSdk = createSdk<typeof client, OrpcSchema<ContractRouterClient<typeof contract>>>(client, {
  camelCaseToKebabCase: false,
});

/** A payload set with `setPayload` is not asked for again by `send()` */
export const withPayload = edgeSdk.typedErrors.$mutation.setPayload({ id: 1 });
export const withOptionalPayload = edgeSdk.optional.$query.setPayload({ page: 1 });

/** The keys `$configure` accepts */
export type AppConfigurationKeys = keyof Parameters<typeof appSdk.$configure>[0];
