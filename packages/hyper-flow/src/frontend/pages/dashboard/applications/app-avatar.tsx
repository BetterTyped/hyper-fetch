import { getAvatarGradient, getInitials } from "./pulse.utils";
import { toneStyle } from "@/components/module/status";
import { cn } from "@/lib/utils";

/** The app's initials on a gradient picked from its name, with a dot for live or offline. */
export const AppAvatar = ({ name, live, size = 36 }: { name: string; live: boolean; size?: number }) => {
  return (
    <span
      aria-hidden
      style={{
        width: size,
        height: size,
        borderRadius: Math.round(size * 0.28),
        fontSize: Math.round(size * 0.38),
        backgroundImage: getAvatarGradient(name),
      }}
      className={cn(
        "relative grid flex-none place-items-center font-bold tracking-[-0.02em] text-white/90 shadow-[inset_0_0_0_1px_rgba(255,255,255,.12)]",
        !live && "grayscale brightness-[.6]",
      )}
    >
      {getInitials(name)}
      <span
        style={toneStyle(live ? "ok" : "muted")}
        className="absolute -bottom-0.5 -right-0.5 size-[9px] rounded-full bg-(--t) shadow-[0_0_0_2px_var(--avatar-ring,#1b1b1d)]"
      />
    </span>
  );
};
