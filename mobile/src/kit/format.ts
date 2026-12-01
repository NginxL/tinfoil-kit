// Sizes as people read them: 0.4 GB, 2.1 GB, 12 GB, 950 MB.
export function size(bytes: number): string {
  if (bytes < 1e9) return `${Math.max(1, Math.round(bytes / 1e6))} MB`;
  const gb = bytes / 1e9;
  return `${gb < 10 ? gb.toFixed(1) : Math.round(gb)} GB`;
}

// Part of a size, in the whole's unit when they share it: "1.3 of 3.2 GB", "800 MB of 3.2 GB"
export function sizes(part: number, whole: number): string {
  const [a, b] = [size(part), size(whole)];
  return a.split(" ")[1] === b.split(" ")[1] ? `${a.split(" ")[0]} of ${b}` : `${a} of ${b}`;
}

// How long a download takes at a speed in bytes per second: "about 4 min", "about 2 hours".
export function duration(bytes: number, perSecond: number): string {
  const minutes = Math.ceil(bytes / perSecond / 60);
  if (minutes < 60) return `about ${minutes} min`;
  const hours = Math.round(minutes / 60);
  return `about ${hours} ${hours === 1 ? "hour" : "hours"}`;
}
