import { useMemo } from "react";
import { ResponsiveContainer, Treemap } from "recharts";

import { MethodTag } from "@/components/module/status";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { formatSize } from "@/utils/size.utils";

/**
 * The fill of a tile by its share of the whole cache: the bigger the share, the deeper the blue, so the endpoints
 * that hold most of the data stand out.
 */
export const getDistributionFillColor = (cacheSize: number, totalCacheSize: number) => {
  // More than a half of the cache
  if (cacheSize > totalCacheSize / 2) {
    return "#2563eb";
  }
  // More than a quarter
  if (cacheSize > totalCacheSize / 4) {
    return "#3b6fd8";
  }
  // More than a sixth
  if (cacheSize > totalCacheSize / 6) {
    return "#4b7cc4";
  }
  return "#3f5675";
};

type ChartCacheData = {
  name: string;
  endpoint: string;
  method: string;
  totalSize: number;
  totalEntries: number;
};

/** Gap between the tiles, in px */
const GAP = 3;

export const ChartCache = ({
  data,
  totalSize,
  className,
}: {
  data: ChartCacheData[];
  totalSize: number;
  className?: string;
}) => {
  const chartData = useMemo(
    () =>
      data.map((item) => ({
        ...item,
        fill: getDistributionFillColor(item.totalSize, totalSize),
      })),
    [data, totalSize],
  );

  const nameKey: keyof ChartCacheData = "name";
  const dataKey: keyof ChartCacheData = "totalSize";

  return (
    <TooltipProvider delayDuration={0}>
      <ResponsiveContainer className={cn("h-full w-full", className)}>
        <Treemap
          width={400}
          height={200}
          data={chartData}
          nameKey={nameKey}
          dataKey={dataKey}
          aspectRatio={4 / 3}
          animationDuration={0}
          isAnimationActive={false}
          content={
            <Tile
              depth={0}
              x={0}
              y={0}
              width={0}
              height={0}
              // Empty props - recharts fills them in for every tile
              name=""
              fill=""
              totalSize={0}
              totalEntries={0}
              endpoint=""
              method=""
            />
          }
        />
      </ResponsiveContainer>
    </TooltipProvider>
  );
};

/** Cuts the text to what fits in `width` px of 11px monospace, ending it with an ellipsis. */
const fitText = (text: string, width: number) => {
  const fits = Math.floor(width / 6.6);
  return text.length > fits ? `${text.slice(0, Math.max(fits - 1, 1))}…` : text;
};

function Tile(
  props: {
    depth: number;
    x: number;
    y: number;
    width: number;
    height: number;
    fill: string;
  } & ChartCacheData,
) {
  const { depth, x, y, width, height, fill, totalSize, totalEntries, method, endpoint } = props;

  // Recharts also draws the root node, it spans the whole chart behind the tiles
  if (depth === 0) {
    return <rect x={x} y={y} width={width} height={height} fill="transparent" />;
  }

  const inner = { x: x + GAP / 2, y: y + GAP / 2, width: Math.max(width - GAP, 0), height: Math.max(height - GAP, 0) };
  const labeled = inner.width > 64 && inner.height > 40;

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <g data-tile={endpoint}>
          <rect {...inner} rx={6} ry={6} style={{ fill }} className="transition-opacity hover:opacity-90" />
          {labeled && (
            <>
              <text
                x={inner.x + 10}
                y={inner.y + 18}
                fill="rgba(255,255,255,.72)"
                fontSize={11}
                fontFamily="ui-monospace, SFMono-Regular, Menlo, monospace"
              >
                {fitText(`${method} ${endpoint}`, inner.width - 20)}
              </text>
              <text x={inner.x + 10} y={inner.y + 36} fill="#fff" fontSize={13} fontWeight={600}>
                {formatSize(totalSize)}
              </text>
            </>
          )}
        </g>
      </TooltipTrigger>
      <TooltipContent className="flex min-w-[190px] flex-col gap-2 border border-white/[0.08] bg-zinc-900/95 p-2.5 text-[11.5px] backdrop-blur">
        <span className="flex min-w-0 items-center gap-2">
          <MethodTag method={method} />
          <span className="truncate font-mono text-xs text-zinc-100">{endpoint}</span>
        </span>
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">
          <dt className="text-zinc-500">Cache size</dt>
          <dd className="text-right font-medium tabular-nums text-zinc-100">{formatSize(totalSize)}</dd>
          <dt className="text-zinc-500">Entries</dt>
          <dd className="text-right font-medium tabular-nums text-zinc-100">{totalEntries}</dd>
        </dl>
      </TooltipContent>
    </Tooltip>
  );
}
