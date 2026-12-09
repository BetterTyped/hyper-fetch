import { screen, within } from "@testing-library/react";

/** A panel of the Stats page, found by its title. */
export const getPanel = (title: string) => within(screen.getByRole("region", { name: title }));

/** The value and the note under a headline number, e.g. `getKpi("Requests")` in the strip labelled `Totals`. */
export const getKpi = (label: string, strip = "Totals") => {
  const term = within(screen.getByLabelText(strip)).getByText(label, { selector: "dt" });
  const value = term.nextElementSibling;
  return {
    value: value?.textContent ?? null,
    note: value?.nextElementSibling?.textContent ?? null,
  };
};

/** Text of every body row of the table inside a panel, cells joined with " | ". */
export const getTableRows = (panel: ReturnType<typeof getPanel>, name?: string) => {
  const table = name ? panel.queryByRole("table", { name }) : panel.queryByRole("table");
  if (!table) {
    return [];
  }
  return within(table)
    .getAllByRole("row")
    .filter((row) => row.closest("tbody"))
    .map((row) =>
      within(row)
        .getAllByRole("cell")
        .map((cell) => cell.textContent?.replaceAll(/\s+/g, " ").trim() ?? "")
        .join(" | "),
    );
};

/** The first `count` cells of each row. */
export const getColumns = (rows: string[], count: number) => rows.map((row) => row.split(" | ").slice(0, count));

/** Parses "12ms", "12 ms", "1.2s" or "1.2 s" into milliseconds. */
export const parseTime = (text: string | null | undefined) => {
  const match = /([\d.]+)\s*(ms|s|m)\b/.exec(text ?? "");
  if (!match) {
    return Number.NaN;
  }
  const value = parseFloat(match[1]);
  if (match[2] === "s") {
    return value * 1000;
  }
  if (match[2] === "m") {
    return value * 60_000;
  }
  return value;
};
