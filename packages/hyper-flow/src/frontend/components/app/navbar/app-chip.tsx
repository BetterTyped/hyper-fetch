import { useNavigate, useParams, useRouterState } from "@tanstack/react-router";
import { Check, ChevronsUpDown, LayoutGrid } from "lucide-react";
import type { CSSProperties } from "react";
import { useShallow } from "zustand/react/shallow";

import { AppAvatar } from "@/components/app/app-avatar";
import { AdapterIcon } from "@/components/ui/adapter-icon";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { cn } from "@/lib/utils";
import { useApplications } from "@/store/applications/apps.store";
import { useConnectionStore } from "@/store/applications/connection.store";

/** The pages every app has, so switching apps keeps you on the same one */
const appPages = ["network", "sockets", "cache", "queues", "db", "stats", "settings"] as const;

/** The window is dragged by the bar, so the chip opts out of dragging to take clicks */
const noDragStyle = { WebkitAppRegion: "no-drag" } as CSSProperties;

/**
 * The app you are in, on the right of the top bar: its tile with a live dot, its name and environment. It opens a menu
 * to switch to another app on the same page, or to go back to every app.
 */
export const AppChip = () => {
  const { applicationName } = useParams({ strict: false });
  const navigate = useNavigate();
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const application = useApplications((state) => (applicationName ? state.applications[applicationName] : undefined));
  const others = useApplications(
    useShallow((state) => Object.keys(state.applications).toSorted((a, b) => a.localeCompare(b))),
  );
  const live = useConnectionStore(
    useShallow((state) =>
      Object.fromEntries(Object.values(state.connections).map((connection) => [connection.name, connection.connected])),
    ),
  );

  if (!applicationName || !application) {
    return null;
  }

  const environment = application.environment !== application.name ? application.environment : null;

  const switchTo = (name: string) => {
    // The same page of the other app, e.g. its Cache when you are on Cache
    const page = appPages.find((item) => pathname.split("/").includes(item)) ?? "network";
    navigate({ to: `/applications/$applicationName/${page}`, params: { applicationName: name } });
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          style={noDragStyle}
          data-testid="app-chip"
          aria-label={`${application.name}${environment ? ` · ${environment}` : ""}, switch application`}
          title={application.url || undefined}
          className="-my-0.5 flex min-w-0 max-w-[340px] items-center gap-2 rounded-[8px] py-1 pl-1 pr-2 text-xs outline-none shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)] transition-colors hover:bg-white/[0.04] focus-visible:shadow-[0_0_0_2px_rgba(251,198,70,.55)] data-[state=open]:bg-white/[0.055]"
        >
          <AppAvatar name={application.name} live={live[application.name] ?? false} size={20} />
          <span className="truncate font-medium text-zinc-200">{application.name}</span>
          {environment && (
            <span className="flex-none rounded-[5px] bg-white/[0.055] px-1.5 py-px text-[10.5px] text-zinc-400">
              {environment}
            </span>
          )}
          <AdapterIcon name={application.adapterName} className="size-3 flex-none text-zinc-500" />
          <ChevronsUpDown className="size-3 flex-none text-zinc-500" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-[240px]">
        <DropdownMenuLabel className="text-[11px] font-medium text-zinc-500">Applications</DropdownMenuLabel>
        {others.map((name) => (
          <DropdownMenuItem
            key={name}
            onSelect={() => switchTo(name)}
            aria-current={name === application.name || undefined}
            className="gap-2.5"
          >
            <AppAvatar name={name} live={live[name] ?? false} size={20} />
            <span className={cn("truncate", name === application.name && "font-medium text-zinc-100")}>{name}</span>
            {name === application.name && <Check aria-hidden className="ml-auto size-3.5 text-zinc-300" />}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={() => navigate({ to: "/" })} className="gap-2.5">
          <LayoutGrid />
          All applications
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};
