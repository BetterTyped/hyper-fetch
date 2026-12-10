/**
 * The requests and the SDK the type snapshot prints. Each export is one case of how `send()` decides which options it
 * asks for: payloads that are required, optional, nullable, unions, `any` or `unknown`, endpoint params, query params
 * that are required or optional, and the same requests once their payload, params or query params are set.
 */
import { createClient } from "client";
import type { RequestModel } from "request";
import { createSdk } from "sdk";

type User = { id: string; name: string };
type ApiError = { message: string; code: number };

const client = createClient<{ error: Error }>({ url: "http://localhost:3000" });

export const plain = client.createRequest()({ endpoint: "/health" });
export const withResponse = client.createRequest<{ response: User[] }>()({ endpoint: "/users" });
export const withPayload = client.createRequest<{ response: User; payload: { name: string } }>()({
  endpoint: "/users",
  method: "POST",
});
export const withLocalError = client.createRequest<{ response: User; error: ApiError }>()({ endpoint: "/me" });
export const optionalPayload = client.createRequest<{ payload: { name: string } | undefined }>()({
  endpoint: "/optional",
  method: "POST",
});
export const nullablePayload = client.createRequest<{ payload: { name: string } | null }>()({
  endpoint: "/nullable",
  method: "POST",
});
export const unionPayload = client.createRequest<{ payload: { kind: "a" } | { kind: "b"; id: number } }>()({
  endpoint: "/union",
  method: "POST",
});
export const primitivePayload = client.createRequest<{ payload: number | boolean | string }>()({
  endpoint: "/primitive",
  method: "POST",
});
export const formDataPayload = client.createRequest<{ payload: FormData }>()({ endpoint: "/upload", method: "POST" });
export const anyPayload = client.createRequest<{ payload: any }>()({ endpoint: "/any", method: "POST" });
export const unknownPayload = client.createRequest<{ payload: unknown }>()({ endpoint: "/unknown", method: "POST" });
export const withParams = client.createRequest<{ response: User }>()({ endpoint: "/users/:userId/posts/:postId" });
export const withQueryParams = client.createRequest<{ queryParams: { search: string } }>()({ endpoint: "/search" });
export const optionalQueryParams = client.createRequest<{ queryParams?: { page?: number } }>()({
  endpoint: "/list",
});
export const stringQueryParams = client.createRequest<{ queryParams: string }>()({ endpoint: "/raw" });
export const everything = client.createRequest<{
  response: User;
  payload: { name: string };
  queryParams: { notify: boolean };
  error: ApiError;
}>()({ endpoint: "/users/:userId", method: "PATCH" });

/** The same requests with their data set: `send()` stops asking for it */
export const payloadSet = withPayload.setPayload({ name: "a" });
export const paramsSet = withParams.setParams({ userId: 1, postId: "2" });
export const queryParamsSet = withQueryParams.setQueryParams({ search: "a" });
export const everythingSet = everything.setPayload({ name: "a" }).setParams({ userId: 1 }).setQueryParams({
  notify: true,
});

type Schema = {
  users: {
    $get: RequestModel<{ response: User[]; queryParams: { page: number; limit: number }; endpoint: "/users" }>;
    $post: RequestModel<{ response: User; payload: { name: string }; endpoint: "/users" }>;
    $userId: {
      $get: RequestModel<{ response: User; endpoint: "/users/:userId" }>;
      $patch: RequestModel<{
        response: User;
        payload: Partial<User>;
        error: ApiError;
        endpoint: "/users/:userId";
      }>;
      posts: {
        $postId: {
          $delete: RequestModel<{ response: { id: string }; endpoint: "/users/:userId/posts/:postId" }>;
        };
      };
    };
  };
  acceptInvitation: { $post: RequestModel<{ endpoint: "/accept-invitation" }> };
  /** Not a request: passed through as it is */
  version: string;
};

export const sdk = createSdk<typeof client, Schema>(client);

/** The keys `$configure` accepts */
export type ConfigurationKeys = keyof Parameters<typeof sdk.$configure>[0];
