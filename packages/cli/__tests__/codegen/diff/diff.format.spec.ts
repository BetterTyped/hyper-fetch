import { formatDiffReport, summarizeDiff } from "codegen/diff/diff.format";
import type { DiffChange, DiffReport } from "codegen/diff/diff.types";

const change = (overrides: Partial<DiffChange>): DiffChange => ({
  severity: "breaking",
  kind: "operation-removed",
  sdkPath: "sdk.pets.$petId.$get",
  method: "GET",
  path: "/pets/{petId}",
  message: "the operation was removed",
  ...overrides,
});

const report: DiffReport = {
  breaking: [
    change({}),
    change({
      kind: "field-added",
      sdkPath: "sdk.pets.$post",
      method: "POST",
      path: "/pets",
      message: "payload field `age` was added and is required",
    }),
    change({
      kind: "type-changed",
      sdkPath: "sdk.pets.$post",
      method: "POST",
      path: "/pets",
      message: "payload field `id` type changed from integer to string | null",
    }),
  ],
  nonBreaking: [
    change({
      severity: "non-breaking",
      kind: "operation-added",
      sdkPath: "sdk.pets.$petId.$delete",
      method: "DELETE",
      message: "the operation was added",
    }),
  ],
};

const empty: DiffReport = { breaking: [], nonBreaking: [] };

describe("Codegen [ Diff format ]", () => {
  it("should count each severity", () => {
    expect(summarizeDiff(report)).toBe("3 breaking changes, 1 non-breaking change");
    expect(summarizeDiff(empty)).toBe("0 breaking changes, 0 non-breaking changes");
  });

  it("should print text grouped by operation", () => {
    expect(formatDiffReport(report, "text")).toBe(
      [
        "3 breaking changes, 1 non-breaking change",
        "",
        "Breaking:",
        "  sdk.pets.$petId.$get (GET /pets/{petId})",
        "    - the operation was removed",
        "  sdk.pets.$post (POST /pets)",
        "    - payload field `age` was added and is required",
        "    - payload field `id` type changed from integer to string | null",
        "",
        "Non-breaking:",
        "  sdk.pets.$petId.$delete (DELETE /pets/{petId})",
        "    - the operation was added",
      ].join("\n"),
    );
    expect(formatDiffReport(empty, "text")).toBe("No API changes.");
  });

  it("should print only the sections that have changes", () => {
    expect(formatDiffReport({ breaking: [], nonBreaking: report.nonBreaking }, "text")).toBe(
      [
        "0 breaking changes, 1 non-breaking change",
        "",
        "Non-breaking:",
        "  sdk.pets.$petId.$delete (DELETE /pets/{petId})",
        "    - the operation was added",
      ].join("\n"),
    );
  });

  it("should print Markdown tables, escaping pipes in messages", () => {
    expect(formatDiffReport(report, "md")).toBe(
      [
        "## API changes",
        "",
        "**3 breaking changes, 1 non-breaking change**",
        "",
        "### Breaking",
        "",
        "| SDK path | Operation | Change |",
        "| --- | --- | --- |",
        "| `sdk.pets.$petId.$get` | `GET /pets/{petId}` | the operation was removed |",
        "| `sdk.pets.$post` | `POST /pets` | payload field `age` was added and is required |",
        "| `sdk.pets.$post` | `POST /pets` | payload field `id` type changed from integer to string \\| null |",
        "",
        "### Non-breaking",
        "",
        "| SDK path | Operation | Change |",
        "| --- | --- | --- |",
        "| `sdk.pets.$petId.$delete` | `DELETE /pets/{petId}` | the operation was added |",
      ].join("\n"),
    );
    expect(formatDiffReport(empty, "md")).toBe("## API changes\n\nNo changes.");
  });

  it("should print the report as JSON", () => {
    expect(JSON.parse(formatDiffReport(report, "json"))).toStrictEqual(report);
  });
});
