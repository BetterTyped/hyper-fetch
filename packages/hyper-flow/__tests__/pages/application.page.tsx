import type { render } from "@testing-library/react";
import { fireEvent } from "@testing-library/react";

export class TestApplicationPage {
  constructor(public component: ReturnType<typeof render>) {}

  getPage = () => {
    return this.component.getByTestId("application-page");
  };

  navigation = {
    openApp: () => {
      return fireEvent.click(this.component.getByTestId("nav-stats"));
    },
    openNetwork: () => {
      return fireEvent.click(this.component.getByTestId("nav-network"));
    },
    openSockets: () => {
      return fireEvent.click(this.component.getByTestId("nav-sockets"));
    },
    openCache: () => {
      return fireEvent.click(this.component.getByTestId("nav-cache"));
    },
    openQueues: () => {
      return fireEvent.click(this.component.getByTestId("nav-queues"));
    },
    openDb: () => {
      return fireEvent.click(this.component.getByTestId("nav-db"));
    },
    openSettings: () => {
      return fireEvent.click(this.component.getByTestId("nav-settings"));
    },
  };
}
