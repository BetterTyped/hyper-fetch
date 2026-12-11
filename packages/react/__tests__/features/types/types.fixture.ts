/**
 * The hook results the type snapshot prints: `submit` of `useSubmit` takes the same options as `send()`, so each case
 * of a required or optional payload, params and query params is here, next to `useFetch` of the same requests.
 */
import { createClient, createSdk } from "@hyper-fetch/core";
import type { RequestModel } from "@hyper-fetch/core";
import { useFetch } from "hooks/use-fetch";
import { useSubmit } from "hooks/use-submit";

type User = { id: string; name: string };

const client = createClient({ url: "http://localhost:3000" });

type Schema = {
  users: {
    $get: RequestModel<{ response: User[]; queryParams?: { page?: number }; endpoint: "/users" }>;
    $post: RequestModel<{ response: User; payload: { name: string }; endpoint: "/users" }>;
    $userId: {
      $patch: RequestModel<{ response: User; payload: Partial<User>; endpoint: "/users/:userId" }>;
    };
  };
};

const sdk = createSdk<typeof client, Schema>(client);

const useHookResults = () => ({
  submitPost: useSubmit(sdk.users.$post).submit,
  submitPostWithPayload: useSubmit(sdk.users.$post.setPayload({ name: "a" })).submit,
  submitPatch: useSubmit(sdk.users.$userId.$patch).submit,
  submitPatchWithParams: useSubmit(sdk.users.$userId.$patch.setParams({ userId: 1 })).submit,
  fetchUsers: useFetch(sdk.users.$get),
});

export declare const hooks: ReturnType<typeof useHookResults>;
