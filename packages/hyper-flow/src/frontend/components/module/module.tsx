import type { LucideIcon } from "lucide-react";
import { ChartColumn, Search } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";

import type { Tone } from "./status";
import { toneStyle } from "./status";
import { cn } from "@/lib/utils";

/* -------------------------------------------------------------------------------------------------
 * Page
 * -----------------------------------------------------------------------------------------------*/

/**
 * One module page (Network, Sockets, Cache, Queues, DB): a header, then a navigator, the list and the inspector.
 */
export const ModulePage = ({ children, testId }: { children: ReactNode; testId?: string }) => {
  return (
    <div data-testid={testId} className="flex h-full min-h-0 w-full flex-col">
      {children}
    </div>
  );
};

export const ModuleHeader = ({
  icon: Icon,
  title,
  children,
  aside,
}: {
  icon: LucideIcon;
  title: string;
  /** View tabs, shown right after the title */
  children?: ReactNode;
  /** Numbers for the whole module, on the right */
  aside?: ReactNode;
}) => {
  return (
    <header className="flex h-[54px] flex-none items-center gap-3 border-b border-white/[0.055] pl-4 pr-2">
      <span className="grid size-7 flex-none place-items-center rounded-lg bg-white/5 text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.05)]">
        <Icon className="size-[15px]" />
      </span>
      <h1 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">{title}</h1>
      {children}
      {aside && <div className="ml-auto flex min-w-0 items-center">{aside}</div>}
    </header>
  );
};

export type ModuleView<T extends string> = { value: T; label: string; count?: number };

export const ModuleViews = <T extends string>({
  views,
  value,
  onChange,
}: {
  views: ModuleView<T>[];
  value: T;
  onChange: (value: T) => void;
}) => {
  return (
    <div
      role="tablist"
      aria-label="Views"
      className="relative ml-0.5 flex gap-0.5 pl-2.5 before:absolute before:inset-y-1.5 before:left-0 before:w-px before:bg-white/10"
    >
      {views.map((view) => (
        <button
          key={view.value}
          type="button"
          role="tab"
          aria-selected={view.value === value}
          onClick={() => onChange(view.value)}
          className={cn(
            "flex h-7 items-center gap-[7px] rounded-[7px] px-2.5 text-[12.5px] font-medium text-zinc-500 transition-colors hover:text-zinc-300",
            view.value === value && "bg-white/[0.06] text-zinc-100 hover:text-zinc-100",
          )}
        >
          {view.label}
          {view.count !== undefined && (
            <span className={cn("text-[11px] tabular-nums text-zinc-600", view.value === value && "text-zinc-500")}>
              {view.count}
            </span>
          )}
        </button>
      ))}
    </div>
  );
};

export type KpiItem = { label: string; value: ReactNode; unit?: string; tone?: Tone };

/** The module's numbers in the header, right aligned and split by thin rules. */
export const Kpis = ({ items }: { items: KpiItem[] }) => {
  return (
    <dl className="flex items-center">
      {items.map((item, index) => (
        <div
          key={item.label}
          className={cn(
            "relative flex flex-col-reverse items-end px-3.5 leading-[1.2]",
            index > 0 && "before:absolute before:inset-y-[3px] before:left-0 before:w-px before:bg-white/10",
          )}
        >
          <dt className="text-[10.5px] text-zinc-500">{item.label}</dt>
          <dd
            style={item.tone ? toneStyle(item.tone) : undefined}
            className={cn(
              "text-sm font-semibold tabular-nums tracking-[-0.01em] text-zinc-100",
              item.tone && "text-(--t)",
            )}
          >
            {item.value}
            {item.unit && <small className="ml-0.5 text-[11px] font-medium text-zinc-500">{item.unit}</small>}
          </dd>
        </div>
      ))}
    </dl>
  );
};

