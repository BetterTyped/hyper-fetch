export const formatBytes = (bytes: number, decimals = 2) => {
  if (!+bytes) {
    return "0 Bytes";
  }

  const k = 1024;
  const dm = Math.max(0, decimals);
  const sizes = ["Bytes", "KiB", "MiB", "GiB", "TiB", "PiB", "EiB", "ZiB", "YiB"];

  const i = Math.floor(Math.log(bytes) / Math.log(k));

  return `${parseFloat((bytes / k ** i).toFixed(dm))} ${sizes[i]}`;
};

/** A size short enough for a table cell or a tile: `734 B`, `5.4 KiB`, `86 KiB`, `1.2 MiB`. */
export const formatSize = (bytes: number) => {
  const value = Math.max(0, bytes || 0);
  if (value < 1024) {
    return `${Math.round(value)} B`;
  }
  const units = ["KiB", "MiB", "GiB"];
  let size = value / 1024;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size < 10 ? size.toFixed(1).replace(/\.0$/, "") : Math.round(size)} ${units[unit]}`;
};
