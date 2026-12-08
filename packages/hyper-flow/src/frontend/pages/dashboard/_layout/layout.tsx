import { Outlet } from "@tanstack/react-router";

import { DashboardRail } from "./rail";
import { Content } from "@/components/ui/content";

export const DashboardLayout = () => {
  return (
    <div data-testid="dashboard-page" className="grid h-full w-full grid-cols-[70px_1fr] px-1 py-2">
      <DashboardRail />
      <Content>
        <Outlet />
      </Content>
    </div>
  );
};
