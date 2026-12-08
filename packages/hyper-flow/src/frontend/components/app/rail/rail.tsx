import type { LinkProps } from "@tanstack/react-router";
import { Link } from "@tanstack/react-router";
import type { LucideIcon } from "lucide-react";
import { Home } from "lucide-react";
import type { ReactNode } from "react";

import type { Tone } from "@/components/module/status";
import { toneStyle } from "@/components/module/status";

/**
 * The narrow navigation on the left of every screen: the home button, the pages, then whatever sits at the bottom.
 */
export const Rail = ({ children, footer }: { children: ReactNode; footer?: ReactNode }) => {
  return (
    <nav aria-label="Main" className="flex h-full flex-col items-center gap-0.5 pb-1 pt-0.5">
      <Link
        to="/"
        aria-label="Home"
        className="mb-3 grid size-[38px] place-items-center rounded-[10px] bg-amber-400 text-zinc-900 shadow-[0_4px_14px_-4px_rgba(251,198,70,.45)] transition-colors hover:bg-amber-300"
      >
        <Home className="size-[18px]" strokeWidth={2} />
      </Link>
      {children}
      <div className="flex-1" />
      {footer}
    </nav>
  );
};

const itemClass =
  "relative flex h-[52px] w-[54px] flex-col items-center justify-center gap-[5px] rounded-[10px] text-[10px] font-medium text-zinc-500 transition-colors hover:bg-white/[0.03] hover:text-zinc-300";

const Badge = ({ count, tone }: { count: number; tone: Tone }) => {
  return (
    <span
      style={toneStyle(tone)}
      className="absolute right-[7px] top-[5px] h-[15px] min-w-[15px] rounded-full bg-(--t) px-1 text-center text-[9.5px] font-semibold leading-[15px] text-zinc-900 shadow-[0_0_0_2px_#1c1c1d]"
    >
      {count > 99 ? "99+" : count}
    </span>
  );
};

export const RailLink = ({
  icon: Icon,
  label,
  badge,
  testId,
  ...link
}: {
  icon: LucideIcon;
  label: string;
  /** Live work on that page, e.g. requests in flight */
  badge?: { count: number; tone: Tone };
  testId?: string;
} & Pick<LinkProps, "to" | "params">) => {
  return (
    <Link
      {...link}
      data-testid={testId}
      className={itemClass}
      activeOptions={{ exact: true }}
      activeProps={{ className: "!bg-white/[0.07] !text-zinc-100", "aria-current": "page" }}
    >
      <Icon className="size-[18px]" />
      <span>{label}</span>
      {!!badge?.count && <Badge count={badge.count} tone={badge.tone} />}
    </Link>
  );
};

/** A rail item that opens a page outside the app, e.g. the docs. */
export const RailExternal = ({ icon: Icon, label, href }: { icon: LucideIcon; label: string; href: string }) => {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={itemClass}>
      <Icon className="size-[18px]" />
      <span>{label}</span>
    </a>
  );
};

export const RailSeparator = () => <div className="my-2 h-px w-[22px] bg-white/10" />;
