// What's on this phone and what the person chose, kept in one JSON file in the app's documents.
import { File, Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

import type { Proof } from "../../modules/kit-files";
import type { Card } from "./backers";
import type { HomeKit, KitFile, KitMapFrom } from "./home";
import type { Need } from "./permissions";
import type { Tips } from "./tips";

export type Status = "queued" | "downloading" | "checking" | "ready" | "failed";
export type Item = {
  status: Status;
  received: number;
  total: number;
  file?: string; // Kiwix's file, e.g. wikipedia_en_medicine_mini_2026-10.zim
  sha256?: string; // what it adds up to: what Kiwix says, or for a copy, what the phone worked out as it came
  task?: string; // the phone's download of it
  error?: string;
  edition?: string; // Kiwix's name for the size picked on the book's page, when it isn't the one the phone gets
  from?: KitFile; // copied from the kit at home, not downloaded from Kiwix
  // A copy, from a file, another phone or the kit at home, not checked yet against what Kiwix publishes, or checked and
  // not the same. Once it is, it's as good as a download.
  copy?: "unchecked" | "differs";
};
// A map being downloaded: of a new place, or the same place from a newer world map
export type MapDownload = {
  place: string; // an id from places.ts
  status: "queued" | "planning" | "downloading" | "checking" | "failed";
  received: number;
  total: number;
  waiting?: "wifi" | "internet"; // until the phone is on Wi-Fi, or online again
  error?: string;
  from?: KitMapFrom; // cut from the kit at home's map, not Protomaps'
};
// The road data for directions and address search, being downloaded, then prepared on the phone
export type RoadsDownload = {
  place: string; // an id from places.ts
  status: "queued" | "downloading" | "checking" | "preparing" | "failed";
  received: number;
  total: number;
  waiting?: "wifi" | "internet" | "map"; // until the phone is on Wi-Fi, online again, or the map's download is done
  error?: string;
};
// This phone's founding backer purchase (backers.ts), and the card it sent, when
export type Backer = Omit<Proof, "store"> & { store: Proof["store"] | "pretend"; card?: Card; sent?: number };
export type State = {
  welcomed: boolean; // past the first slides
  understood?: boolean; // past the notice before Ask's first question: for when there's no other help, and can be wrong
  cellular: boolean; // big downloads may use mobile data: off until the person turns it on
  quiet?: boolean; // directions show each turn without saying it
  askedToNotify?: boolean; // Android asked, the first time directions started, to show the next turn in a notification
  items: Record<string, Item>;
  map?: { place: string; file: string }; // the map on this phone, a file in the maps folder
  mapDownload?: MapDownload;
  roads?: { place: string; file: string; day: string }; // directions on this phone: roads.bin, in the roads folder
  roadsDownload?: RoadsDownload;
  home?: HomeKit; // the kit at home, or a phone shared like one, once its code worked
  shareCode?: string; // the code another phone types to copy from this one
  tipSeed?: string; // this phone's own random value, for which half of a tip test it's in: it never leaves the phone
  tips?: Tips & { at: number }; // the website's tip settings, as last read, at `at` (ms)
  tipped?: boolean; // a tip went through, so Reading no longer offers
  noTipCard?: boolean; // Reading's tip card put away with Not now
  crashReports?: boolean; // false once turned off in Settings: on until then (sentry.ts)
  backer?: Backer;
  // what the phone's permissions don't say (permissions.ts): the pop-up before iOS's local network question was
  // shown, and which Android said it won't ask for again
  permissions?: { network?: boolean; off?: Partial<Record<Need, boolean>> };
};

export type Storage = { read(): Promise<string | null>; write(text: string): Promise<void> };

const initial: State = { welcomed: false, cellular: false, items: {} };

export function createStore(storage: Storage) {
  let state: State = initial;
  let loaded = false;
  const listeners = new Set<() => void>();

  function set(next: State) {
    state = next;
    listeners.forEach((l) => l());
    storage.write(JSON.stringify(state)).catch(() => {}); // the next change writes it again
  }

  // Changes to books, in one change of the state, so screens redraw once for all of them; a change that changes nothing,
  // such as a download's progress when no bytes came, is left out
  function updateMany(changes: [string, Partial<Item>][]) {
    let items: Record<string, Item> | undefined;
    for (const [id, item] of changes) {
      const now = (items ?? state.items)[id];
      if (!now || Object.entries(item).every(([k, v]) => now[k as keyof Item] === v)) continue;
      items ??= { ...state.items };
      items[id] = { ...now, ...item };
    }
    if (items) set({ ...state, items });
  }

  function update(id: string, item: Partial<Item>) {
    updateMany([[id, item]]);
  }

  return {
    get: () => state,
    loaded: () => loaded,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    async load() {
      try {
        const text = await storage.read();
        if (text) state = { ...initial, ...JSON.parse(text) };
      } catch {} // unreadable: start over rather than not start
      loaded = true;
      listeners.forEach((l) => l());
    },
    welcome(ids: string[]) {
      const items = { ...state.items };
      for (const id of ids) items[id] ??= { status: "queued", received: 0, total: 0 };
      set({ ...state, welcomed: true, items });
    },
    understand() {
      set({ ...state, understood: true });
    },
    setPermission(kept: NonNullable<State["permissions"]>) {
      set({ ...state, permissions: { ...state.permissions, ...kept } });
    },
    queue(id: string, edition?: string) {
      if (state.items[id]) return;
      const item: Item = { status: "queued", received: 0, total: 0, ...(edition && { edition }) };
      set({ ...state, items: { ...state.items, [id]: item } });
    },
    // Several books at once, such as the guide's: each in the size picked for it, if one was
    queueAll(ids: string[], picked: Record<string, string> = {}) {
      const items = { ...state.items };
      for (const id of ids)
        items[id] ??= { status: "queued", received: 0, total: 0, ...(picked[id] && { edition: picked[id] }) };
      set({ ...state, items });
    },
    // A copy of a book that's on the phone already, such as one added from a file
    added(id: string, file: string, bytes: number, sha256?: string) {
      const item: Item = { status: "ready", received: bytes, total: bytes, file, copy: "unchecked" };
      set({ ...state, items: { ...state.items, [id]: sha256 ? { ...item, sha256 } : item } });
    },
    copy(id: string, from: KitFile) {
      if (state.items[id]) return;
      const item: Item = { status: "queued", received: 0, total: from.bytes, from, copy: "unchecked" };
      set({ ...state, items: { ...state.items, [id]: item } });
    },
    setHome(home: HomeKit | undefined) {
      set({ ...state, home });
    },
    setShareCode(shareCode: string) {
      set({ ...state, shareCode });
    },
    seedTips() {
      if (!state.tipSeed) set({ ...state, tipSeed: Math.random().toString(36).slice(2, 10) });
    },
    setTips(tips: Tips & { at: number }) {
      set({ ...state, tips });
    },
    tipped() {
      set({ ...state, tipped: true });
    },
    skipTipCard() {
      set({ ...state, noTipCard: true });
    },
    setBacker(backer: Backer) {
      if (state.backer?.key !== backer.key) set({ ...state, backer });
    },
    cardSent(card: Card, at: number) {
      if (state.backer) set({ ...state, backer: { ...state.backer, card, sent: at } });
    },
    forgetBacker() {
      set({ ...state, backer: undefined });
    },
    update,
    updateMany,
    retry(id: string) {
      if (state.items[id]?.status === "failed") update(id, { status: "queued", received: 0, error: undefined });
    },
    remove(id: string) {
      const { [id]: _, ...items } = state.items;
      set({ ...state, items });
    },
    setCellular(cellular: boolean) {
      set({ ...state, cellular });
    },
    setQuiet(quiet: boolean) {
      set({ ...state, quiet });
    },
    setAskedToNotify() {
      set({ ...state, askedToNotify: true });
    },
    setCrashReports(on: boolean) {
      set({ ...state, crashReports: on });
    },
    // A map, and directions for its place unless the phone has them or is getting them
    getMap(place: string, from?: KitMapFrom) {
      const roads = state.roads?.place === place || state.roadsDownload?.place === place;
      set({
        ...state,
        mapDownload: { place, status: "queued", received: 0, total: 0, ...(from && { from }) },
        ...(!roads && { roadsDownload: { place, status: "queued", received: 0, total: 0 } }),
      });
    },
    updateMap(m: Partial<MapDownload>) {
      if (state.mapDownload) set({ ...state, mapDownload: { ...state.mapDownload, ...m } });
    },
    mapReady(place: string, file: string) {
      set({ ...state, map: { place, file }, mapDownload: undefined });
    },
    // With the map of a new place go directions for it, which came with it
    stopMap() {
      const place = state.mapDownload?.place;
      const came = place !== state.map?.place && state.roadsDownload?.place === place;
      set({ ...state, mapDownload: undefined, ...(came && { roadsDownload: undefined }) });
    },
    // The map off the phone, and any download of one; whoever calls this deletes its file
    forgetMap() {
      set({ ...state, map: undefined, mapDownload: undefined });
    },
    getRoads(place: string) {
      set({ ...state, roadsDownload: { place, status: "queued", received: 0, total: 0 } });
    },
    updateRoads(r: Partial<RoadsDownload>) {
      if (state.roadsDownload) set({ ...state, roadsDownload: { ...state.roadsDownload, ...r } });
    },
    roadsReady(place: string, file: string, day: string) {
      set({ ...state, roads: { place, file, day }, roadsDownload: undefined });
    },
    stopRoads() {
      set({ ...state, roadsDownload: undefined });
    },
    // Directions off the phone, and any download of them; whoever calls this deletes their files
    forgetRoads() {
      set({ ...state, roads: undefined, roadsDownload: undefined });
    },
    // The testing menu's: the first slides again, keeping what's on the phone, or all as a fresh install has it
    startOver(keep: boolean) {
      set(keep ? { ...state, welcomed: false } : initial);
    },
  };
}

export type Store = ReturnType<typeof createStore>;

function fileStorage(): Storage {
  const file = () => new File(Paths.document, "kit.json");
  return {
    read: async () => (file().exists ? file().text() : null),
    write: async (text) => file().write(text),
  };
}

export const store = createStore(fileStorage());

// The state, or a part of it, so a screen redraws only when that part changes, not with each download's progress, which
// changes the state every second. A part is a value as the state holds it, such as items or one book, or a string,
// number or boolean worked out from it: never a new object or list, which would be new each time and redraw forever.
export function useKit(): State;
export function useKit<T>(pick: (s: State) => T): T;
export function useKit<T>(pick?: (s: State) => T): State | T {
  return useSyncExternalStore<State | T>(store.subscribe, pick ? () => pick(store.get()) : store.get);
}

export function useLoaded(): boolean {
  return useSyncExternalStore(store.subscribe, store.loaded);
}
