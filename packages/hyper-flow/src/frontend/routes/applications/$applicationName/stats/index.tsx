import { createFileRoute } from "@tanstack/react-router";

import { ApplicationStats } from "@/pages/applications/stats/stats";

export const Route = createFileRoute("/applications/$applicationName/stats/")({
  component: ApplicationStats,
});
