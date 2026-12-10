/**
 * @vitest-environment node
 */
import { join } from "node:path";
import ts from "typescript";

const packageDir = join(__dirname, "../../..");

/**
 * The package is built with the types of Node.js, and a type it infers can come out as one of them, like
 * `NodeJS.Timeout` for the timer of `setTimeout`. Its users run it in browsers and React Native as well, where these
 * types are missing, so its declarations name none of them.
 */
describe("Package [ Declarations ]", () => {
  it("should not name the types of Node.js", () => {
    const config = ts.getParsedCommandLineOfConfigFile(
      join(packageDir, "tsconfig.json"),
      {},
      {
        ...ts.sys,
        onUnRecoverableConfigFileDiagnostic: () => {},
      },
    );
    const program = ts.createProgram({
      rootNames: [join(packageDir, "src/index.ts")],
      options: { ...config?.options, declaration: true, emitDeclarationOnly: true, noEmit: false },
    });

    const nodeTypes: string[] = [];
    program.emit(
      undefined,
      (fileName, text) => {
        text
          .split("\n")
          .filter((line) => line.includes("NodeJS."))
          .forEach((line) => nodeTypes.push(`${fileName.slice(fileName.indexOf("src/"))}: ${line.trim()}`));
      },
      undefined,
      true,
    );

    expect(nodeTypes).toStrictEqual([]);
  });
});
