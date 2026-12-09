import { Slot } from "@radix-ui/react-slot";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";

/**
 * One primary action per view, in amber with dark text. Secondary for everything beside it, destructive only for
 * what cannot be undone, ghost for quiet actions in a row.
 */
const buttonVariants = cva(
  [
    "inline-flex cursor-pointer select-none items-center justify-center gap-1.5 whitespace-nowrap font-medium",
    "transition-[background-color,color,box-shadow,opacity] duration-150 active:translate-y-px",
    "disabled:pointer-events-none disabled:opacity-45 aria-busy:cursor-progress",
    "[&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-[15px]",
    "outline-none focus-visible:shadow-[0_0_0_2px_#141416,0_0_0_4px_rgba(251,198,70,.6)]",
  ],
  {
    variants: {
      variant: {
        default:
          "bg-[#fbc646] font-semibold text-[#1d1606] shadow-[inset_0_1px_0_rgba(255,255,255,.4),inset_0_-1px_0_rgba(0,0,0,.14),0_1px_2px_rgba(0,0,0,.4)] hover:bg-[#ffd264] active:bg-[#f0b830]",
        secondary:
          "bg-white/[0.06] text-zinc-200 shadow-[inset_0_0_0_1px_rgba(255,255,255,.075),inset_0_1px_0_rgba(255,255,255,.04)] hover:bg-white/[0.095] hover:text-zinc-50",
        destructive:
          "bg-[#d9363c] font-semibold text-white shadow-[inset_0_1px_0_rgba(255,255,255,.2),inset_0_-1px_0_rgba(0,0,0,.18),0_1px_2px_rgba(0,0,0,.4)] hover:bg-[#e5484d] active:bg-[#c92f35]",
        outline:
          "text-zinc-300 shadow-[inset_0_0_0_1px_rgba(255,255,255,.1)] hover:bg-white/[0.04] hover:text-zinc-100",
        ghost: "text-zinc-400 hover:bg-white/[0.055] hover:text-zinc-100",
        link: "text-[#fbc646] underline-offset-4 hover:underline active:translate-y-0",
      },
      size: {
        default: "h-8 rounded-[8px] px-3.5 text-[12.5px] has-[>svg]:pl-3",
        sm: "h-7 rounded-[7px] px-2.5 text-xs has-[>svg]:pl-2",
        lg: "h-9 rounded-[9px] px-4 text-[13px] has-[>svg]:pl-3.5",
        icon: "size-7 rounded-[7px]",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

type ButtonVariant = NonNullable<VariantProps<typeof buttonVariants>["variant"]>;

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return <Comp data-slot="button" className={cn(buttonVariants({ variant, size, className }))} {...props} />;
}

export { Button, buttonVariants };
export type { ButtonVariant };
