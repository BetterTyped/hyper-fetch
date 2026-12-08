import { createFileRoute, redirect } from "@tanstack/react-router";

/** An app opens on its network: the live list of requests is what most visits are for. */
export const Route = createFileRoute("/applications/$applicationName/")({
  beforeLoad: ({ params }) => {
    throw redirect({ to: "/applications/$applicationName/network", params, replace: true });
  },
});
