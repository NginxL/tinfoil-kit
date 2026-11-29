import { duration, size } from "@/kit/format";
import type { Item, MapDownload, RoadsDownload, State } from "@/kit/store";

// One line for a book's state on this phone, with the time left once it's known (timeLeft).
export function statusLine(item: Item, onWifi: boolean, cellular: boolean, left?: string, offline?: boolean): string {
  const sofar = item.received && item.total ? `${size(item.received)} of ${size(item.total)}` : "";
  switch (item.status) {
    case "ready": {
      if (item.copy === "differs") return "Not the same as the original. Touch and hold to download it again.";
      const ready = item.total ? `Ready · ${size(item.total)}` : "Ready";
      return item.copy === "unchecked" ? `${ready} · a copy, not checked yet` : ready; // till the phone is online
    }
    case "failed":
      return `Stopped: ${(item.error || "something went wrong").replace(/\.$/, "")}. Tap to try again.`;
    case "checking":
      return "Checking the download";
    default:
      if (offline) return sofar ? `${sofar} · goes on when the internet's back` : "Starts when the internet's back";
      if (!onWifi && !cellular) return sofar ? `Waiting for Wi-Fi · ${sofar}` : "Waiting for Wi-Fi";
      if (item.status === "queued") return "Waiting to download";
      return sofar ? (left ? `${sofar} · ${left}` : sofar) : "Starting";
  }
}

export function percent(item: Item): number {
  return item.total ? Math.floor((100 * item.received) / item.total) : 0;
}

// One line for the map's download.
export function mapLine(d: MapDownload, left?: string): string {
  const sofar = d.received && d.total ? `${size(d.received)} of ${size(d.total)}` : "";
  const plus = (text: string) => (sofar ? `${text} · ${sofar}` : text);
  if (d.status === "failed")
    return `Stopped: ${(d.error || "something went wrong").replace(/\.$/, "")}. Tap to try again.`;
  if (d.waiting === "wifi") return plus("Waiting for Wi-Fi");
  if (d.waiting === "internet") return plus("Waiting for the internet");
  if (d.status === "planning") return "Working out what to download";
  if (d.status === "checking") return "Checking the map";
  return sofar ? (left ? `${sofar} · ${left}` : sofar) : "Starting";
}

// One line for the road data's download, then its preparing on the phone (done: how far that is, 0 to 1)
export function roadsLine(d: RoadsDownload, left?: string, done?: number): string {
  const sofar = d.received && d.total ? `${size(d.received)} of ${size(d.total)}` : "";
  const plus = (text: string) => (sofar ? `${text} · ${sofar}` : text);
  if (d.status === "failed")
    return `Stopped: ${(d.error || "something went wrong").replace(/\.$/, "")}. Tap to try again.`;
  if (d.waiting === "map") return "Downloads after the map";
  if (d.waiting === "wifi") return plus("Waiting for Wi-Fi");
  if (d.waiting === "internet") return plus("Waiting for the internet");
  if (d.status === "queued") return "Waiting to download";
  if (d.status === "checking") return "Checking the download";
  if (d.status === "preparing") return done ? `Preparing · ${Math.floor(100 * done)}%` : "Preparing";
  return sofar ? (left ? `${sofar} · ${left}` : sofar) : "Starting";
}

// How fast each download goes, kept from the store's changes as a running average, so the time left doesn't jump
// about with each report. The map's is kept under MAP, the road data's under ROADS.
type Pace = { at: number; received: number; rate: number; since: number };
const paces = new Map<string, Pace>();
export const MAP = "map";
export const ROADS = "roads";

export function keepPace(state: State, at = Date.now()) {
  const going = Object.entries(state.items)
    .filter(([, it]) => it.status === "downloading")
    .map(([id, it]): [string, number] => [id, it.received]);
  const m = state.mapDownload;
  if (m?.status === "downloading" && !m.waiting) going.push([MAP, m.received]);
  const r = state.roadsDownload;
  if (r?.status === "downloading" && !r.waiting) going.push([ROADS, r.received]);
  const now = new Set(going.map(([key]) => key));
  for (const key of paces.keys()) if (!now.has(key)) paces.delete(key);
  for (const [key, received] of going) {
    const p = paces.get(key);
    // new, started over, or going again after a pause (no Wi-Fi, the app away): measured afresh
    if (!p || received < p.received || at - p.at > 15_000) {
      paces.set(key, { at, received, rate: 0, since: at });
      continue;
    }
    const seconds = (at - p.at) / 1000;
    if (seconds < 1) continue; // too soon to tell
    const rate = (received - p.received) / seconds;
    paces.set(key, { at, received, rate: p.rate ? 0.7 * p.rate + 0.3 * rate : rate, since: p.since });
  }
}

// "about 4 min left", once a download has gone on long enough to tell
export function timeLeft(key: string, received: number, total: number, at = Date.now()): string | undefined {
  const p = paces.get(key);
  if (!p || p.rate <= 0 || at - p.since < 4000 || total <= received) return undefined;
  return `${duration(total - received, p.rate)} left`;
}
