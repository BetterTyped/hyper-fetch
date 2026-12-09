/**
 * Writes a copy of the built `@hyper-fetch/react` with its hooks compiled by React Compiler, to learn what the
 * compiler would give the library itself. Compare it with the build as it ships:
 *
 *   pnpm exec tsx src/profile/compiled-hooks.ts /tmp/react-compiled
 *   pnpm exec tsx src/profile/compare-react.ts ../packages/core/dist /tmp/react-compiled
 *
 * In that comparison "other" is the compiled build and "current" the one that ships. The script also prints which
 * hooks the compiler memoized and which it left alone, with its reason.
 */
import { transformAsync } from "@babel/core";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

import { root } from "../shared/harness";

const [outArg] = process.argv.slice(2);
if (!outArg) throw new Error("Usage: tsx src/profile/compiled-hooks.ts <folder for the compiled build>");
const outDir = resolve(outArg);

const source = join(root, "../packages/react/dist/index.mjs");
const compiled: string[] = [];
const skipped = new Map<string, string>();

type CompilerEvent = {
  kind: string;
  fnName?: string | null;
  fnLoc?: { start: { line: number } } | null;
  detail?: { reason?: string; options?: { reason?: string } };
};

const code = readFileSync(source, "utf8");
const lines = code.split("\n");
/** The hooks are arrow functions in the build, so the compiler has no name for them: it is read from their line */
const nameAt = (line: number | undefined) =>
  (line && lines[line - 1]?.match(/(\w+) = (?:async )?\(/)?.[1]) || `line ${line ?? "?"}`;

const result = await transformAsync(code, {
  filename: source,
  babelrc: false,
  configFile: false,
  sourceType: "module",
  compact: false,
  plugins: [
    [
      "babel-plugin-react-compiler",
      {
        target: "19",
        logger: {
          logEvent: (_file: string | null, event: CompilerEvent) => {
            const name = event.fnName ?? nameAt(event.fnLoc?.start.line);
            if (event.kind === "CompileSuccess") compiled.push(name);
            if (event.kind === "CompileError" || event.kind === "CompileSkip") {
              skipped.set(name, event.detail?.reason ?? event.detail?.options?.reason ?? event.kind);
            }
          },
        },
      },
    ],
  ],
});
if (!result?.code) throw new Error("The compiler returned nothing");

mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, "index.mjs"), result.code);

console.log(`Compiled (${compiled.length}): ${compiled.join(", ")}`);
console.log(`\nLeft as they are (${skipped.size}):`);
for (const [name, reason] of skipped) console.log(`  ${name}: ${reason}`);
console.log(`\nWritten to ${join(outDir, "index.mjs")}`);
