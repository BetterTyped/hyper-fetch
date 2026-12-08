import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import { Check, ImageUp, Palette, Pipette, Trash2 } from "lucide-react";
import type { DragEvent } from "react";
import { useRef, useState } from "react";
import { toast } from "sonner";

import { AvatarTile } from "@/components/app/app-avatar";
import { SettingsCard, SettingsGroup, SettingsRow } from "@/components/module/settings";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { AppAppearance } from "@/store/applications/apps.store";
import { useApplications } from "@/store/applications/apps.store";
import {
  avatarBackgrounds,
  getNameBackground,
  isHexColor,
  isLightColor,
  logoTypes,
  readLogo,
} from "@/utils/app-appearance";

const swatchClass =
  "relative grid size-7 flex-none cursor-pointer place-items-center rounded-full shadow-[inset_0_0_0_1px_rgba(255,255,255,.14)] outline-none transition-[box-shadow,transform] duration-150 hover:scale-110 focus-visible:shadow-[0_0_0_2px_#141416,0_0_0_4px_rgba(251,198,70,.6)] data-[state=checked]:shadow-[0_0_0_2px_#141416,0_0_0_4px_#fbc646]";

const gradient = (from: string, to: string) => `linear-gradient(135deg, ${from}, ${to})`;

/** The logo and the background of an app's tile, shown on the home screen and in the path at the top. */
export const AppearanceSettings = ({ name }: { name: string }) => {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const appearance = useApplications((state) => state.applications[name]?.settings.appearance);
  const setSettings = useApplications((state) => state.setSettings);
  const { logo, logoFit = "contain", background } = appearance ?? {};
  const custom = isHexColor(background) ? background : null;
  const named = getNameBackground(name);

  const update = (changes: Partial<AppAppearance>) => {
    setSettings(name, { appearance: { ...appearance, ...changes } });
  };

  const upload = async (file: File | undefined) => {
    if (!file) {
      return;
    }
    const result = await readLogo(file);
    if ("error" in result) {
      toast.error(result.error);
      return;
    }
    update({ logo: result.logo });
  };

  const onDrop = (event: DragEvent) => {
    event.preventDefault();
    setDragging(false);
    upload(event.dataTransfer.files[0]);
  };

  return (
    <SettingsGroup
      title="Appearance"
      description="The logo and color of this app on the home screen and in the path at the top. HyperFlow keeps them for the app's name."
    >
      <SettingsCard>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-3 px-4 py-4">
          <button
            type="button"
            aria-label="Choose a logo"
            onClick={() => inputRef.current?.click()}
            onDragOver={(event) => {
              event.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={onDrop}
            className={cn(
              "group relative flex-none cursor-pointer rounded-[22px] p-1.5 outline-none transition-shadow duration-150",
              "shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)] hover:shadow-[inset_0_0_0_1px_rgba(255,255,255,.14)]",
              "focus-visible:shadow-[0_0_0_2px_rgba(251,198,70,.6)]",
              dragging && "shadow-[inset_0_0_0_1.5px_#fbc646] bg-[#fbc646]/[0.06]",
            )}
          >
            <AvatarTile name={name} appearance={appearance} size={64} />
            <span className="absolute inset-1.5 grid place-items-center rounded-[18px] bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100">
              <ImageUp className="size-5" />
            </span>
          </button>
          <div className="flex min-w-[220px] flex-1 flex-col gap-1">
            <span className="text-[12.5px] font-medium text-zinc-200">Logo</span>
            <span className="text-[11.5px] leading-snug text-zinc-500">
              PNG, JPG, SVG or WebP up to 2 MB, or drop one on the tile. A transparent logo shows the background behind
              it.
            </span>
          </div>
          <div className="flex flex-none flex-wrap items-center gap-2">
            {logo && (
              <div
                role="group"
                aria-label="Logo size"
                className="flex rounded-[8px] bg-black/25 p-0.5 shadow-[inset_0_0_0_1px_rgba(255,255,255,.06)]"
              >
                {(["contain", "cover"] as const).map((fit) => (
                  <button
                    key={fit}
                    type="button"
                    aria-pressed={logoFit === fit}
                    onClick={() => update({ logoFit: fit })}
                    className="h-6 rounded-[6px] px-2.5 text-[11.5px] font-medium text-zinc-500 outline-none transition-colors hover:text-zinc-200 focus-visible:shadow-[0_0_0_2px_rgba(251,198,70,.55)] aria-pressed:bg-white/[0.08] aria-pressed:text-zinc-100"
                  >
                    {fit === "contain" ? "Fit" : "Fill"}
                  </button>
                ))}
              </div>
            )}
            <Button variant="secondary" size="sm" onClick={() => inputRef.current?.click()}>
              <ImageUp />
              {logo ? "Replace" : "Upload logo"}
            </Button>
            {logo && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => update({ logo: null })}
                className="hover:bg-red-500/10 hover:text-red-300"
              >
                <Trash2 />
                Remove logo
              </Button>
            )}
          </div>
          <input
            ref={inputRef}
            type="file"
            accept={logoTypes.join(",")}
            aria-label="Logo file"
            tabIndex={-1}
            className="sr-only"
            onChange={(event) => {
              upload(event.target.files?.[0]);
              // The same file can be chosen again after a removal
              event.target.value = "";
            }}
          />
        </div>
        <SettingsRow icon={Palette} label="Background" description="Behind the logo or the initials">
          <RadioGroupPrimitive.Root
            aria-label="Background"
            value={custom ? "" : (background ?? "auto")}
            onValueChange={(value) => update({ background: value === "auto" ? null : value })}
            className="flex flex-wrap items-center gap-2"
          >
            <RadioGroupPrimitive.Item
              value="auto"
              aria-label="From the name"
              title="From the name"
              style={{ backgroundImage: gradient(named.from, named.to) }}
              className={cn(swatchClass, "text-[9px] font-bold text-white/90")}
            >
              A
            </RadioGroupPrimitive.Item>
            <span aria-hidden className="mx-0.5 h-4 w-px bg-white/10" />
            {avatarBackgrounds.map((preset) => (
              <RadioGroupPrimitive.Item
                key={preset.id}
                value={preset.id}
                aria-label={preset.label}
                title={preset.label}
                style={{ backgroundImage: gradient(preset.from, preset.to) }}
                className={swatchClass}
              >
                <RadioGroupPrimitive.Indicator>
                  <Check className="size-3.5 text-white" strokeWidth={3} />
                </RadioGroupPrimitive.Indicator>
              </RadioGroupPrimitive.Item>
            ))}
          </RadioGroupPrimitive.Root>
          <span aria-hidden className="mx-0.5 h-4 w-px bg-white/10" />
          <label
            title="A color of your own"
            data-state={custom ? "checked" : "unchecked"}
            style={{
              background:
                custom ?? "conic-gradient(from 180deg, #f87171, #facc15, #4ade80, #22d3ee, #818cf8, #e879f9, #f87171)",
            }}
            className={cn(swatchClass, "has-[:focus-visible]:shadow-[0_0_0_2px_#141416,0_0_0_4px_rgba(251,198,70,.6)]")}
          >
            <Pipette
              className={cn("size-3.5", custom && isLightColor(custom) ? "text-zinc-900" : "text-white")}
              strokeWidth={2.5}
            />
            <input
              type="color"
              aria-label="Custom color"
              value={custom ?? "#fbc646"}
              onChange={(event) => update({ background: event.target.value })}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
          </label>
        </SettingsRow>
      </SettingsCard>
    </SettingsGroup>
  );
};
