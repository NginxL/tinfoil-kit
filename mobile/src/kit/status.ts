import { book, MODEL } from "@/kit/catalog";
import { duration, size } from "@/kit/format";
import { mapBytes, roadsBytes, sizeOf } from "@/kit/guide";
import { place } from "@/kit/places";
import { store, useKit, type Item, type MapDownload, type RoadsDownload, type State } from "@/kit/store";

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

// The downloads under way as one, from when the first starts till the last is in: each kept with its title and size,
// so one that's in still counts toward how far along they all are. The map's road data is a part of its own.
type Part = { title: string; received: number; total: number; done: boolean };
const batch = new Map<string, Part>();

export function keepBatch(state: State) {
  const going = new Map<string, Part>();
  for (const [id, it] of Object.entries(state.items)) {
    if (it.status === "ready" || it.status === "failed") continue;
    const ai = id === MODEL.id;
    const total = it.total || (ai ? MODEL.bytes : sizeOf(id, it.edition));
    going.set(id, { title: ai ? MODEL.title : (book(id)?.title ?? id), received: it.received, total, done: false });
  }
  const m = state.mapDownload;
  const mp = m && place(m.place);
  if (m && mp && m.status !== "failed")
    going.set(MAP, {
      title: `Map of ${mp.name}`,
      received: m.received,
      total: m.total || mapBytes(mp) - roadsBytes(mp),
      done: false,
    });
  const r = state.roadsDownload;
  const rp = r && place(r.place);
  if (r && rp && r.status !== "failed")
    going.set(ROADS, {
      title: `Directions in ${rp.name}`,
      received: r.received,
      total: r.total || roadsBytes(rp),
      done: false,
    });
  if (!going.size) return batch.clear();
  for (const [key, part] of batch) if (!going.has(key)) batch.set(key, { ...part, received: part.total, done: true }); // in, or stopped
  for (const [key, part] of going) batch.set(key, part);
}

export type Overall = {
  count: number;
  done: number;
  received: number;
  total: number;
  left?: string; // "about 10 min", once the speed is known
  parts: (Part & { key: string })[];
};

// How far along the downloads under way are, all together: undefined when none are
export function overall(at = Date.now()): Overall | undefined {
  if (!batch.size) return undefined;
  const parts = [...batch].map(([key, p]) => ({ key, ...p }));
  const received = parts.reduce((sum, p) => sum + p.received, 0);
  const total = Math.max(
    received,
    parts.reduce((sum, p) => sum + p.total, 0),
  );
  const rate = parts.reduce((sum, p) => {
    const pace = paces.get(p.key);
    return sum + (!p.done && pace && at - pace.since >= 4000 ? pace.rate : 0);
  }, 0);
  return {
    count: parts.length,
    done: parts.filter((p) => p.done).length,
    received,
    total,
    left: rate > 0 && total > received ? duration(total - received, rate) : undefined,
    parts,
  };
}

// The same, for a screen, from the state it shows: kept up to date here too, so it never lags the screen
export function useOverall(): Overall | undefined {
  "use no memo";
  // redrawn as the downloads change, not with the rest of the state
  useKit((s) => s.items);
  useKit((s) => s.mapDownload);
  useKit((s) => s.roadsDownload);
  keepBatch(store.get());
  return overall();
}
