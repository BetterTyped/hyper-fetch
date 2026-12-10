/**
 * Fails the build when a declaration names a type of Node.js, like `NodeJS.Timeout`, which TypeScript infers for the
 * timer of `setTimeout` when a package is built with the types of Node.js. The packages also run in browsers and React
 * Native, where these types are missing.
 *
 * For the `afterBuild` option of vite-plugin-dts: it gets every declaration the build wrote, so the check costs
 * nothing next to building them.
 */
export const rejectNodeTypes = (emittedFiles: Map<string, string>) => {
  const found: string[] = [];
  emittedFiles.forEach((text, fileName) => {
    if (!fileName.endsWith(".d.ts")) {
      return;
    }
    text.split("\n").forEach((line) => {
      if (line.includes("NodeJS.")) {
        found.push(`${fileName}: ${line.trim()}`);
      }
    });
  });

  if (found.length > 0) {
    throw new Error(
      `The declarations name types of Node.js, which browsers and React Native lack:\n${found.join("\n")}`,
    );
  }
};
