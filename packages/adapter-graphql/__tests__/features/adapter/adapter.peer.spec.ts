import { version } from "graphql";
import { inject } from "vitest";

import packageJson from "../../../package.json";

declare module "vitest" {
  interface ProvidedContext {
    graphqlMajor: number;
  }
}

describe("Graphql Adapter [ Peer ]", () => {
  const major = Number(version.split(".")[0]);

  it("should run the specs on the graphql major of the project", () => {
    expect(major).toBe(inject("graphqlMajor"));
  });

  it("should allow the graphql major the specs run on", () => {
    // npm refuses to install the adapter next to a graphql outside of this range
    expect(packageJson.peerDependencies.graphql.split(" || ")).toContain(`^${major}.0.0`);
  });
});
