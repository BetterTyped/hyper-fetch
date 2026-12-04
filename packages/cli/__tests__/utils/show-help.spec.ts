import { showHelp } from "utils/show-help";
import { zodToTable } from "utils/zod-to-table";
import { z } from "zod";

import { captureOutput } from "../shared/cli";

const schema = z.object({
  cwd: z.string().describe("The working directory. defaults to the current directory."),
  overwrite: z.boolean().optional().describe("Overwrite existing files, the ones generated before included."),
  verbose: z.boolean().optional(),
});

describe("cli utils [ Show help ]", () => {
  const { columns } = process.stdout;
  let output: ReturnType<typeof captureOutput>;

  const getLines = () => output.getOutput().split("\n");

  beforeEach(() => {
    output = captureOutput();
  });

  afterEach(() => {
    process.stdout.columns = columns;
    vi.restoreAllMocks();
  });

  it("should list every option with its description", () => {
    process.stdout.columns = 200;

    showHelp(schema);

    expect(output.getOutput()).toMatch(/--cwd\s+│ The working directory. defaults to the current directory./);
    expect(output.getOutput()).toMatch(/--overwrite\s+│ Overwrite existing files/);
    expect(output.getOutput()).toMatch(/--verbose\s+│\s+│/);
  });

  it("should wrap the descriptions to the width of the terminal", () => {
    process.stdout.columns = 50;

    showHelp(schema);

    expect(Math.max(...getLines().map((line) => line.length))).toBeLessThanOrEqual(50);
  });

  it("should not wrap when the terminal is too narrow for the description column", () => {
    process.stdout.columns = 20;

    showHelp(schema);

    expect(output.getOutput()).toContain("The working directory. defaults to the current directory.");
  });

  it("should not wrap when the terminal width is unknown", () => {
    process.stdout.columns = 0;

    showHelp(schema);

    expect(output.getOutput()).toContain("Overwrite existing files, the ones generated before included.");
  });

  it("should have no rows for a schema which is not an object", () => {
    expect(zodToTable(z.string())).toStrictEqual([]);
    expect(zodToTable(schema)).toStrictEqual([
      { name: "cwd", description: "The working directory. defaults to the current directory." },
      { name: "overwrite", description: "Overwrite existing files, the ones generated before included." },
      { name: "verbose", description: undefined },
    ]);
  });
});
