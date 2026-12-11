import { resolve } from "node:path";

import { printTypeSnapshot } from "../../../../testing/src/type-snapshot/type-snapshot";

describe("Types [ Snapshot ]", () => {
  it("should keep the types of the hook results", async () => {
    const snapshot = printTypeSnapshot({
      tsconfig: resolve(__dirname, "../../tsconfig.json"),
      fixture: resolve(__dirname, "types.fixture.ts"),
      sendLike: ["submitPost", "submitPostWithPayload", "submitPatch", "submitPatchWithParams"],
    });

    await expect(snapshot).toMatchFileSnapshot("__snapshots__/hooks.types.snap");
  });
});
