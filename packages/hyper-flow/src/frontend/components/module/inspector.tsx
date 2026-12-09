import type { LucideIcon } from "lucide-react";
import { ChevronRight, X } from "lucide-react";
import type { KeyboardEvent as ReactKeyboardEvent, ReactNode } from "react";
import { useEffect, useId, useRef, useState } from "react";

import type { StatusLook, Tone } from "./status";
import { StatusPill, toneStyle } from "./status";
import { JSONViewer } from "@/components/json-viewer/json-viewer";
import { ResizableSidebar } from "@/components/ui/resizable-sidebar";
import { cn } from "@/lib/utils";
import { useInspectorTabs } from "@/store/general/inspector-tabs.store";

/** The raised surface of the card, a step lighter than the list under it. The sticky header repeats it. */
const surface = "bg-[#1e1e20]";

/**
 * The details of the selected row, on a card that floats over the list from the right, so the list keeps its
 * size. Render it only while a row is selected. Drag its left edge to resize it, `Escape` closes it.
 */
export const Inspector = ({
  label,
  onClose,
  children,
}: {
  label: string;
  onClose?: () => void;
  children: ReactNode;
}) => {
  // Escape closes it wherever the focus is, unless something else used the key: a list, a dialog or a text field
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target instanceof HTMLElement ? event.target : null;
      const typing = !!target && (target.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName));
      const inLayer = !!target?.closest('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]');
      if (event.key !== "Escape" || event.defaultPrevented || typing || inLayer) {
        return;
      }
      onCloseRef.current?.();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, []);

  return (
    <ResizableSidebar
      as="aside"
      aria-label={label}
      defaultSize={{ width: "50%", height: "100%" }}
      minWidth="500px"
      className={cn(
        surface,
        "overflow-hidden border border-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,.045),-28px_0_56px_-28px_rgba(0,0,0,.75)]",
      )}
    >
      <div className="@container/inspector min-h-0 flex-1 overflow-y-auto">{children}</div>
    </ResizableSidebar>
  );
};

export const InspectorHeader = ({
  title,
  status,
  statusLabel,
  meta = [],
  actions,
  tabs,
  onClose,
}: {
  title: ReactNode;
  status?: StatusLook;
  /** Replaces the status label, e.g. "Failed · 500" */
  statusLabel?: ReactNode;
  /** Short facts after the status, e.g. the adapter and the duration */
  meta?: ReactNode[];
  /** Buttons, see `InspectorAction` */
  actions?: ReactNode;
  /** The tabs of the inspector, from `useInspectorTab`. They stay in view under the title while the panel scrolls. */
  tabs?: InspectorTabsState<string>;
  onClose: () => void;
}) => {
  const facts = meta.filter((item) => item !== null && item !== undefined && item !== false && item !== "");
  return (
    <div className={cn(surface, "sticky top-0 z-[2] border-b border-white/[0.06] px-5 pt-4", tabs ? "pb-0" : "pb-3.5")}>
      <div className="flex min-w-0 items-center gap-3">
        <div className="flex min-w-0 flex-1 items-center gap-2.5 text-base font-semibold text-zinc-100">{title}</div>
        {actions && <div className="flex flex-none items-center gap-1">{actions}</div>}
        <button
          type="button"
          aria-label="Close"
          title="Close · esc"
          onClick={onClose}
          className="-mr-1.5 grid size-7 flex-none place-items-center rounded-[7px] text-zinc-500 transition-colors hover:bg-white/[0.055] hover:text-zinc-100"
        >
          <X className="size-[15px]" />
        </button>
      </div>
      {(status || facts.length > 0) && (
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-zinc-500">
          {status && <StatusPill status={status}>{statusLabel}</StatusPill>}
          {facts.map((fact, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <span key={index} className="flex items-center gap-2">
              {(index > 0 || status) && <span className="text-zinc-600">·</span>}
              {fact}
            </span>
          ))}
        </div>
      )}
      {tabs && <InspectorTabList tabs={tabs} />}
    </div>
  );
};

/* -------------------------------------------------------------------------------------------------
 * Tabs
 * -----------------------------------------------------------------------------------------------*/

export type InspectorTab<T extends string> = {
  id: T;
  label: string;
  /** A number after the label, e.g. how many headers there are. `0` shows nothing, like a missing count. */
  count?: number;
  /** Left out when the row has nothing for it, e.g. a message without extra data */
  hidden?: boolean;
};

export type InspectorTabsState<T extends string> = {
  tabs: InspectorTab<T>[];
  active: T;
  // Method syntax, so the tabs of one inspector fit where any tabs are taken
  select(tab: T): void;
  /** Ties the tabs to their panel for screen readers */
  baseId: string;
};

