/**
 * The SDKs the type snapshot prints: the apps of the specs, with prefixes, groups, validators, params at the root
 * and the edge cases of `edgeApp`.
 */
import { createClient, createSdk } from "@hyper-fetch/core";

import type { ElysiaSchema } from "../../../src";
import type { apiApp, app, groupApp } from "../../utils/app";
import type { edgeApp, rootParamApp } from "../../utils/edge-app";

const client = createClient({ url: "http://localhost:3000" });

export const appSdk = createSdk<typeof client, ElysiaSchema<typeof app>>(client);
export const apiSdk = createSdk<typeof client, ElysiaSchema<typeof apiApp>>(client);
export const groupSdk = createSdk<typeof client, ElysiaSchema<typeof groupApp>>(client);
export const edgeSdk = createSdk<typeof client, ElysiaSchema<typeof edgeApp>>(client);
export const rootParamSdk = createSdk<typeof client, ElysiaSchema<typeof rootParamApp>>(client);

/** The keys `$configure` accepts */
export type AppConfigurationKeys = keyof Parameters<typeof appSdk.$configure>[0];
