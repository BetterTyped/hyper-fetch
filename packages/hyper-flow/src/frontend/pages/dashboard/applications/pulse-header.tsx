import { Plus } from "lucide-react";

import { PLUGIN_DOCS_URL, openExternal } from "./pulse.utils";
import { ListSearch } from "@/components/module/module";

/** The title with how many apps are live, the app search and the way to connect another app. */
export const PulseHeader = ({
  live,
  offline,
  search,
  onSearch,
}: {
  live: number;
  offline: number;
  search: string;
  onSearch: (value: string) => void;
}) => {
  const total = live + offline;

  return (
    <header className="flex h-14 flex-none items-center gap-3 border-b border-white/[0.055] pl-[18px] pr-4">
      <h1 className="text-sm font-semibold tracking-[-0.01em] text-zinc-100">Applications</h1>
      <span className="text-xs text-zinc-500">
        {total
          ? [`${live} live`, offline ? `${offline} offline` : ""].filter(Boolean).join(" · ")
          : "None connected yet"}
      </span>
      <div className="ml-auto flex min-w-0 items-center justify-end gap-2">
        {!!total && <ListSearch label="Search apps" placeholder="Search apps" value={search} onChange={onSearch} />}
        <button
          type="button"
          onClick={() => openExternal(PLUGIN_DOCS_URL)}
          className="inline-flex h-[30px] flex-none items-center gap-[7px] whitespace-nowrap rounded-lg bg-white/[0.045] px-[11px] text-xs font-medium text-zinc-400 shadow-[inset_0_0_0_1px_rgba(255,255,255,.055)] outline-none transition-colors hover:bg-white/[0.07] hover:text-zinc-100 focus-visible:shadow-[inset_0_0_0_1px_rgba(251,198,70,.5)]"
        >
          <Plus className="size-3.5" />
          Connect app
        </button>
      </div>
    </header>
  );
};
