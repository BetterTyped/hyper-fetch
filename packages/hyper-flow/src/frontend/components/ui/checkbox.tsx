"use client";

import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { CheckIcon } from "lucide-react";
import * as React from "react";

import { cn } from "@/lib/utils";

function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer grid size-4 shrink-0 cursor-pointer place-items-center rounded-[4.5px] bg-black/25 shadow-[inset_0_0_0_1px_rgba(255,255,255,.16)] outline-none transition-[background-color,box-shadow] duration-150",
        "hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,.26)]",
        "data-[state=checked]:bg-[#fbc646] data-[state=checked]:text-[#1d1606] data-[state=checked]:shadow-none",
        "focus-visible:shadow-[0_0_0_2px_#141416,0_0_0_4px_rgba(251,198,70,.6)] disabled:cursor-not-allowed disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid place-items-center">
        <CheckIcon className="size-3" strokeWidth={3} />
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