/**
 * The tabs of one kind of inspector. The tab picked last is remembered for its `scope`, so the next row opens on it.
 * When a row has no such tab, the first one shows, and the remembered tab comes back on the next row that has it.
 */
export const useInspectorTab = <T extends string>(scope: string, tabs: InspectorTab<T>[]): InspectorTabsState<T> => {
  const baseId = useId();
  const remembered = useInspectorTabs((state) => state.tabs[scope]);
  const remember = useInspectorTabs((state) => state.remember);
  const visible = tabs.filter((tab) => !tab.hidden);
  const active = (visible.find((tab) => tab.id === remembered) ?? visible[0]).id;
  return { tabs: visible, active, select: (tab) => remember(scope, tab), baseId };
};

const InspectorTabList = ({ tabs: { tabs, active, select, baseId } }: { tabs: InspectorTabsState<string> }) => {
  const listRef = useRef<HTMLDivElement>(null);

  // Arrow keys move between tabs, as in any tab list
  const onKeyDown = (event: ReactKeyboardEvent) => {
    const index = tabs.findIndex((tab) => tab.id === active);
    const next = { ArrowRight: index + 1, ArrowLeft: index - 1, Home: 0, End: tabs.length - 1 }[event.key];
    if (next === undefined) {
      return;
    }
    event.preventDefault();
    const tab = tabs[(next + tabs.length) % tabs.length];
    select(tab.id);
    listRef.current?.querySelector<HTMLElement>(`[data-tab="${tab.id}"]`)?.focus();
  };

  return (
    <div
      ref={listRef}
      role="tablist"
      aria-label="Details"
      onKeyDown={onKeyDown}
      className="-mx-1 mt-2.5 flex gap-1 overflow-x-auto [scrollbar-width:none]"
    >
      {tabs.map((tab) => {
        const selected = tab.id === active;
        return (
          <button
            key={tab.id}
            type="button"
            role="tab"
            data-tab={tab.id}
            id={`${baseId}-tab-${tab.id}`}
            aria-selected={selected}
            aria-controls={`${baseId}-panel`}
            tabIndex={selected ? 0 : -1}
            onClick={() => select(tab.id)}
            className={cn(
              "relative flex h-9 flex-none items-center gap-1.5 rounded-t-[6px] px-2.5 text-[12px] font-medium outline-none transition-colors",
              "focus-visible:bg-white/[0.05] focus-visible:text-zinc-100",
              "after:absolute after:inset-x-2 after:bottom-0 after:h-[2px] after:rounded-full after:transition-colors",
              selected
                ? "text-zinc-100 after:bg-[#fbc646]"
                : "text-zinc-500 after:bg-transparent hover:text-zinc-200 hover:after:bg-white/10",
            )}
          >
            {tab.label}
            {!!tab.count && (
              <span className={cn("text-[11px] tabular-nums", selected ? "text-zinc-400" : "text-zinc-600")}>
                {tab.count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
};

/** The content of the active tab. Pass every panel; only the active one renders. */
export const InspectorTabPanels = <T extends string>({
  tabs,
  panels,
}: {
  tabs: InspectorTabsState<T>;
  panels: Partial<Record<T, ReactNode>>;
}) => {
  return (
    <div
      role="tabpanel"
      id={`${tabs.baseId}-panel`}
      aria-labelledby={`${tabs.baseId}-tab-${tabs.active}`}
      data-testid="inspector-panel"
    >
      {panels[tabs.active]}
    </div>
  );
};

/** A tab with one block of content, e.g. a response, padded like the sections */
export const InspectorPane = ({ children, className }: { children: ReactNode; className?: string }) => {
  return <div className={cn("flex flex-col gap-3 px-5 py-5", className)}>{children}</div>;
};

/** Data as JSON in a framed card, or a note when there is none */
export const InspectorData = ({
  data,
  label,
  empty,
  onChange,
}: {
  data: unknown;
  /** Names the region for screen readers, e.g. "Response" */
  label: string;
  /** Shown when there is no data at all */
  empty?: ReactNode;
  /** Makes the values editable */
  onChange?: Parameters<typeof JSONViewer>[0]["onChange"];
}) => {
  if ((data === undefined || data === null) && empty) {
    return empty;
  }
  return (
    <div role="region" aria-label={label}>
      <CodeCard>
        <JSONViewer data={data} onChange={onChange} />
      </CodeCard>
    </div>
  );
};

/** A muted line for a tab or section that has nothing to show */
export const InspectorNote = ({ title, children }: { title: string; children: ReactNode }) => (
  <p className="text-[12.5px] text-zinc-500">
    <b className="font-medium text-zinc-300">{title}</b> · {children}
  </p>
);

export const InspectorAction = ({
  icon: Icon,
  label,
  onClick,
  danger,
  disabled,
}: {
  icon: LucideIcon;
  label: string;
  onClick: () => void;
  danger?: boolean;
  disabled?: boolean;
}) => {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onClick={onClick}
      disabled={disabled}
      className={cn(
        "inline-flex h-7 min-w-7 items-center justify-center gap-1.5 whitespace-nowrap rounded-[7px] px-1.5 text-[11.5px] font-medium text-zinc-400 transition-colors hover:bg-white/[0.06] hover:text-zinc-100 disabled:pointer-events-none disabled:opacity-40 @[720px]/inspector:bg-white/[0.04] @[720px]/inspector:px-2 @[720px]/inspector:shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]",
        danger && "hover:text-red-400",
      )}
    >
      <Icon className="size-[14px]" />
      <span className="hidden @[720px]/inspector:inline">{label}</span>
    </button>
  );
};

/** A part of the inspector that folds away. */
export const InspectorSection = ({
  title,
  count,
  defaultOpen = true,
  aside,
  children,
}: {
  title: string;
  count?: number;
  defaultOpen?: boolean;
  /** Small actions on the right of the title, e.g. copy */
  aside?: ReactNode;
  children: ReactNode;
}) => {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <section className="border-b border-white/[0.055]">
      <div className="flex h-11 items-center pr-4">
        <button
          type="button"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          className="flex h-full flex-1 items-center gap-2 pl-5 text-left text-xs font-semibold text-zinc-400 transition-colors hover:text-zinc-200"
        >
          <ChevronRight className={cn("size-[13px] text-zinc-600 transition-transform", open && "rotate-90")} />
          {title}
          {count !== undefined && <span className="text-[11px] font-medium text-zinc-600">{count}</span>}
        </button>
        {aside}
      </div>
      {open && <div className="px-5 pb-5">{children}</div>}
    </section>
  );
};

/**
 * Labels with their values. When there is room, two short pairs share a row; a `wide` pair, such as a long key, always
 * takes a row of its own.
 */
export const KeyValues = ({ items }: { items: [label: string, value: ReactNode, options?: { wide?: boolean }][] }) => {
  return (
    <div className="@container/kv">
      <dl className="grid grid-cols-[104px_minmax(0,1fr)] gap-x-3 gap-y-2 text-[12.5px] @[500px]/kv:grid-cols-[104px_minmax(0,1fr)_104px_minmax(0,1fr)] @[500px]/kv:gap-x-5">
        {items.map(([label, value, options]) => (
          <div key={label} className="contents">
            <dt className={cn("text-zinc-500", options?.wide && "@[500px]/kv:col-start-1")}>{label}</dt>
            <dd className={cn("min-w-0 truncate text-zinc-100", options?.wide && "@[500px]/kv:col-span-3")}>{value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};

/** A framed block for JSON and other code. */
export const CodeCard = ({ children, className }: { children: ReactNode; className?: string }) => {
  return (
    <div
      className={cn(
        "overflow-auto rounded-[10px] bg-[#131314] py-2.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,.05)]",
        className,
      )}
    >
      {children}
    </div>
  );
};

/** A highlighted note at the top of the inspector, e.g. why a request failed. */
export const Callout = ({
  icon: Icon,
  tone,
  title,
  children,
}: {
  icon: LucideIcon;
  tone: Tone;
  title: ReactNode;
  children?: ReactNode;
}) => {
  return (
    <div
      style={toneStyle(tone)}
      className="flex items-start gap-2.5 rounded-[9px] bg-[color-mix(in_srgb,var(--t)_9%,transparent)] px-3 py-2.5 text-[12.5px] text-zinc-100 shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--t)_22%,transparent)]"
    >
      <Icon className="mt-px size-[15px] flex-none text-(--t)" />
      <div className="min-w-0">
        {title}
        {children && <small className="mt-0.5 block text-[11.5px] text-zinc-400">{children}</small>}
      </div>
    </div>
  );
};

export const InspectorEmpty = ({
  icon: Icon,
  title = "Nothing selected",
  description,
}: {
  icon: LucideIcon;
  title?: string;
  description: string;
}) => {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-1.5 px-6 text-center text-[12.5px] text-zinc-500">
      <Icon className="mb-1 size-[22px] text-zinc-600" />
      <b className="font-medium text-zinc-300">{title}</b>
      <p>{description}</p>
    </div>
  );
};
