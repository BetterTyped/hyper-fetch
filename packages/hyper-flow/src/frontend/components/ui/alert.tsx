import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";

/** A toned note inside a page or a dialog, the same look as the inspector's callouts. */
const alertVariants = cva(
  [
    "relative grid w-full grid-cols-[0_1fr] items-start gap-y-1 rounded-[10px] px-3.5 py-3 text-[12.5px] text-zinc-200",
    "has-[>svg]:grid-cols-[15px_1fr] has-[>svg]:gap-x-2.5 [&>svg]:mt-[1.5px] [&>svg]:size-[15px] [&>svg]:text-(--t)",
    "bg-[color-mix(in_srgb,var(--t)_8%,transparent)] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--t)_20%,transparent)]",
  ],
  {
    variants: {
      variant: {
        default: "[--t:#a1a1aa]",
        info: "[--t:#60a5fa]",
        warning: "[--t:#facc15]",
        destructive: "[--t:#f87171]",
        success: "[--t:#4ade80]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Alert({ className, variant, ...props }: React.ComponentProps<"div"> & VariantProps<typeof alertVariants>) {
  return (
    <div
      data-slot="alert"
      // Only a failure interrupts a screen reader, the other notes are read in place
      role={variant === "destructive" ? "alert" : "note"}
      className={cn(alertVariants({ variant }), className)}
      {...props}
    />
  );
}

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-title"
      className={cn("col-start-2 text-[12.5px] leading-[18px] font-medium text-zinc-50", className)}
      {...props}
    />
  );
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="alert-description"
      className={cn(
        "col-start-2 grid justify-items-start gap-2 text-[12px] leading-[1.55] text-zinc-400 [&_p]:leading-relaxed",
        className,
      )}
      {...props}
    />
  );
}

export { Alert, AlertTitle, AlertDescription };