/** Navigator on the left, the list in the middle and the inspector on the right. */
export const ModuleBody = ({
  navigator,
  inspector,
  children,
}: {
  navigator?: ReactNode;
  inspector?: ReactNode;
  children: ReactNode;
}) => {
  return (
    <div className="flex min-h-0 flex-1">
      {navigator}
      {/* The inspector floats over the list, so opening it or resizing it never changes the list's size */}
      <div className="relative flex min-h-0 min-w-0 flex-1">
        <section className="flex min-h-0 min-w-0 flex-1 flex-col">{children}</section>
        {inspector}
      </div>
    </div>
  );
};

/**
 * The numbers of a module in place of its list, picked with `NavigatorStats`. It scrolls on its own and lays its
 * panels out by the room it has, like the Stats page.
 */
export const ModuleStats = ({ label, children }: { label: string; children: ReactNode }) => {
  return (
    <div role="region" aria-label={label} className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container/stats mx-auto w-full max-w-[1480px] px-4 pb-6 pt-4">{children}</div>
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Navigator
 * -----------------------------------------------------------------------------------------------*/

export const Navigator = ({ label, children }: { label: string; children: ReactNode }) => {
  return (
    <nav
      aria-label={label}
      className="flex w-[216px] flex-none flex-col overflow-y-auto border-r border-white/[0.055] px-2 pb-4 pt-2"
    >
      {children}
    </nav>
  );
};

export const NavigatorSection = ({
  title,
  count,
  children,
}: {
  title: string;
  count?: number;
  children: ReactNode;
}) => {
  return (
    <div role="group" aria-label={title}>
      <div className="flex justify-between px-2 pb-1.5 pt-3 text-[11px] font-medium text-zinc-500">
        <span>{title}</span>
        {count !== undefined && <span className="tabular-nums">{count}</span>}
      </div>
      <div className="flex flex-col gap-px">{children}</div>
    </div>
  );
};

/** The navigator item that swaps the list for the module's numbers. */
export const NavigatorStats = ({
  active,
  onClick,
  description,
}: {
  active: boolean;
  onClick: () => void;
  description?: ReactNode;
}) => {
  return (
    <NavigatorItem
      active={active}
      onClick={onClick}
      icon={<ChartColumn className="size-3.5" />}
      label="Stats"
      description={description}
      testId="module-stats-nav"
    />
  );
};

export const NavigatorItem = ({
  active,
  onClick,
  icon,
  label,
  description,
  count,
  mono,
  testId,
}: {
  active: boolean;
  onClick: () => void;
  /** An icon or a status glyph */
  icon?: ReactNode;
  label: ReactNode;
  /** A second line, e.g. the adapter of a connection */
  description?: ReactNode;
  count?: number;
  /** For keys and endpoints */
  mono?: boolean;
  testId?: string;
}) => {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex w-full min-w-0 items-center gap-[9px] rounded-[7px] px-2 text-left text-[12.5px] text-zinc-400 transition-colors hover:bg-white/[0.028] hover:text-zinc-100",
        description ? "h-11" : "h-[30px]",
        active && "bg-white/[0.065] text-zinc-100 hover:bg-white/[0.065]",
      )}
    >
      {icon && <span className="flex w-4 flex-none items-center justify-center text-zinc-500">{icon}</span>}
      <span className="flex min-w-0 flex-col leading-tight">
        <span className={cn("truncate", mono && "font-mono text-[11.5px]")}>{label}</span>
        {description && <small className="truncate text-[11px] text-zinc-500">{description}</small>}
      </span>
      {count !== undefined && <span className="ml-auto text-[11px] tabular-nums text-zinc-600">{count}</span>}
    </button>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Toolbar
 * -----------------------------------------------------------------------------------------------*/

export const ListToolbar = ({ children, actions }: { children: ReactNode; actions?: ReactNode }) => {
  return (
    <div className="@container/toolbar flex h-11 flex-none items-center gap-2.5 border-b border-white/[0.055] pl-3.5 pr-2.5">
      {children}
      {actions && <div className="ml-auto flex items-center gap-0.5">{actions}</div>}
    </div>
  );
};

/** Search for the list. `/` focuses it from anywhere on the page, `Escape` leaves it. */
export const ListSearch = ({
  label,
  placeholder,
  value,
  onChange,
}: {
  /** Accessible name, e.g. "Search requests" */
  label: string;
  placeholder: string;
  value: string;
  onChange: (value: string) => void;
}) => {
  const ref = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = !!target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      if (event.key === "/" && !typing && !event.metaKey && !event.ctrlKey) {
        event.preventDefault();
        ref.current?.focus();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <label className="flex h-7 w-full max-w-[300px] min-w-[160px] flex-1 items-center gap-2 rounded-[7px] bg-white/[0.035] pl-[9px] pr-1.5 text-zinc-500 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)] transition-shadow focus-within:shadow-[inset_0_0_0_1px_rgba(251,198,70,.5),0_0_0_3px_rgba(251,198,70,.08)]">
      <Search className="size-3.5 flex-none" />
      <input
        ref={ref}
        type="search"
        aria-label={label}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.currentTarget.blur();
          }
        }}
        className="min-w-0 flex-1 bg-transparent text-[12.5px] text-zinc-100 outline-none placeholder:text-zinc-500 [&::-webkit-search-cancel-button]:hidden"
      />
      {!value && (
        <kbd className="rounded bg-white/[0.055] px-[5px] py-[3px] font-mono text-[10.5px] leading-none text-zinc-500">
          /
        </kbd>
      )}
    </label>
  );
};

