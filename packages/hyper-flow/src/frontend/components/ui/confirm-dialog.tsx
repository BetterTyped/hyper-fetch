import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogBody,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { OverlayTone } from "@/components/ui/overlay.styles";
import { cn } from "@/lib/utils";

/**
 * Asks before an action. The button names the action ("Remove", not "Continue"), the subject shows what it acts on,
 * and a destructive action is red from the glyph to the button. Escape or Cancel keeps everything as it was.
 */
export const ConfirmDialog = ({
  open,
  onOpenChange,
  icon,
  tone = "brand",
  destructive,
  title,
  description,
  children,
  confirmLabel,
  cancelLabel = "Cancel",
  note,
  onConfirm,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  icon: LucideIcon;
  /** The glyph's color; a destructive dialog is always red */
  tone?: OverlayTone;
  /** For what cannot be undone: a red glyph and a red action */
  destructive?: boolean;
  title: string;
  description: ReactNode;
  /** What the action acts on, usually a `ConfirmSubject` */
  children?: ReactNode;
  /** A verb: Remove, Invalidate, Restart */
  confirmLabel: string;
  cancelLabel?: string;
  /** A short note in the footer, left of the buttons */
  note?: ReactNode;
  onConfirm: () => void;
}) => {
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent size="sm">
        <AlertDialogHeader icon={icon} tone={destructive ? "danger" : tone} className={cn(!children && "pb-5")}>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        {children && <AlertDialogBody>{children}</AlertDialogBody>}
        <AlertDialogFooter note={note}>
          <AlertDialogCancel>{cancelLabel}</AlertDialogCancel>
          <AlertDialogAction variant={destructive ? "destructive" : "default"} onClick={onConfirm}>
            {confirmLabel}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};

/** The thing a dialog acts on, in a sunken well: a cache key, an app name. `meta` sits on the right. */
export const ConfirmSubject = ({
  icon: Icon,
  mono,
  meta,
  children,
}: {
  icon?: LucideIcon;
  /** Set it for keys and paths */
  mono?: boolean;
  meta?: ReactNode;
  children: ReactNode;
}) => {
  return (
    <div className="flex min-w-0 items-center gap-2.5 rounded-[9px] bg-black/25 px-3 py-2.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)]">
      {Icon && <Icon aria-hidden className="size-[15px] flex-none text-zinc-500" />}
      <span
        className={cn(
          "min-w-0 flex-1 truncate text-zinc-100",
          mono ? "font-mono text-[12px]" : "text-[13px] font-medium",
        )}
      >
        {children}
      </span>
      {meta && <span className="flex-none text-[11.5px] tabular-nums text-zinc-500">{meta}</span>}
    </div>
  );
};
