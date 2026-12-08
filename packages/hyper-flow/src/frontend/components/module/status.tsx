import type { CSSProperties, ReactNode } from "react";

import { getMethodColor } from "@/components/ui/method";
import { cn } from "@/lib/utils";

/**
 * The colors every module uses for state. Green is ok or live, blue is working, yellow is stale or paused, orange is
 * canceled, reconnecting or stopped, red is failed, violet is mocked, gray is idle or gone.
 */
export type Tone = "ok" | "err" | "info" | "warn" | "orange" | "violet" | "cyan" | "muted";

export const toneColors: Record<Tone, string> = {
  ok: "#4ade80",
  err: "#f87171",
  info: "#60a5fa",
  warn: "#facc15",
  orange: "#fb923c",
  violet: "#a78bfa",
  cyan: "#22d3ee",
  muted: "#74747c",
};

/** How a state is drawn: a dot, a pulsing dot (live), a spinner (working), a pause mark or a ring (gone). */
export type GlyphKind = "dot" | "live" | "spin" | "pause" | "hollow";

/** One state of the shared vocabulary, e.g. `{ tone: "info", kind: "spin", label: "In progress" }`. */
export type StatusLook = { tone: Tone; kind?: GlyphKind; label: string };

export const toneStyle = (tone: Tone) => ({ "--t": toneColors[tone] }) as CSSProperties;

const glyphClasses: Record<GlyphKind, string> = {
  dot: "size-2 rounded-full bg-(--t) shadow-[0_0_0_3px_color-mix(in_srgb,var(--t)_15%,transparent)]",
  live: "size-2 rounded-full bg-(--t) animate-hf-pulse",
  spin: "size-[11px] rounded-full border-[1.6px] border-[color-mix(in_srgb,var(--t)_22%,transparent)] border-t-(--t) animate-spin",
  pause: "h-[9px] w-2 rounded-[1.5px] bg-[linear-gradient(90deg,var(--t)_0_3px,transparent_3px_5px,var(--t)_5px)]",
  hollow: "size-2 rounded-full shadow-[inset_0_0_0_1.5px_var(--t)]",
};

export const StatusGlyph = ({ status, className }: { status: StatusLook; className?: string }) => {
  return (
    <span
      role="img"
      aria-label={status.label}
      title={status.label}
      style={toneStyle(status.tone)}
      className={cn("inline-block flex-none", glyphClasses[status.kind ?? "dot"], className)}
    />
  );
};

export const Pill = ({
  tone,
  dot,
  outline,
  className,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  outline?: boolean;
  className?: string;
  children: ReactNode;
}) => {
  return (
    <span
      style={tone ? toneStyle(tone) : undefined}
      className={cn(
        "inline-flex h-5 flex-none items-center gap-1.5 whitespace-nowrap rounded-[5px] px-[7px] text-[11px] font-medium leading-none",
        tone ? "bg-[color-mix(in_srgb,var(--t)_13%,transparent)] text-(--t)" : "bg-white/5 text-zinc-400",
        outline && "bg-transparent shadow-[inset_0_0_0_1px_rgba(255,255,255,.08)] text-zinc-400",
        className,
      )}
    >
      {dot && <span className="size-[5px] rounded-full bg-current" />}
      {children}
    </span>
  );
};

export const StatusPill = ({ status, children }: { status: StatusLook; children?: ReactNode }) => {
  return (
    <Pill tone={status.tone} dot>
      {children ?? status.label}
    </Pill>
  );
};

/** A method in its own color and a fixed width, so the endpoints next to it line up. */
export const MethodTag = ({ method, className }: { method: string; className?: string }) => {
  return (
    <span
      className={cn(
        "w-[52px] flex-none font-mono text-[10px] font-bold uppercase leading-none",
        getMethodColor(method).text,
        className,
      )}
    >
      {method}
    </span>
  );
};

/** A small outlined label next to a key, e.g. `SSR` or `submit`. */
export const Tag = ({ children, className }: { children: ReactNode; className?: string }) => {
  return (
    <span
      className={cn(
        "flex-none rounded px-[5px] py-[3px] text-[9.5px] font-semibold uppercase leading-none tracking-[.04em] text-zinc-500 shadow-[inset_0_0_0_1px_rgba(255,255,255,.08)]",
        className,
      )}
    >
      {children}
    </span>
  );
};

/** A dash for an empty cell. */
export const Dash = () => <span className="text-zinc-600">–</span>;
