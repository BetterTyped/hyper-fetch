import { AdapterPill, AppTitle, EnvironmentPill } from "./app-card";
import { AppMenu } from "./app-menu";
import { formatCount } from "./pulse.utils";
import type { AppPulse } from "./use-pulse";
import { AppAvatar } from "@/components/app/app-avatar";
import { StatusGlyph } from "@/components/module/status";
import type { Application } from "@/store/applications/apps.store";

/** Known apps that are not connected now. Their pages still show what they sent before they went offline. */
export const OfflineList = ({
  applications,
  pulses,
  onOpen,
}: {
  applications: Application[];
  pulses: Record<string, AppPulse>;
  onOpen: (name: string) => void;
}) => {
  return (
    <section aria-labelledby="offline-apps" className="flex flex-col gap-2">
      <h2
        id="offline-apps"
        className="flex items-center gap-2 text-[11px] font-semibold tracking-[.02em] text-zinc-500"
      >
        Offline <span className="font-mono font-medium text-zinc-600">{applications.length}</span>
      </h2>
      <ul className="flex flex-col overflow-hidden rounded-xl border border-white/[0.055] bg-[#1b1b1d]">
        {applications.map((application) => {
          const requests = pulses[application.name]?.requests ?? 0;
          return (
            // The title link opens the app from the keyboard, the whole row opens it for the mouse
            // oxlint-disable-next-line jsx-a11y/click-events-have-key-events
            <li
              key={application.name}
              data-testid={`application-link-card-${application.name}`}
              aria-label={application.name}
              onClick={() => onOpen(application.name)}
              className="flex min-w-0 cursor-pointer items-center gap-3 border-t border-white/[0.055] py-2.5 pl-3.5 pr-2.5 transition-colors [--avatar-ring:#1b1b1d] first:border-t-0 hover:bg-white/[0.025] hover:[--avatar-ring:#202022]"
            >
              <AppAvatar name={application.name} live={false} size={26} />
              <AppTitle name={application.name} className="text-[13px] font-medium text-zinc-400" />
              <EnvironmentPill application={application} />
              <AdapterPill adapterName={application.adapterName} />
              <span className="min-w-0 truncate font-mono text-[11.5px] text-zinc-600">{application.url}</span>
              <span className="ml-auto flex flex-none items-center gap-3 text-[11.5px] text-zinc-500">
                {!!requests && <span className="tabular-nums">{formatCount(requests)} requests this session</span>}
                <span className="flex items-center gap-2">
                  <StatusGlyph
                    status={{
                      tone: "muted",
                      kind: "hollow",
                      label: "Disconnected",
                    }}
                  />
                  Offline
                </span>
              </span>
              <AppMenu name={application.name} />
            </li>
          );
        })}
      </ul>
    </section>
  );
};
