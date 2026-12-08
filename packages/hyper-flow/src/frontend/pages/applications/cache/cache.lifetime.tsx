import type { CacheRow } from "./cache.utils";
import { cacheStateLook, formatSpan, getCacheState, getLifetime, useTick } from "./cache.utils";
import { StatusGlyph, toneColors } from "@/components/module/status";

/** The state of an entry right now. Re-renders every second, because entries go stale on their own. */
export const useCacheState = (row: Pick<CacheRow, "data" | "mocked">) => {
  useTick();
  return getCacheState(row, Date.now());
};

export const CacheStateGlyph = ({ row }: { row: CacheRow }) => {
  const state = useCacheState(row);
  return <StatusGlyph status={cacheStateLook[state]} />;
};

/** How much of the fresh time is left, then how much of the stale time before the app removes the entry */
export const LifetimeCell = ({ row }: { row: CacheRow }) => {
  useTick();
  const now = Date.now();
  const life = getLifetime(row.data, now);

  let width = 100;
  let color = toneColors.ok;
  let text = "Always fresh";
  if (!life.isStale && Number.isFinite(life.staleTime)) {
    width = life.staleTime > 0 ? ((life.staleAt - now) / life.staleTime) * 100 : 0;
    text = `Fresh · ${formatSpan(life.staleAt - now, Math.ceil)}`;
  }
  if (life.isStale) {
    color = toneColors.warn;
    const staleFor = life.removeAt - life.staleAt;
    width = Number.isFinite(staleFor) && staleFor > 0 ? ((life.removeAt - now) / staleFor) * 100 : 100;
    text = `Stale · ${formatSpan(now - life.staleAt)}`;
  }

  return (
    <span className="flex items-center justify-end gap-2">
      <span className="flex h-1 w-11 flex-none overflow-hidden rounded-sm bg-white/[0.07]" aria-hidden>
        <i className="block h-full" style={{ width: `${Math.min(100, Math.max(4, width))}%`, background: color }} />
      </span>
      <span className="min-w-[72px] text-right text-xs tabular-nums text-zinc-400">{text}</span>
    </span>
  );
};

/**
 * The whole life of the entry on one track: fresh, then stale until it is removed, with a mark for now.
 */
export const LifetimeCard = ({ row }: { row: CacheRow }) => {
  useTick();
  const now = Date.now();
  const life = getLifetime(row.data, now);

  // A track needs an end, so a time that never comes is drawn a little past now
  const freshTime = Number.isFinite(life.staleTime) ? life.staleTime : Math.max(life.age * 1.25, 1000);
  const keptTime = Number.isFinite(life.cacheTime) ? Math.max(life.cacheTime, freshTime) : freshTime * 1.25;
  const span = Math.max(keptTime, life.age + 1000);
  const fresh = (freshTime / span) * 100;
  const stale = ((keptTime - freshTime) / span) * 100;
  const position = Math.min(99, (life.age / span) * 100);

  const legend = [
    { label: "Updated", value: `${formatSpan(life.age)} ago` },
    life.isStale
      ? { label: "Stale for", value: formatSpan(now - life.staleAt), color: toneColors.warn }
      : {
          label: "Stale in",
          value: Number.isFinite(life.staleAt) ? formatSpan(life.staleAt - now, Math.ceil) : "never",
          color: toneColors.ok,
        },
    {
      label: "Removed in",
      value: Number.isFinite(life.removeAt) ? formatSpan(Math.max(0, life.removeAt - now), Math.ceil) : "never",
      color: `color-mix(in srgb, ${toneColors.warn} 60%, transparent)`,
    },
  ];

  return (
    <div className="rounded-[10px] bg-white/[0.025] p-3.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,.05)]">
      <div className="relative h-4" aria-hidden>
        <div className="absolute inset-x-0 top-1.5 flex h-1 overflow-hidden rounded-sm bg-white/5">
          <i
            className="block h-full"
            style={{ width: `${fresh}%`, background: `color-mix(in srgb, ${toneColors.ok} 70%, transparent)` }}
          />
          <i
            className="block h-full"
            style={{ width: `${stale}%`, background: `color-mix(in srgb, ${toneColors.warn} 45%, transparent)` }}
          />
        </div>
        <span
          className="absolute top-px h-3.5 w-0.5 rounded-[1px] bg-zinc-100 shadow-[0_0_0_2px_#1a1a1b]"
          style={{ left: `${position}%` }}
        />
      </div>
      <dl className="mt-3 grid grid-cols-3 gap-2">
        {legend.map((item) => (
          <div key={item.label} className="flex flex-col gap-0.5 text-[11.5px] text-zinc-500">
            <dt className="flex items-center">
              {item.color && (
                <i className="mr-1.5 inline-block size-[7px] rounded-sm" style={{ background: item.color }} />
              )}
              {item.label}
            </dt>
            <dd className="text-[12.5px] font-medium tabular-nums text-zinc-100">{item.value}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
};
