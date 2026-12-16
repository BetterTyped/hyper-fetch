import type { DiffChange, DiffFormat, DiffReport } from "./diff.types";

const plural = (count: number, word: string) => `${count} ${word} change${count === 1 ? "" : "s"}`;

/** The summary line: `2 breaking changes, 1 non-breaking change` */
export const summarizeDiff = ({ breaking, nonBreaking }: DiffReport) => {
  return `${plural(breaking.length, "breaking")}, ${plural(nonBreaking.length, "non-breaking")}`;
};

/** Changes grouped by operation, in the order the operations first appear */
const groupByOperation = (changes: DiffChange[]) => {
  const groups = new Map<string, DiffChange[]>();
  changes.forEach((change) => groups.set(change.sdkPath, [...(groups.get(change.sdkPath) ?? []), change]));
  return [...groups.values()];
};

/** Changes as indented lines, grouped by operation: the SDK path, then one line per change */
export const formatDiffChanges = (changes: DiffChange[]): string => {
  return groupByOperation(changes)
    .flatMap((group) => [
      `  ${group[0]!.sdkPath} (${group[0]!.method} ${group[0]!.path})`,
      ...group.map((change) => `    - ${change.message}`),
    ])
    .join("\n");
};

const formatTextSection = (title: string, changes: DiffChange[]) => {
  if (changes.length === 0) {
    return [];
  }
  return ["", `${title}:`, formatDiffChanges(changes)];
};

/** A table cell: a pipe would end the cell and a line break the row */
const cell = (text: string) => text.replaceAll("|", String.raw`\|`).replaceAll("\n", " ");

const formatMarkdownSection = (title: string, changes: DiffChange[]) => {
  if (changes.length === 0) {
    return [];
  }
  return [
    "",
    `### ${title}`,
    "",
    "| SDK path | Operation | Change |",
    "| --- | --- | --- |",
    ...changes.map(
      (change) => `| \`${change.sdkPath}\` | \`${change.method} ${change.path}\` | ${cell(change.message)} |`,
    ),
  ];
};

/**
 * Prints a diff report. `text` is for the terminal, `md` for a pull request comment or a job summary, and `json` is
 * the report itself for scripts.
 */
export const formatDiffReport = (report: DiffReport, format: DiffFormat): string => {
  if (format === "json") {
    return JSON.stringify(report, null, 2);
  }
  const empty = report.breaking.length === 0 && report.nonBreaking.length === 0;

  if (format === "md") {
    return [
      "## API changes",
      "",
      empty ? "No changes." : `**${summarizeDiff(report)}**`,
      ...formatMarkdownSection("Breaking", report.breaking),
      ...formatMarkdownSection("Non-breaking", report.nonBreaking),
    ].join("\n");
  }

  if (empty) {
    return "No API changes.";
  }
  return [
    summarizeDiff(report),
    ...formatTextSection("Breaking", report.breaking),
    ...formatTextSection("Non-breaking", report.nonBreaking),
  ].join("\n");
};
