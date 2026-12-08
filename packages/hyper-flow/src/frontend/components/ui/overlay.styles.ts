import type { CSSProperties } from "react";

/**
 * The look of everything that floats over the app: dialogs, menus, tooltips and notifications. One surface, one
 * hairline, one shadow scale, so every layer reads as part of the same app.
 */

/** The dimmed, softly blurred page behind a dialog. */
export const overlayClass =
  "fixed inset-0 z-50 bg-[rgba(6,6,8,.64)] backdrop-blur-[3px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 duration-200";

/** A raised surface: a step lighter than the inspector, with a hairline and a top highlight. */
export const raisedSurfaceClass =
  "bg-[#1b1b1e] text-zinc-200 shadow-[0_0_0_1px_rgba(255,255,255,.075),inset_0_1px_0_rgba(255,255,255,.05),0_24px_64px_-16px_rgba(0,0,0,.75),0_8px_24px_-12px_rgba(0,0,0,.6)]";

/** A dialog in the middle of the window: it rises a little and fades in. */
export const dialogClass = `${raisedSurfaceClass} fixed top-1/2 left-1/2 z-50 flex max-h-[min(760px,calc(100vh-48px))] w-[calc(100%-32px)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-[14px] outline-none duration-200 ease-out data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-[0.97] data-[state=open]:zoom-in-[0.97] data-[state=open]:slide-in-from-bottom-2 data-[state=closed]:slide-out-to-bottom-1`;

/** How wide a dialog is: a question, a form, or a form with a list. */
export const dialogSizes = {
  sm: "max-w-[420px]",
  md: "max-w-[520px]",
  lg: "max-w-[640px]",
} as const;

export type DialogSize = keyof typeof dialogSizes;

/** A menu or a popover, anchored to what opened it. */
export const floatingClass = `${raisedSurfaceClass} z-50 rounded-[10px] data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-[0.97] data-[state=open]:zoom-in-[0.97] data-[side=bottom]:slide-in-from-top-1 data-[side=left]:slide-in-from-right-1 data-[side=right]:slide-in-from-left-1 data-[side=top]:slide-in-from-bottom-1 duration-150`;

/** The amber ring every focusable part of a layer shows when it is reached by keyboard. */
export const focusRingClass = "outline-none focus-visible:shadow-[0_0_0_2px_rgba(251,198,70,.55)]";

/** What a dialog is about: the color of its glyph and of the notes inside it. */
export type OverlayTone = "brand" | "danger" | "warn" | "info" | "ok";

export const overlayToneColors: Record<OverlayTone, string> = {
  brand: "#fbc646",
  danger: "#f87171",
  warn: "#facc15",
  info: "#60a5fa",
  ok: "#4ade80",
};

export const overlayToneStyle = (tone: OverlayTone) => ({ "--t": overlayToneColors[tone] }) as CSSProperties;
