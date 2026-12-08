import type { render } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";

export class TestDashboardPage {
  constructor(public component: ReturnType<typeof render>) {}

  navigation = {
    openApplications: () => {
      return fireEvent.click(this.component.getByTestId("dashboard-nav-apps"));
    },
    openSettings: () => {
      return fireEvent.click(this.component.getByTestId("dashboard-nav-settings"));
    },
  };

  applications = {
    getApplication: (name: string) => {
      return this.component.getByTestId(`application-link-card-${name}`);
    },
    openApplication: (name: string) => {
      return fireEvent.click(this.component.getByTestId(`application-link-card-${name}`));
    },
  };
}
