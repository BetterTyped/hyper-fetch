import { handleError } from "utils/handle-error";
import type { MockInstance } from "vitest";
import { z } from "zod";

import { captureOutput } from "../shared/cli";

class ProcessExitError extends Error {
  name = "ProcessExitError";
}

describe("cli utils [ Handle error ]", () => {
  let output: ReturnType<typeof captureOutput>;
  let exit: MockInstance<typeof process.exit>;

  beforeEach(() => {
    output = captureOutput();
    // Like the real exit, stop right where the process would end
    exit = vi.spyOn(process, "exit").mockImplementation((code) => {
      throw new ProcessExitError(String(code));
    });
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("should print a string error and exit with 1", () => {
    expect(() => handleError("The api folder is missing")).toThrow(ProcessExitError);

    expect(output.getOutput()).toContain("Something went wrong");
    expect(output.getOutput()).toContain("The api folder is missing");
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("should print every field of a validation error", () => {
    const { error } = z.object({ tsx: z.boolean(), aliases: z.object({}) }).safeParse({ tsx: "yes" });

    expect(() => handleError(error)).toThrow(ProcessExitError);

    expect(output.getOutput()).toContain("Validation failed:");
    expect(output.getOutput()).toMatch(/- tsx: .+/);
    expect(output.getOutput()).toMatch(/- aliases: .+/);
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("should print the message of an error", () => {
    expect(() => handleError(new Error("Cannot reach the server"))).toThrow(ProcessExitError);

    expect(output.getOutput()).toContain("Cannot reach the server");
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });

  it("should print any other value as JSON", () => {
    expect(() => handleError({ 1: true })).toThrow(ProcessExitError);

    expect(output.getOutput()).toContain('{"error":{"1":true}}');
    expect(exit).toHaveBeenCalledExactlyOnceWith(1);
  });
});
