import type { Config } from "config/schema";
import * as path from "node:path";
import { getSdkFilePath } from "utils/get-sdk-file-path";

const createConfig = (tsx: boolean): Config => {
  const api = path.join("/project", "src", "api");
  return {
    tsx,
    aliases: { api: "@/api", hooks: "@/hooks", ui: "@/ui", components: "@/components", lib: "@/lib" },
    resolvedPaths: { cwd: "/project", api, hooks: api, ui: api, components: api, lib: api },
  };
};

describe("cli utils [ Get SDK file path ]", () => {
  it("should use the default file name when none is given", () => {
    expect(getSdkFilePath({ config: createConfig(true) })).toBe(
      path.join("/project", "src", "api", "openapi.client.ts"),
    );
    expect(getSdkFilePath({ config: createConfig(false), fileName: "" })).toBe(
      path.join("/project", "src", "api", "openapi.client.js"),
    );
  });

  it("should keep the extension of the file name", () => {
    expect(getSdkFilePath({ config: createConfig(false), fileName: "petstore.tsx" })).toBe(
      path.join("/project", "src", "api", "petstore.tsx"),
    );
  });
});
