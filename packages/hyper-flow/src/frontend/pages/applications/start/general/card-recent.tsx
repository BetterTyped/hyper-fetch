import { Link } from "@tanstack/react-router";
import { Clock, ArrowRight } from "lucide-react";
import { useShallow } from "zustand/react/shallow";

import { formatClock, formatMs, getDuration } from "../../network/network.utils";
import { Dash, MethodTag, StatusGlyph } from "@/components/module/status";
import { EmptyState } from "@/components/no-content/empty-state";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { useDevtools } from "@/context/applications/devtools/use-devtools";
import { cn } from "@/lib/utils";
import { useNetworkStore } from "@/store/applications/network.store";
import { getDisplayEndpoint } from "@/utils/endpoint.utils";
import { getStatus, requestStatusLook } from "@/utils/request.status.utils";

export const CardRecent = ({ className }: { className?: string }) => {
  const { application, client } = useDevtools();

  const { requests } = useNetworkStore(
    useShallow((state) => ({
      requests: state.applications[application.name].requests,
    })),
  );

  return (
    <Card className={cn(className)}>
      <>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Clock className="h-4 w-4" />
              Recent Requests
            </CardTitle>
            <Button variant="secondary" size="sm" asChild>
              <Link to="/applications/$applicationName/network" params={{ applicationName: application.name }}>
                View All Requests
                <ArrowRight className="h-4 w-4" />
              </Link>
            </Button>
          </div>
          <CardDescription>Last few requests processed</CardDescription>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            {requests.length === 0 ? (
              <EmptyState title="Waiting for API activity" description="No requests processed yet" />
            ) : (
              <Table className="w-full">
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-6" />
                    <TableHead>Endpoint</TableHead>
                    <TableHead>Cache</TableHead>
                    <TableHead>Started</TableHead>
                    <TableHead className="text-right">Time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {requests.slice(0, 8).map((item) => {
                    const duration = getDuration(item);
                    return (
                      <TableRow key={item.requestId} className="text-[12.5px]">
                        <TableCell>
                          <StatusGlyph status={requestStatusLook[getStatus(item)]} />
                        </TableCell>
                        <TableCell>
                          <span className="flex min-w-0 items-center gap-2">
                            <MethodTag method={item.request.method} />
                            <span className="truncate font-mono text-xs">
                              {getDisplayEndpoint(item.request, client)}
                            </span>
                          </span>
                        </TableCell>
                        <TableCell className="text-zinc-400">{item.request.cache ? "Cached" : "Not cached"}</TableCell>
                        <TableCell className="font-mono text-[11.5px] text-zinc-500">
                          {formatClock(item.timestamp)}
                        </TableCell>
                        <TableCell className="text-right tabular-nums text-zinc-300">
                          {duration === null ? <Dash /> : formatMs(duration)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </div>
        </CardContent>
      </>
    </Card>
  );
};
