/**
 * Cold start of one data layer in a fresh process: import and set up, then the first read.
 *
 *   tsx startup.child.ts <store> <serverUrl>
 */
import { report } from "../../shared/harness";

const [name, serverUrl] = process.argv.slice(2);
/* The factory module only holds lazy imports, so loading it costs the same for every library */
const { stores } = await import("../data/stores");

const start = performance.now();
const store = await stores[name](serverUrl);
const ready = performance.now();
const user = await store.read(1);
const done = performance.now();
if (user?.id !== 1) throw new Error(`${name} returned ${JSON.stringify(user)}`);

report({ lib: name, loadMs: ready - start, firstRequestMs: done - ready });
