/**
 * The SDKs the type snapshot prints. Every procedure kind the adapter types differently has one here: inputs that are
 * required, optional, absent, unions or nullable, outputs with and without a transformer, a custom error shape,
 * nested, merged and lazy routers, and subscriptions that are left out.
 */
import { createClient, createSdk } from "@hyper-fetch/core";
import { initTRPC, lazy } from "@trpc/server";
import { z } from "zod";

import { TrpcAdapter } from "../../../src/adapter";
import type { TrpcSchema } from "../../../src/adapter";
import type { AppRouter, TransformerRouter } from "../../e2e/e2e.trpc-server";

const client = createClient({ url: "http://localhost:3000/trpc" }).setAdapter(TrpcAdapter());

export const appSdk = createSdk<typeof client, TrpcSchema<AppRouter>>(client, { camelCaseToKebabCase: false });

export const transformerSdk = createSdk<typeof client, TrpcSchema<TransformerRouter>>(client, {
  camelCaseToKebabCase: false,
});

const t = initTRPC.create({
  errorFormatter: ({ shape }) => ({ ...shape, data: { ...shape.data, requestId: "id" } }),
});
const nested = t.router({ count: t.procedure.query(() => 1) });
const edgeRouter = t.mergeRouters(
  t.router({
    lazyRouter: lazy(async () => nested),
    a: t.router({ b: t.router({ c: t.router({ leaf: t.procedure.query(() => "deep" as const) }) }) }),
    nothing: t.procedure.mutation(() => {}),
    maybe: t.procedure.query((): { found: true } | undefined => undefined),
    unknownOutput: t.procedure.query((): unknown => 1),
    neverOutput: t.procedure.query((): never => {
      throw new Error("never");
    }),
    union: t.procedure.input((value) => value as { kind: "a" } | { kind: "b"; id: number }).query(() => 1),
    nullable: t.procedure.input((value) => value as string | null).query(() => 1),
    list: t.procedure.input((value) => value as number[]).mutation(({ input }) => input.length),
    optional: t.procedure.input(z.object({ page: z.number() }).optional()).query(() => [1]),
    zodInput: t.procedure
      .input(z.object({ id: z.string(), tags: z.array(z.string()), meta: z.object({ at: z.date() }).partial() }))
      .mutation(({ input }) => ({ ...input, saved: true as const })),
    onTick: t.procedure.subscription(async function* onTick() {
      yield 1;
    }),
  }),
  t.router({ merged: t.procedure.query(() => "merged" as const) }),
  /* `send` is a property of every request, so the SDK types it as an error below the top level */
  t.router({ mail: t.router({ send: t.procedure.mutation(() => true) }) }),
);

export const edgeSdk = createSdk<typeof client, TrpcSchema<typeof edgeRouter>>(client, {
  camelCaseToKebabCase: false,
});

/** A payload set with `setPayload` is not asked for again by `send()` */
export const withPayload = appSdk.user.byId.$query.setPayload({ id: 1 });
export const withOptionalPayload = edgeSdk.optional.$query.setPayload({ page: 1 });

/** The keys `$configure` accepts */
export type AppConfigurationKeys = keyof Parameters<typeof appSdk.$configure>[0];
