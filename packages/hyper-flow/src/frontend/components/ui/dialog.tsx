"use client";

import * as DialogPrimitive from "@radix-ui/react-dialog";
import type { LucideIcon } from "lucide-react";
import { XIcon } from "lucide-react";
import * as React from "react";

import type { DialogSize, OverlayTone } from "@/components/ui/overlay.styles";
import {
  dialogClass,
  dialogSizes,
  focusRingClass,
  overlayClass,
  overlayToneStyle,
} from "@/components/ui/overlay.styles";
import { cn } from "@/lib/utils";

/*
 * Every dialog in HyperFlow has the same anatomy:
 *
 *   DialogContent  the raised card, `size` sm (a question), md (a form) or lg (a form with a list)
 *     DialogHeader   a toned glyph, the title and one or two lines on what happens
 *     DialogBody     the fields or the details, scrolls when the window is short
 *     DialogFooter   a quiet bar: a note on the left, Cancel and the action on the right
 */

export const dialogTitleClass = "text-[15px] leading-5 font-semibold tracking-[-0.006em] text-zinc-50";
export const dialogDescriptionClass = "text-[12.5px] leading-[1.55] text-zinc-400 text-pretty";

function Dialog({ ...props }: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

function DialogTrigger({ ...props }: React.ComponentProps<typeof DialogPrimitive.Trigger>) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />;
}

function DialogPortal({ ...props }: React.ComponentProps<typeof DialogPrimitive.Portal>) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />;
}

function DialogClose({ ...props }: React.ComponentProps<typeof DialogPrimitive.Close>) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />;
}

function DialogOverlay({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Overlay>) {
  return <DialogPrimitive.Overlay data-slot="dialog-overlay" className={cn(overlayClass, className)} {...props} />;
}

/** The round close button in the corner, shared by every dialog that can be dismissed. */
export const dialogCloseClass = cn(
  "absolute top-3.5 right-3.5 grid size-7 place-items-center rounded-[7px] text-zinc-500 transition-colors hover:bg-white/[0.06] hover:text-zinc-100",
  focusRingClass,
);

function DialogContent({
  className,
  children,
  size = "md",
  hideClose,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  /** sm for a question, md for a form, lg for a form with a list */
  size?: DialogSize;
  /** Hide the close button, for a dialog that must be answered */
  hideClose?: boolean;
}) {
  return (
    <DialogPortal>
      <DialogOverlay />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(dialogClass, dialogSizes[size], className)}
        {...props}
      >
        {children}
        {!hideClose && (
          <DialogPrimitive.Close className={dialogCloseClass}>
            <XIcon className="size-4" />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPortal>
  );
}

/** The icon of a dialog on a soft tile of its tone: amber for actions, red for what cannot be undone. */
function DialogGlyph({ icon: Icon, tone = "brand" }: { icon: LucideIcon; tone?: OverlayTone }) {
  return (
    <span
      aria-hidden
      style={overlayToneStyle(tone)}
      className="relative grid size-9 flex-none place-items-center rounded-[10px] bg-[color-mix(in_srgb,var(--t)_11%,transparent)] text-(--t) shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--t)_24%,transparent),0_0_22px_-6px_color-mix(in_srgb,var(--t)_45%,transparent)]"
    >
      <Icon className="size-[17px]" strokeWidth={2} />
    </span>
  );
}

function DialogHeader({
  className,
  icon,
  tone,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  /** A glyph left of the title */
  icon?: LucideIcon;
  tone?: OverlayTone;
}) {
  return (
    <div data-slot="dialog-header" className={cn("flex flex-none gap-3.5 pt-5 pr-14 pb-4 pl-5", className)} {...props}>
      {icon && <DialogGlyph icon={icon} tone={tone} />}
      <div className="flex min-w-0 flex-col gap-1.5 pt-px">{children}</div>
    </div>
  );
}

/** The content of a dialog. It scrolls on its own, so the header and the footer stay in view. */
function DialogBody({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-body"
      className={cn("flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 pt-1 pb-5", className)}
      {...props}
    />
  );
}

/** The bar under a dialog: `note` on the left, the buttons on the right with the action last. */
function DialogFooter({
  className,
  note,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  /** A short note on what the action does, e.g. that the server restarts */
  note?: React.ReactNode;
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "flex flex-none items-center gap-2 border-t border-white/[0.06] bg-black/[0.16] px-5 py-3",
        className,
      )}
      {...props}
    >
      {note && <div className="mr-auto min-w-0 truncate text-[11.5px] text-zinc-500">{note}</div>}
      <div className="ml-auto flex items-center gap-2">{children}</div>
    </div>
  );
}

function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return <DialogPrimitive.Title data-slot="dialog-title" className={cn(dialogTitleClass, className)} {...props} />;
}

function DialogDescription({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(dialogDescriptionClass, className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogGlyph,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
};