export type FilterOption<T> = { value: T; label: string; tone?: Tone; count?: number };

/** Quick filters with counts. Each button is named by its label alone, so its count can change freely. */
export const FilterSegments = <T,>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: FilterOption<T>[];
  value: T;
  onChange: (value: T) => void;
}) => {
  return (
    <div role="group" aria-label={label} className="flex min-w-0 items-center gap-px overflow-x-auto">
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.label}
            type="button"
            aria-pressed={active}
            aria-label={option.label}
            title={option.label}
            onClick={() => onChange(option.value)}
            className={cn(
              "flex h-[26px] flex-none items-center gap-1.5 whitespace-nowrap rounded-md px-[9px] text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-300",
              active && "bg-white/[0.065] text-zinc-100 hover:text-zinc-100",
            )}
          >
            {option.tone && (
              <span style={toneStyle(option.tone)} className="size-1.5 rounded-full bg-(--t)" aria-hidden />
            )}
            {/* A narrow list keeps the dot and the count, the name stays in aria-label and title */}
            <span className={cn(option.tone && "@max-[720px]/toolbar:hidden")}>{option.label}</span>
            {option.count !== undefined && (
              <span className={cn("text-[10.5px] tabular-nums text-zinc-600", active && "text-zinc-500")}>
                {option.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

/** A square icon button for toolbars and the inspector. */
export const IconAction = ({
  label,
  icon: Icon,
  onClick,
  active,
  danger,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
  active?: boolean;
  danger?: boolean;
}) => {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      className={cn(
        "grid size-7 flex-none place-items-center rounded-[7px] text-zinc-500 transition-colors hover:bg-white/[0.055] hover:text-zinc-100",
        active && "text-amber-300",
        danger && "hover:text-red-400",
      )}
    >
      <Icon className="size-[15px]" />
    </button>
  );
};

/** What the list shows when it has nothing, or nothing that matches. */
export const ListEmpty = ({
  icon: Icon,
  title,
  description,
  children,
}: {
  icon: LucideIcon;
  title: string;
  description: string;
  children?: ReactNode;
}) => {
  return (
    <div className="flex flex-1 flex-col items-center justify-center gap-1.5 px-5 py-16 text-center text-[12.5px] text-zinc-500">
      <span className="mb-2 grid size-10 place-items-center rounded-xl bg-white/[0.04] text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.05)]">
        <Icon className="size-[18px]" />
      </span>
      <b className="text-[13px] font-medium text-zinc-300">{title}</b>
      <p className="max-w-[320px]">{description}</p>
      {children && <div className="mt-3">{children}</div>}
    </div>
  );
};
