import { Plus } from "lucide-react";

import { PLUGIN_DOCS_URL, openExternal } from "./pulse.utils";
import { cn } from "@/lib/utils";

/** Fills the empty half of the last row of cards, or the row itself when no app is live. */
export const ConnectGhost = ({ wide }: { wide?: boolean }) => {
  return (
    <button
      type="button"
      onClick={() => openExternal(PLUGIN_DOCS_URL)}
      className={cn(
        "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-white/[0.1] text-zinc-500 outline-none transition-colors hover:border-white/[0.18] hover:text-zinc-300 focus-visible:border-amber-300/50",
        // Only fills the second column, so it is not drawn when the cards stack in one
        wide ? "col-span-full min-h-[150px]" : "min-h-[220px] max-lg:hidden",
      )}
    >
      <span className="grid size-[34px] place-items-center rounded-[10px] bg-white/[0.04]">
        <Plus className="size-4" />
      </span>
      <b className="text-[13px] font-medium">{wide ? "No app is live" : "Connect another app"}</b>
      <span className="text-[11.5px] text-zinc-600">
        {wide
          ? "Start one of your apps, or add the devtools plugin to another client"
          : "Add the devtools plugin to any client"}
      </span>
    </button>
  );
};
