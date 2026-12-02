import { book, MODEL } from "@/kit/catalog";
import { duration, size } from "@/kit/format";
import { mapBytes, roadsBytes, sizeOf } from "@/kit/guide";
import { place } from "@/kit/places";
import { usePreparing } from "@/kit/roads";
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

// The map and its directions as one download, as the Map tab and Downloads show them: the map first, then directions,
// then their preparing on the phone (done: how far that is, 0 to 1). Their sizes add up from the downloads under way
// (keepBatch), so the map's still counts once it's in, and the time left is for both.
export type Together = {
  place: string;
  kicker: string;
  tone?: "paused" | "stopped";
  line: string;
  value?: number; // how far along, 0 to 100, while that can be told
  failed?: "map" | "roads"; // which to try again
};

export function together(
  m: MapDownload | undefined,
  r: RoadsDownload | undefined,
  offline: boolean,
  done?: number,
  at = Date.now(),
): Together | undefined {
  const d = m ?? r;
  if (!d) return undefined;
  let received = 0;
  let total = 0;
  for (const key of [MAP, ROADS]) {
    const p = batch.get(key);
    if (p) [received, total] = [received + p.received, total + p.total];
  }
  if (!total) [received, total] = [d.received, d.total];
  total = Math.max(received, total);
  const left = timeLeft(m ? MAP : ROADS, received, total, at);
  const failed = d.status === "failed";
  const preparing = !m && r?.status === "preparing";
  const line = m ? mapLine({ ...m, received, total }, left) : roadsLine({ ...r!, received, total }, left, done);
  const value = preparing
    ? Math.floor(100 * (done ?? 0))
    : d.status === "downloading" && total
      ? Math.floor((100 * received) / total)
      : undefined;
  if (failed) return { place: d.place, kicker: "Stopped", tone: "stopped", line, failed: m ? "map" : "roads" };
  // Preparing is the phone's own work, which goes on offline
  if ((offline && !preparing) || d.waiting === "internet")
    return { place: d.place, kicker: "Paused", tone: "paused", line, value };
  if (!m && (r?.status === "queued" || r?.waiting))
    return { place: d.place, kicker: "Waiting", tone: "paused", line, value };
  return {
    place: d.place,
    kicker: preparing ? "Preparing directions" : m ? "Downloading" : "Downloading directions",
    line,
    value,
  };
}

// The same for a screen, as the store has it now, with a way to try again the one that stopped
export type MapGoing = Together & { retry?: () => void };

export function useMapGoing(offline: boolean): MapGoing | undefined {
  "use no memo";
  const m = useKit((s) => s.mapDownload);
  const r = useKit((s) => s.roadsDownload);
  const done = usePreparing(!m && r?.status === "preparing");
  keepBatch(store.get());
  const g = together(m, r, offline, done);
  if (!g) return undefined;
  const retry =
    g.failed === "map" && m
      ? () => store.getMap(m.place, m.from)
      : g.failed === "roads" && r
        ? () => store.getRoads(r.place)
        : undefined;
  return { ...g, retry };
}

// How fast each download goes: what came in over the last two minutes or so, from the store's changes. The map's
// and its road data's parts come in whole, 8 MB at a time and often many seconds apart, so a speed taken from one
// change to the next swung between a part's worth and nothing ("about 28 hours left" for an hour's download). The
// map's is kept under MAP, the road data's under ROADS.
type Pace = { since: number; seen: [number, number][] }; // when it was first seen going, then [when, received]
const paces = new Map<string, Pace>();
export const MAP = "map";
export const ROADS = "roads";
const WINDOW = 120_000;
const AWAY = 300_000; // no word in this long: the app was away, and the speed's measured afresh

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
    const last = p?.seen[p.seen.length - 1];
    // new, started over, or going again after a pause (no Wi-Fi, the app away): measured afresh
    if (!p || !last || received < last[1] || at - last[0] > AWAY) {
      paces.set(key, { since: at, seen: [[at, received]] });
      continue;
    }
    if (at - last[0] < 1000) continue; // a second at least between each
    p.seen.push([at, received]);
    while (p.seen.length > 2 && at - p.seen[1][0] >= WINDOW) p.seen.shift(); // the first kept: two minutes back
  }
}

// The app back on screen: the map and its directions stopped while it was away, so that time doesn't count
export function restartPaces() {
  paces.clear();
}

// Bytes a second, once a download has gone on long enough to tell
function speed(key: string, at: number): number {
  const p = paces.get(key);
  if (!p || at - p.since < 4000) return 0;
  const [from, start] = p.seen[0];
  const [to, received] = p.seen[p.seen.length - 1];
  return to > from ? ((received - start) * 1000) / (to - from) : 0;
}

// "about 4 min left", once a download has gone on long enough to tell
export function timeLeft(key: string, received: number, total: number, at = Date.now()): string | undefined {
  const rate = speed(key, at);
  return rate > 0 && total > received ? `${duration(total - received, rate)} left` : undefined;
}

// The downloads under way as one, from when the first starts till the last is in: each kept with its title and size,
// so one that's in still counts toward how far along they all are. The map's road data is a part of its own.
type Part = { title: string; received: number; total: number; done: boolean; preparing?: boolean };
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
      preparing: r.status === "preparing",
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
  preparing: boolean; // all in, and directions being prepared on the phone: no more to download
};

// How far along the downloads under way are, all together: undefined when none are. Without the map (map false), what
// Ask waits for: books, and the AI where the app downloads it. Ask doesn't wait for the map or its directions, so they
// don't hold up its card or band once the rest is in; the Map tab shows their own.
export function overall(at = Date.now(), map = true): Overall | undefined {
  const parts = [...batch].map(([key, p]) => ({ key, ...p })).filter((p) => map || (p.key !== MAP && p.key !== ROADS));
  if (parts.every((p) => p.done)) return undefined; // none, or only those left out still to come
  const received = parts.reduce((sum, p) => sum + p.received, 0);
  const total = Math.max(
    received,
    parts.reduce((sum, p) => sum + p.total, 0),
  );
  const rate = parts.reduce((sum, p) => sum + (p.done ? 0 : speed(p.key, at)), 0);
  return {
    count: parts.length,
    done: parts.filter((p) => p.done).length,
    received,
    total,
    left: rate > 0 && total > received ? duration(total - received, rate) : undefined,
    parts,
    preparing: parts.every((p) => p.done || p.preparing),
  };
}

// The same, for a screen, from the state it shows: kept up to date here too, so it never lags the screen
export function useOverall(map = true): Overall | undefined {
  "use no memo";
  // redrawn as the downloads it counts change, not with the rest of the state
  useKit((s) => s.items);
  useKit((s) => (map ? s.mapDownload : undefined));
  useKit((s) => (map ? s.roadsDownload : undefined));
  keepBatch(store.get());
  return overall(undefined, map);
}
