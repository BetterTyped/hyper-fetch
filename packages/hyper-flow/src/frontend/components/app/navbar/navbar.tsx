import { Link, useParams, useRouterState } from "@tanstack/react-router";
import { ChevronRight, Home, Maximize2, X, Minus } from "lucide-react";
import React from "react";

import { AppAvatar } from "@/components/app/app-avatar";
import { AppChip } from "@/components/app/navbar/app-chip";
import { Breadcrumb, BreadcrumbItem, BreadcrumbList } from "@/components/ui/breadcrumb";
import { useIsFocused } from "@/hooks/use-is-focused";
import { cn } from "@/lib/utils";

const dragStyle = {
  WebkitUserSelect: "none",
  WebkitAppRegion: "drag",
} as React.CSSProperties;

const noDragStyle = {
  WebkitUserSelect: "none",
  WebkitAppRegion: "no-drag",
} as React.CSSProperties;

/** The names of the pages, by the last part of their path. */
const pageNames: Record<string, string> = {
  network: "Network",
  sockets: "Sockets",
  cache: "Cache",
  queues: "Queues",
  db: "DB",
  stats: "Stats",
  settings: "Settings",
};

const crumbClass =
  "flex items-center gap-1.5 rounded-[5px] px-1 py-0.5 outline-none transition-colors hover:text-zinc-100 focus-visible:shadow-[0_0_0_2px_rgba(251,198,70,.55)]";

const Separator = () => (
  <BreadcrumbItem aria-hidden>
    <ChevronRight className="size-3.5 text-zinc-600" />
  </BreadcrumbItem>
);

/**
 * Where you are: Home, then the app and its page, e.g. `Home › Acme Store › Network`. Every part but the last opens
 * its page. The window is dragged by the bar, so the trail opts out of dragging to take clicks.
 */
export const AppBreadcrumb = () => {
  const { applicationName } = useParams({ strict: false });
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const page = pageNames[pathname.split("/").findLast(Boolean) ?? ""];

  return (
    <Breadcrumb style={noDragStyle} className="min-w-0">
      <BreadcrumbList className="flex-nowrap gap-1 text-xs sm:gap-1">
        <BreadcrumbItem>
          {pathname === "/" || pathname === "/applications" || pathname === "/applications/" ? (
            <span aria-current="page" className={cn(crumbClass, "text-zinc-200")}>
              <Home className="size-3.5" /> Home
            </span>
          ) : (
            <Link to="/" className={crumbClass}>
              <Home className="size-3.5" /> Home
            </Link>
          )}
        </BreadcrumbItem>
        {applicationName && (
          <>
            <Separator />
            <BreadcrumbItem className="min-w-0">
              <Link
                to="/applications/$applicationName/network"
                params={{ applicationName }}
                className={cn(crumbClass, "min-w-0 font-medium text-zinc-300")}
              >
                <AppAvatar name={applicationName} size={16} />
                <span className="max-w-[280px] truncate">{applicationName}</span>
              </Link>
            </BreadcrumbItem>
          </>
        )}
        {page && (
          <>
            <Separator />
            <BreadcrumbItem>
              <span aria-current="page" className={cn(crumbClass, "text-zinc-200")}>
                {page}
              </span>
            </BreadcrumbItem>
          </>
        )}
      </BreadcrumbList>
    </Breadcrumb>
  );
};

export const Navbar = () => {
  const isFocused = useIsFocused();

  const handleClose = () => {
    window.electron.ipcRenderer.send("window-close");
  };

  const handleMinimize = () => {
    window.electron.ipcRenderer.send("window-minimize");
  };

  const handleMaximize = () => {
    window.electron.ipcRenderer.send("window-maximize");
  };

  return (
    <div className="flex gap-1 pt-2 px-3 justify-between" style={dragStyle}>
      <div className="flex gap-1 items-center">
        <div className="window-controls w-22">
          <div className="flex gap-2 items-center">
            <button
              id="close-btn"
              className={`w-3 h-3 rounded-full transition-colors flex items-center justify-center group ${
                isFocused ? "bg-red-500 hover:bg-red-600" : "bg-zinc-700"
              }`}
              aria-label="Close"
              type="button"
              style={noDragStyle}
              onClick={handleClose}
            >
              <X className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" stroke="#4A0002" />
            </button>
            <button
              id="min-btn"
              className={`w-3 h-3 rounded-full transition-colors flex items-center justify-center group ${
                isFocused ? "bg-yellow-500 hover:bg-yellow-600" : "bg-zinc-700"
              }`}
              aria-label="Minimize"
              type="button"
              style={noDragStyle}
              onClick={handleMinimize}
            >
              <Minus className="w-2.5 h-2.5 opacity-0 group-hover:opacity-100 transition-opacity" stroke="#4A3802" />
            </button>
            <button
              id="max-btn"
              className={`w-3 h-3 rounded-full transition-colors flex items-center justify-center group ${
                isFocused ? "bg-green-500 hover:bg-green-600" : "bg-zinc-700"
              }`}
              aria-label="Maximize"
              type="button"
              style={noDragStyle}
              onClick={handleMaximize}
            >
              <Maximize2 className="w-2 h-2 opacity-0 group-hover:opacity-100 transition-opacity" stroke="#0A4102" />
            </button>
          </div>
        </div>
        <AppBreadcrumb />
      </div>
      <div className="flex min-w-0 items-center pr-1">
        <AppChip />
      </div>
    </div>
  );
};
