import { toneStyle } from "@/components/module/status";
import { cn } from "@/lib/utils";
import { getInitials } from "@/pages/dashboard/applications/pulse.utils";
import type { AppAppearance } from "@/store/applications/apps.store";
import { useApplications } from "@/store/applications/apps.store";
import { getAvatarBackground, isHexColor, isLightColor } from "@/utils/app-appearance";

/**
 * An app's tile as it is set up in the app's settings: its logo or initials on its background. `live` adds a green
 * dot, `live={false}` dims the tile and adds a grey one, leaving it out draws no dot.
 */
export const AvatarTile = ({
  name,
  appearance,
  live,
  size = 36,
  className,
}: {
  name: string;
  appearance?: AppAppearance;
  live?: boolean;
  size?: number;
  className?: string;
}) => {
  const { logo, logoFit = "contain", background } = appearance ?? {};
  const radius = Math.round(size * 0.28);
  const darkInitials = isHexColor(background) && isLightColor(background);

  return (
    <span
      aria-hidden
      data-slot="app-avatar"
      style={{ width: size, height: size }}
      className={cn("relative inline-block flex-none align-middle", className)}
    >
      <span
        data-testid="app-avatar-tile"
        style={{
          borderRadius: radius,
          fontSize: Math.round(size * 0.38),
          backgroundImage: getAvatarBackground(name, background),
        }}
        className={cn(
          "grid size-full place-items-center overflow-hidden font-bold tracking-[-0.02em] shadow-[inset_0_0_0_1px_rgba(255,255,255,.12)]",
          darkInitials ? "text-zinc-900/85" : "text-white/90",
          live === false && "grayscale brightness-[.6]",
        )}
      >
        {logo ? (
          <img
            src={logo}
            alt=""
            draggable={false}
            className={cn(logoFit === "cover" ? "size-full object-cover" : "size-[68%] object-contain")}
          />
        ) : (
          getInitials(name)
        )}
      </span>
      {live !== undefined && (
        <span
          style={toneStyle(live ? "ok" : "muted")}
          className="absolute -bottom-0.5 -right-0.5 size-[9px] rounded-full bg-(--t) shadow-[0_0_0_2px_var(--avatar-ring,#1b1b1d)]"
        />
      )}
    </span>
  );
};

/** The tile of a known app, following its settings as they change. */
export const AppAvatar = (props: { name: string; live?: boolean; size?: number; className?: string }) => {
  const appearance = useApplications((state) => state.applications[props.name]?.settings.appearance);
  return <AvatarTile {...props} appearance={appearance} />;
};
