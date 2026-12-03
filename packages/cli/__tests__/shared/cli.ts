import { stripVTControlCharacters } from "node:util";

/**
 * Silences `console.log`, which the CLI logger and help table print with, and gives the printed text without colors.
 */
export const captureOutput = () => {
  const log = vi.spyOn(console, "log").mockImplementation(() => {});
  const getOutput = () => log.mock.calls.map((args) => stripVTControlCharacters(args.map(String).join(" "))).join("\n");

  return { log, getOutput };
};

/**
 * Keeps the test process alive when the CLI exits. The command goes on after the call, so only the exit codes are
 * asserted.
 */
export const mockExit = () => vi.spyOn(process, "exit").mockImplementation((() => {}) as typeof process.exit);
