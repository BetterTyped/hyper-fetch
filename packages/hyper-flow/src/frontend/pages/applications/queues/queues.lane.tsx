import type { QueueDataType, RequestInstance } from "@hyper-fetch/core";

import type { QueueRequestState } from "./queues.utils";
import { countRequestStates, getRequestStates } from "./queues.utils";
import { Dash, toneColors, toneStyle } from "@/components/module/status";
import { cn } from "@/lib/utils";

const blockClasses: Record<QueueRequestState, string> = {
  running: "bg-[color-mix(in_srgb,var(--t)_70%,transparent)]",
  waiting: "shadow-[inset_0_0_0_1px_rgba(255,255,255,.16)]",
  paused:
    "bg-[color-mix(in_srgb,var(--t)_10%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--t)_60%,transparent)]",
};

const blockTones = { running: "info", waiting: "muted", paused: "orange" } as const;

/** One block for each request in the queue, in the order they are sent */
export const QueueLane = ({
  queue,
  max = 4,
  big,
}: {
  queue: QueueDataType<RequestInstance>;
  max?: number;
  big?: boolean;
}) => {
  const requests = getRequestStates(queue);
  const label = `${requests.length} in queue`;
  return (
    <span role="img" aria-label={label} title={label} className="flex flex-none items-center gap-[3px]">
      {requests.slice(0, max).map(({ item, state }) => (
        <i
          key={item.requestId}
          style={toneStyle(blockTones[state])}
          className={cn(
            "block",
            big ? "h-[22px] w-[30px] rounded-[5px]" : "h-3 w-[14px] rounded-[3px]",
            blockClasses[state],
          )}
        />
      ))}
      {requests.length > max && <span className="ml-1 text-[11px] text-zinc-500">+{requests.length - max}</span>}
    </span>
  );
};

/** What the requests of the queue do, e.g. "1 running · 2 waiting" */
export const QueueSummary = ({ queue }: { queue: QueueDataType<RequestInstance> }) => {
  const counts = countRequestStates(queue);
  const parts = [
    counts.running > 0 && { text: `${counts.running} running`, color: toneColors.info },
    counts.waiting > 0 && { text: `${counts.waiting} waiting` },
    counts.paused > 0 && { text: `${counts.paused} paused`, color: toneColors.orange },
  ].filter((part) => !!part);

  if (parts.length === 0) {
    return <Dash />;
  }
  return (
    <span className="truncate text-xs text-zinc-500">
      {parts.map((part, index) => (
        <span key={part.text}>
          {index > 0 && <span className="text-zinc-600"> · </span>}
          <span style={part.color ? { color: part.color } : undefined}>{part.text}</span>
        </span>
      ))}
    </span>
  );
};
