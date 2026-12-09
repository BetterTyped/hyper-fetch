import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { useId } from "react";

import { cn } from "@/lib/utils";

/*
 * Settings pages share one layout: groups stacked down the page, each with its title and a short intro on the left and
 * its rows on the right. Narrow windows put the intro above the rows.
 */

/** The scrolling body of a settings page, as wide as the other pages. */
export const SettingsBody = ({ children }: { children: ReactNode }) => {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="@container/settings mx-auto flex w-full max-w-[1480px] flex-col px-6 pb-10">{children}</div>
    </div>
  );
};

export const SettingsGroup = ({
  title,
  description,
  action,
  children,
}: {
  title: string;
  description?: ReactNode;
  /** A button under the intro, e.g. to add an item to the group */
  action?: ReactNode;
  children: ReactNode;
}) => {
  const id = useId();
  return (
    <section
      aria-labelledby={id}
      className="grid gap-4 border-b border-white/[0.05] py-7 last:border-b-0 @[900px]/settings:grid-cols-[minmax(240px,320px)_minmax(0,1fr)] @[900px]/settings:gap-12"
    >
      <header className="flex flex-col items-start gap-1.5 @[900px]/settings:pt-1">
        <h2 id={id} className="text-[13px] font-semibold tracking-[-0.005em] text-zinc-100">
          {title}
        </h2>
        {description && <p className="max-w-[360px] text-[12px] leading-[1.6] text-zinc-500">{description}</p>}
        {action && <div className="mt-2.5">{action}</div>}
      </header>
      <div className="flex min-w-0 flex-col gap-3">{children}</div>
    </section>
  );
};

/** A framed list of rows, split by hairlines. */
export const SettingsCard = ({ children }: { children: ReactNode }) => {
  return (
    <div className="divide-y divide-white/[0.05] overflow-hidden rounded-xl bg-white/[0.018] shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)]">
      {children}
    </div>
  );
};

/** One setting: a glyph, what it is and what it does, then its value or control on the right. */
export const SettingsRow = ({
  icon: Icon,
  label,
  description,
  htmlFor,
  children,
}: {
  icon?: LucideIcon;
  label: ReactNode;
  description?: ReactNode;
  /** The control the label names */
  htmlFor?: string;
  children?: ReactNode;
}) => {
  const Label = htmlFor ? "label" : "div";
  return (
    <div className="flex min-h-[60px] flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3">
      {Icon && (
        <span className="grid size-8 flex-none place-items-center rounded-lg bg-white/[0.04] text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.05)]">
          <Icon className="size-[15px]" />
        </span>
      )}
      <div className="flex min-w-[180px] flex-1 flex-col gap-0.5">
        <Label htmlFor={htmlFor} className="text-[12.5px] font-medium text-zinc-200">
          {label}
        </Label>
        {description && <div className="text-[11.5px] leading-snug text-zinc-500">{description}</div>}
      </div>
      {children && <div className="flex min-w-0 flex-none items-center gap-2">{children}</div>}
    </div>
  );
};

/** A setting's value as text, mono for urls and numbers. */
export const SettingsValue = ({
  children,
  mono,
  muted,
  className,
}: {
  children: ReactNode;
  mono?: boolean;
  muted?: boolean;
  className?: string;
}) => {
  return (
    <span
      className={cn(
        "max-w-[420px] truncate text-[12.5px] text-zinc-200",
        mono && "font-mono text-[12px]",
        muted && "text-zinc-500",
        className,
      )}
    >
      {children}
    </span>
  );
};
