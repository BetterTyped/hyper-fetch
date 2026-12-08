"use client";

import { useTheme } from "next-themes";
import type { ToasterProps } from "sonner";
import { Toaster as Sonner } from "sonner";

/** Notifications on the same raised surface as dialogs and menus, with the primary action in amber. */
const Toaster = ({ toastOptions, ...props }: ToasterProps) => {
  const { theme = "system" } = useTheme();

  return (
    <Sonner
      theme={theme as ToasterProps["theme"]}
      className="toaster group"
      style={
        {
          "--normal-bg": "#1b1b1e",
          "--normal-text": "#e4e4e7",
          "--normal-border": "rgba(255,255,255,.08)",
          "--border-radius": "12px",
        } as React.CSSProperties
      }
      toastOptions={{
        ...toastOptions,
        classNames: {
          toast:
            "!gap-2.5 !px-3.5 !py-3 !text-[12.5px] !shadow-[inset_0_1px_0_rgba(255,255,255,.05),0_18px_48px_-14px_rgba(0,0,0,.75)]",
          title: "!font-medium !text-zinc-50",
          description: "!text-[12px] !leading-[1.5] !text-zinc-400",
          actionButton:
            "!h-7 !rounded-[7px] !bg-[#fbc646] !px-2.5 !text-[12px] !font-semibold !text-[#1d1606] hover:!bg-[#ffd264]",
          cancelButton: "!h-7 !rounded-[7px] !bg-white/[0.06] !px-2.5 !text-[12px] !text-zinc-300",
          success: "[&_[data-icon]]:!text-green-400",
          error: "[&_[data-icon]]:!text-red-400",
          warning: "[&_[data-icon]]:!text-yellow-400",
          info: "[&_[data-icon]]:!text-blue-400",
          ...toastOptions?.classNames,
        },
      }}
      {...props}
    />
  );
};

export { Toaster };
