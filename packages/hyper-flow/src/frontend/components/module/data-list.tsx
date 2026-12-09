import { ChevronDown, ChevronUp } from "lucide-react";
import type { CSSProperties, KeyboardEvent, ReactNode } from "react";
import { memo, useCallback, useMemo, useRef } from "react";

import { cn } from "@/lib/utils";

export type SortOrder = "asc" | "desc";

export type DataListColumn<T> = {
  id: string;
  header: ReactNode;
  /** A grid track, e.g. `72px` or `minmax(220px,1fr)` */
  width: string;
  align?: "right";
  cell: (row: T) => ReactNode;
  /** Clicking the header sorts by this column */
  sortable?: boolean;
};

export type DataListSort = { column: string; order: SortOrder } | null;

type RowProps<T> = {
  row: T;
  rowKey: string;
  columns: DataListColumn<T>[];
  template: CSSProperties;
  selected: boolean;
  dimmed: boolean;
  onSelect: (key: string) => void;
};

/** Memoized, so a new item or a new selection re-renders only the rows it touches. */
const DataListRow = memo(<T,>({ row, rowKey, columns, template, selected, dimmed, onSelect }: RowProps<T>) => {
  return (
    <div
      role="row"
      data-key={rowKey}
      aria-selected={selected}
      onClick={() => onSelect(rowKey)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          onSelect(rowKey);
        }
      }}
      style={template}
      className={cn(
        "mb-px grid h-9 cursor-pointer items-center gap-x-3.5 rounded-[7px] px-4 text-[12.5px] text-zinc-100 transition-colors hover:bg-white/[0.028]",
        selected && "bg-amber-300/[0.07] shadow-[inset_0_0_0_1px_rgba(251,198,70,.3)] hover:bg-amber-300/[0.07]",
        dimmed && "opacity-55",
      )}
    >
      {columns.map((column) => (
        <div
          key={column.id}
          role="gridcell"
          className={cn(
            "flex min-w-0 items-center overflow-hidden whitespace-nowrap",
            column.align === "right" && "justify-end text-right",
          )}
        >
          {column.cell(row)}
        </div>
      ))}
    </div>
  );
}) as <T>(props: RowProps<T>) => ReactNode;

/**
 * The list of a module: a sticky header, rounded rows and one selected row. `↑` `↓` move the selection while the list
 * has focus, `Escape` clears it.
 */
export const DataList = <T,>({
  label,
  rows,
  columns,
  getKey,
  selectedKey,
  onSelect,
  sort,
  onSort,
  isDimmed,
  testId,
}: {
  label: string;
  rows: T[];
  columns: DataListColumn<T>[];
  getKey: (row: T) => string;
  selectedKey: string | null;
  onSelect: (key: string | null) => void;
  sort?: DataListSort;
  onSort?: (sort: DataListSort) => void;
  /** Rows drawn faded, e.g. removed requests */
  isDimmed?: (row: T) => boolean;
  testId?: string;
}) => {
  const ref = useRef<HTMLDivElement>(null);
  const template = useMemo(() => ({ gridTemplateColumns: columns.map((column) => column.width).join(" ") }), [columns]);

  // Rows get a stable callback, so selecting one doesn't re-render the others
  const onSelectRef = useRef(onSelect);
  onSelectRef.current = onSelect;
  const select = useCallback((key: string) => onSelectRef.current(key), []);

  const moveSelection = (step: number) => {
    if (rows.length === 0) {
      return;
    }
    const index = rows.findIndex((row) => getKey(row) === selectedKey);
    const first = step > 0 ? 0 : rows.length - 1;
    const next = index === -1 ? first : Math.min(rows.length - 1, Math.max(0, index + step));
    const key = getKey(rows[next]);
    onSelect(key);
    requestAnimationFrame(() => {
      ref.current?.querySelector(`[data-key="${CSS.escape(key)}"]`)?.scrollIntoView({ block: "nearest" });
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      moveSelection(event.key === "ArrowDown" ? 1 : -1);
    }
    if (event.key === "Escape" && selectedKey) {
      // Handled here, so the inspector does not close a second time
      event.preventDefault();
      onSelect(null);
    }
  };

  const onHeaderClick = (column: DataListColumn<T>) => {
    if (!onSort) {
      return;
    }
    // Ascending, descending, then back to the list's own order
    if (sort?.column !== column.id) {
      onSort({ column: column.id, order: "asc" });
    } else if (sort.order === "asc") {
      onSort({ column: column.id, order: "desc" });
    } else {
      onSort(null);
    }
  };

  return (
    <div
      ref={ref}
      role="grid"
      aria-label={label}
      data-testid={testId}
      tabIndex={0}
      onKeyDown={onKeyDown}
      className="min-h-0 flex-1 overflow-auto px-2 pb-4 outline-none"
    >
      <div role="rowgroup" className="sticky top-0 z-[3] -mx-2 mb-1 bg-sidebar px-2">
        <div
          role="row"
          style={template}
          className="grid h-8 items-center gap-x-3.5 border-b border-white/[0.055] px-4 text-[11.5px] font-medium text-zinc-500"
        >
          {columns.map((column) => {
            const sorted = sort?.column === column.id ? sort.order : null;
            const ariaSort = sorted === "asc" ? "ascending" : "descending";
            return (
              <div
                key={column.id}
                role="columnheader"
                aria-sort={sorted ? ariaSort : undefined}
                className={cn("flex min-w-0 items-center", column.align === "right" && "justify-end")}
              >
                {column.sortable && onSort ? (
                  <button
                    type="button"
                    onClick={() => onHeaderClick(column)}
                    className={cn(
                      "inline-flex items-center gap-[3px] truncate transition-colors hover:text-zinc-300",
                      sorted && "text-zinc-300",
                    )}
                  >
                    {column.header}
                    {sorted === "asc" && <ChevronUp className="size-3" />}
                    {sorted === "desc" && <ChevronDown className="size-3" />}
                  </button>
                ) : (
                  <span className="truncate">{column.header}</span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      <div role="rowgroup">
        {rows.map((row) => {
          const key = getKey(row);
          return (
            <DataListRow
              key={key}
              row={row}
              rowKey={key}
              columns={columns}
              template={template}
              selected={key === selectedKey}
              dimmed={!!isDimmed?.(row)}
              onSelect={select}
            />
          );
        })}
      </div>
    </div>
  );
};
