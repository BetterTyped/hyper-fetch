/**
 * The Node side of `esbuild.ts`: the HyperFetch packages are linked from the monorepo, so their own imports of axios
 * and graphql would load the versions the monorepo pins, next to the ones the other libraries get from this folder.
 * An app has one copy of each, so imports of them from outside this folder resolve as if they came from inside it.
 *
 * The backends of the `clients` suite are here for the same reason: `@hyper-fetch/orpc` loads `@orpc/client` at run
 * time, and a client and a backend of two versions would not be what an app runs.
 *
 * Set `BENCH_RESOLVE_LOG=1` to print every redirect.
 */
const SHARED = /^(axios|graphql|graphql-tag|react|react-dom|@trpc\/[^/]+|@orpc\/[^/]+|hono|elysia)(\/.*)?$/;
const root = new URL("../../", import.meta.url).href;

export const resolve = async (specifier, context, nextResolve) => {
  if (!SHARED.test(specifier) || !context.parentURL || context.parentURL.startsWith(root)) {
    return nextResolve(specifier, context);
  }
  const resolved = await nextResolve(specifier, { ...context, parentURL: `${root}package.json` });
  if (process.env.BENCH_RESOLVE_LOG) console.error(`single copy: ${specifier} -> ${resolved.url}`);
  return resolved;
};
