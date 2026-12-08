/** The backgrounds an app's tile can take, besides one picked from its name or a color of your own. */
export const avatarBackgrounds = [
  { id: "indigo", label: "Indigo", from: "#3b82f6", to: "#8b5cf6" },
  { id: "orchid", label: "Orchid", from: "#7c3aed", to: "#db2777" },
  { id: "lagoon", label: "Lagoon", from: "#0891b2", to: "#10b981" },
  { id: "sunset", label: "Sunset", from: "#be185d", to: "#f59e0b" },
  { id: "ocean", label: "Ocean", from: "#4f46e5", to: "#06b6d4" },
  { id: "teal", label: "Teal", from: "#0d9488", to: "#6366f1" },
  { id: "magenta", label: "Magenta", from: "#c026d3", to: "#2563eb" },
  { id: "slate", label: "Slate", from: "#475569", to: "#0ea5e9" },
  { id: "ember", label: "Ember", from: "#dc2626", to: "#f97316" },
  { id: "graphite", label: "Graphite", from: "#3f3f46", to: "#18181b" },
] as const;

export type AvatarBackgroundId = (typeof avatarBackgrounds)[number]["id"];

const hexColor = /^#[\da-f]{6}$/i;

export const isHexColor = (value: unknown): value is string => typeof value === "string" && hexColor.test(value);

const hash = (value: string) => {
  let result = 5381;
  for (let index = 0; index < value.length; index += 1) {
    result = (result * 33) ^ (value.codePointAt(index) ?? 0);
  }
  return Math.abs(result);
};

/** The preset an app gets from its name, the same one every time. Graphite and Ember are only picked by hand. */
export const getNameBackground = (name: string) => avatarBackgrounds[hash(name) % 8];

const gradient = (from: string, to: string) => `linear-gradient(135deg, ${from}, ${to})`;

/** The CSS background of an app's tile: the chosen preset, the chosen color with a soft shade, or the name's preset. */
export const getAvatarBackground = (name: string, background?: string | null) => {
  const preset = avatarBackgrounds.find((item) => item.id === background);
  if (preset) {
    return gradient(preset.from, preset.to);
  }
  if (isHexColor(background)) {
    return gradient(background, `color-mix(in srgb, ${background} 68%, black)`);
  }
  const fallback = getNameBackground(name);
  return gradient(fallback.from, fallback.to);
};

/** Light colors need dark initials on them, the presets are all dark enough for white ones. */
export const isLightColor = (hex: string) => {
  const [r, g, b] = [1, 3, 5].map((start) => {
    const channel = parseInt(hex.slice(start, start + 2), 16) / 255;
    return channel <= 0.039_28 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.45;
};

export const logoTypes = ["image/png", "image/jpeg", "image/svg+xml", "image/webp"];

/** Bigger files are refused before they are read */
export const MAX_LOGO_BYTES = 2 * 1024 * 1024;

/** Raster logos are stored at most this wide and high, plenty for a 64px tile on a 2x screen */
const LOGO_SIZE = 256;

const readAsDataUrl = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.addEventListener("load", () => resolve(String(reader.result)));
    reader.addEventListener("error", () => reject(reader.error));
    reader.readAsDataURL(blob);
  });

/** A raster image drawn again at most `LOGO_SIZE` wide and high, so the stored settings stay small. */
const shrink = async (file: File) => {
  // Without these, as outside of Chromium, the file is kept as it is
  if (typeof createImageBitmap !== "function" || typeof OffscreenCanvas === "undefined") {
    return file;
  }
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, LOGO_SIZE / Math.max(bitmap.width, bitmap.height));
  if (scale === 1) {
    bitmap.close();
    return file;
  }
  const canvas = new OffscreenCanvas(Math.round(bitmap.width * scale), Math.round(bitmap.height * scale));
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.convertToBlob({ type: "image/png" });
};

/** Reads a chosen logo into a data URL, or says why it cannot be used. */
export const readLogo = async (file: File): Promise<{ logo: string } | { error: string }> => {
  if (!logoTypes.includes(file.type)) {
    return { error: "Use a PNG, JPG, SVG or WebP image" };
  }
  if (file.size > MAX_LOGO_BYTES) {
    return { error: "The logo can be at most 2 MB" };
  }
  try {
    const image = file.type === "image/svg+xml" ? file : await shrink(file);
    return { logo: await readAsDataUrl(image) };
  } catch {
    return { error: "The image could not be read" };
  }
};
