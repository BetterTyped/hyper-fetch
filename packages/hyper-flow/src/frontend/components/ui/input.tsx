import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * The well every text field sits in: darker than the surface, a hairline that lights up amber on focus and red when
 * the value is wrong. Textarea and the adorned fields share it.
 */
export const fieldClass = cn(
  "w-full min-w-0 rounded-[8px] bg-black/25 text-[13px] text-zinc-100 outline-none transition-[box-shadow,background-color] duration-150",
  "shadow-[inset_0_0_0_1px_rgba(255,255,255,.085)] placeholder:text-zinc-600 selection:bg-[#fbc646]/30",
  "hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,.14)]",
  "focus-visible:bg-black/35 focus-visible:shadow-[inset_0_0_0_1px_rgba(251,198,70,.65),0_0_0_3px_rgba(251,198,70,.13)]",
  "aria-invalid:shadow-[inset_0_0_0_1px_rgba(248,113,113,.7)] aria-invalid:focus-visible:shadow-[inset_0_0_0_1px_rgba(248,113,113,.8),0_0_0_3px_rgba(248,113,113,.14)]",
  "disabled:cursor-not-allowed disabled:opacity-50",
);

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        fieldClass,
        "flex h-9 px-3 tabular-nums [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none",
        className,
      )}
      {...props}
    />
  );
}

export { Input };
