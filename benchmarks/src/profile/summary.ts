import { root } from "../shared/harness";

export type Node = {
  id: number;
  callFrame: { functionName: string; url: string; lineNumber: number };
  children?: number[];
};
export type Profile = { nodes: Node[]; samples: number[]; timeDeltas: number[] };

/**
 * Prints where the samples of a V8 CPU profile landed: self time by source file and by function. With `inclusiveOf`
 * it also lists the functions of the chosen packages by the time spent in them and in everything they call, which
 * is what tells how much a whole step costs when its own lines are cheap.
 */
export const printProfile = (
  profile: Profile,
  top: number,
  fileOf?: (url: string, line: number) => string | undefined,
  inclusiveOf?: (group: string) => boolean,
) => {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
  const self = new Map<number, number>();
  profile.samples.forEach((id, index) => self.set(id, (self.get(id) ?? 0) + (profile.timeDeltas[index] ?? 0)));
  const total = [...self.values()].reduce((a, b) => a + b, 0);

  const short = (url: string) =>
    url
      .replace(/^file:\/\//, "")
      .replace(/^.*\/packages\//, "packages/")
      .replace(/^.*\/node_modules\/(?!.*node_modules\/)/, "")
      .replace(/^https?:\/\/[^/]+\/static\//, "")
      .replace(root, ".") || "(native)";

  const describe = (node: Node) => {
    const { functionName, url, lineNumber } = node.callFrame;
    const where = short(url);
    return {
      group: fileOf?.(url, lineNumber + 1) ?? where,
      name: `${functionName || "(anonymous)"}  ${where}${url ? `:${lineNumber + 1}` : ""}`,
    };
  };

  const byFunction = new Map<string, number>();
  const byFile = new Map<string, number>();
  for (const [id, time] of self) {
    const { group, name } = describe(nodes.get(id)!);
    byFunction.set(name, (byFunction.get(name) ?? 0) + time);
    byFile.set(group, (byFile.get(group) ?? 0) + time);
  }

  /* Time of a function with everything it calls: every sample counts once for each function on its stack */
  const inclusive = new Map<string, number>();
  if (inclusiveOf) {
    const parents = new Map<number, number>();
    for (const node of profile.nodes) for (const child of node.children ?? []) parents.set(child, node.id);
    for (const [id, time] of self) {
      const seen = new Set<string>();
      for (let current: number | undefined = id; current !== undefined; current = parents.get(current)) {
        const { group, name } = describe(nodes.get(current)!);
        if (inclusiveOf(group) && !seen.has(name)) {
          seen.add(name);
          inclusive.set(name, (inclusive.get(name) ?? 0) + time);
        }
      }
    }
  }

  const print = (title: string, entries: Map<string, number>, count: number) => {
    console.log(`\n${title}`);
    for (const [name, time] of [...entries.entries()].sort((a, b) => b[1] - a[1]).slice(0, count)) {
      console.log(`  ${((time / total) * 100).toFixed(1).padStart(5)}%  ${name}`);
    }
  };

  print(fileOf ? "Self time by package" : "Self time by file", byFile, 12);
  print("Self time by function", byFunction, top);
  if (inclusiveOf) print("Time with callees, functions of the library", inclusive, top);
};
