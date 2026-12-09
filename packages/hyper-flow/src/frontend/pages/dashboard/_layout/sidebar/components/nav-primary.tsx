import type { LinkProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import { AlertTriangle, AppWindow, Settings } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import {
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "@/components/ui/sidebar";
import { useConnectionStore } from "@/store/applications/connection.store";
import { useSettings } from "@/store/general/settings.store";

const items: ({
  title: string;
  icon: LucideIcon;
  testId: string;
  /** Show how many apps are connected right now */
  live?: boolean;
  /** Point here when the server crashed, because settings can restart it */
  onCrash?: boolean;
} & Pick<LinkProps, "to" | "params">)[] = [
  {
    title: "Applications",
    to: "/",
    icon: AppWindow,
    testId: "dashboard-nav-apps",
    live: true,
  },
  {
    title: "Settings",
    to: "/settings",
    icon: Settings,
    testId: "dashboard-nav-settings",
    onCrash: true,
  },
];

export function NavPrimary() {
  const serverStatus = useSettings((state) => state.serverStatus);
  const live = useConnectionStore(
    (state) => Object.values(state.connections).filter((connection) => connection.connected).length,
  );

  return (
    <SidebarGroup>
      <SidebarGroupLabel>Platform</SidebarGroupLabel>
      <SidebarMenu>
        {items.map((item) => (
          <SidebarMenuItem key={item.title}>
            <SidebarMenuButton asChild tooltip={item.title}>
              <Link
                to={item.to}
                params={item.params}
                data-testid={item.testId}
                className="h-10 px-3 opacity-60 !py-2"
                activeOptions={{ exact: true }}
                activeProps={{ className: "bg-zinc-400/10 opacity-100", "aria-current": "page" }}
              >
                <item.icon className="!size-5" />
                <span className="text-[14px] ml-1">{item.title}</span>
                {item.live && !!live && (
                  <span
                    aria-label={`${live} live`}
                    className="ml-auto flex items-center gap-1.5 text-xs font-medium tabular-nums text-emerald-400"
                  >
                    <span className="size-1.5 rounded-full bg-emerald-400" />
                    {live}
                  </span>
                )}
                {item.onCrash && serverStatus === "crashed" && (
                  <div className="ml-auto text-xs font-medium px-2 py-0.5 rounded-md animate-pulse flex items-center gap-1 pl-2 text-red-400">
                    <AlertTriangle className="h-3 w-3" />
                    Fix server
                  </div>
                )}
              </Link>
            </SidebarMenuButton>
          </SidebarMenuItem>
        ))}
      </SidebarMenu>
    </SidebarGroup>
  );
}
