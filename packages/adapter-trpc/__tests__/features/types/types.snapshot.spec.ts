import { resolve } from "node:path";

import { printTypeSnapshot } from "../../../../testing/src/type-snapshot/type-snapshot";

describe("Trpc Adapter [ Type snapshot ]", () => {
  it("should keep the types of the SDK members", async () => {
    const snapshot = printTypeSnapshot({
      tsconfig: resolve(__dirname, "../../tsconfig.json"),
      fixture: resolve(__dirname, "types.fixture.ts"),
      skipKeys: ["$configure"],
    });

    await expect(snapshot).toMatchFileSnapshot("__snapshots__/sdk.types.snap");
  });
});
