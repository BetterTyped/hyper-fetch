import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import type { ReactNode } from "react";

import { AppMenu } from "./app-menu";
import { ModuleChips } from "./module-chips";
import { formatCount, formatDuration, formatPercent } from "./pulse.utils";
import { Sparkline } from "./sparkline";
import type { AppPulse } from "./use-pulse";
import { AppAvatar } from "@/components/app/app-avatar";
import { Pill, StatusGlyph } from "@/components/module/status";
import { AdapterIcon } from "@/components/ui/adapter-icon";
import { cn } from "@/lib/utils";
import type { Application } from "@/store/applications/apps.store";

/** The environment, shown only when it tells more than the name. */
export const EnvironmentPill = ({ application }: { application: Application }) => {
  if (!application.environment || application.environment === application.name) {
    return null;
  }
  return (
    <span data-testid={`application-environment-${application.name}`} className="flex">
      <Pill outline>{application.environment}</Pill>
    </span>
  );
};

export const AdapterPill = ({ adapterName }: { adapterName: string }) => {
  return (
    <Pill>
      <AdapterIcon name={adapterName} className="size-3 text-zinc-500" />
      {adapterName}
    </Pill>
  );
};

/** The app's name, which is also the keyboard way to open it. */
export const AppTitle = ({ name, className }: { name: string; className?: string }) => {
  return (
    <h3 className={cn("min-w-0 truncate", className)}>
      <Link
        to="/applications/$applicationName/network"
        params={{ applicationName: name }}
        onClick={(event) => event.stopPropagation()}
        className="rounded-[4px] outline-none focus-visible:shadow-[0_0_0_2px_rgba(251,198,70,.55)]"
      >
        {name}
      </Link>
    </h3>
  );
};

const Metric = ({ label, children, error }: { label: string; children: ReactNode; error?: boolean }) => {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <dt className="text-[11px] text-zinc-500">{label}</dt>
      <dd
        className={cn(
          "truncate text-[15px] font-semibold leading-tight tracking-[-0.02em] tabular-nums text-zinc-100",
          error && "text-red-400",
        )}
      >
        {children}
      </dd>
    </div>
  );
};

const Unit = ({ children }: { children: ReactNode }) => (
  <small className="ml-1 text-[11.5px] font-medium tracking-normal text-zinc-500">{children}</small>
);

/** A connected app: who it is, its traffic of the last 5 minutes, its numbers and a link into each module. */
export const AppCard = ({
  application,
  pulse,
  color,
  onOpen,
}: {
  application: Application;
  pulse: AppPulse;
  color: string;
  onOpen: () => void;
}) => {
  const { name } = application;
  const median = pulse.median === null ? null : formatDuration(pulse.median);

  return (
    // The title link opens the app from the keyboard, the whole card opens it for the mouse
    // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
    <article
      data-testid={`application-link-card-${name}`}
      aria-label={name}
      onClick={onOpen}
      className="group flex min-w-0 cursor-pointer flex-col gap-3 rounded-xl border border-white/[0.055] bg-[#1b1b1d] px-4 pb-3.5 pt-4 transition-colors [--avatar-ring:#1b1b1d] hover:border-white/[0.11] hover:bg-[#1d1d1f] hover:[--avatar-ring:#1d1d1f]"
    >
      <div className="flex items-center gap-3">
        <AppAvatar name={name} live />
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 items-center gap-2">
            <AppTitle name={name} className="text-[15px] font-semibold tracking-[-0.015em] text-zinc-100" />
            <EnvironmentPill application={application} />
            <AdapterPill adapterName={application.adapterName} />
          </div>
          <div className="mt-0.5 truncate font-mono text-[11.5px] text-zinc-500">{application.url}</div>
        </div>
        <div className="flex flex-none items-center gap-2 text-[11.5px] text-zinc-400">
          <StatusGlyph status={{ tone: "ok", kind: "live", label: "Connected" }} className="size-1.5" />
          <span>Live</span>
          <ArrowRight
            aria-hidden
            className="size-[15px] text-zinc-500 opacity-0 transition-opacity group-hover:opacity-100"
          />
        </div>
        <AppMenu name={name} className="-mr-1.5" />
      </div>

      <Sparkline values={pulse.buckets} color={color} />

      <dl className="grid grid-cols-4 gap-2">
        <Metric label="Requests">{formatCount(pulse.requests)}</Metric>
        <Metric label="Per minute">{pulse.perMinute}</Metric>
        <Metric label="Failed" error={!!pulse.failed}>
          {pulse.failed}
          <Unit>· {formatPercent(pulse.failed, pulse.requests)}</Unit>
        </Metric>
        <Metric label="Median">
          {median ? median.value : "–"}
          {median && <Unit>{median.unit}</Unit>}
        </Metric>
      </dl>

      <div className="border-t border-white/[0.055] pt-3">
        <ModuleChips applicationName={name} summaries={pulse.modules} />
      </div>
    </article>
  );
};
