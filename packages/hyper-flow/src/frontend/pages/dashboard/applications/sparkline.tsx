import { useId } from "react";

const WIDTH = 400;

/** Points of a series scaled into the box, top is the highest value. */
export const getLinePoints = (values: number[], height: number, max: number) => {
  const step = WIDTH / Math.max(values.length - 1, 1);
  return values.map((value, index) => [index * step, height - (value / max) * (height - 2) - 1] as const);
};

export const toPath = (points: readonly (readonly [number, number])[]) =>
  points.map(([x, y], index) => `${index ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

/** The app's requests over the last 5 minutes, as a line with a soft fill in its color. */
export const Sparkline = ({ values, color, height = 44 }: { values: number[]; color: string; height?: number }) => {
  // Ids from useId hold characters that url() references would need escaped
  const id = `spark${useId().replaceAll(/[^\w-]/g, "")}`;
  const max = Math.max(...values, 0);

  if (!max) {
    return (
      <svg width="100%" height={height} viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none" aria-hidden>
        <line
          x1="0"
          x2={WIDTH}
          y1={height - 1}
          y2={height - 1}
          stroke="rgba(255,255,255,.08)"
          strokeDasharray="2 3"
          vectorEffect="non-scaling-stroke"
        />
      </svg>
    );
  }

  const line = toPath(getLinePoints(values, height, max * 1.15));

  return (
    <svg
      width="100%"
      height={height}
      viewBox={`0 0 ${WIDTH} ${height}`}
      preserveAspectRatio="none"
      className="block"
      aria-hidden
    >
      <defs>
        <linearGradient id={id} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0" stopColor={color} stopOpacity=".22" />
          <stop offset="1" stopColor={color} stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={`${line}L${WIDTH} ${height}L0 ${height}Z`} fill={`url(#${id})`} />
      <path
        d={line}
        fill="none"
        stroke={color}
        strokeWidth="1.5"
        strokeLinejoin="round"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
};
