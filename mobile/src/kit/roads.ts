// Directions and address search on the phone, for the place its map is of. The place's road data comes from Geofabrik
// (the file the kit's GraphHopper reads, or a file for each of several places side by side) while the app is open, a
// few parts at a time, after the map, and carries on where it left off when the app is next open. Once it's whole and
// matches Geofabrik's MD5, the phone prepares it into roads.bin (roads.c: minutes for a big place), which answers from
// then on, and deletes it: roads.bin is about its size.
import { Directory, File, Paths } from "expo-file-system";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { addNetworkStateListener } from "expo-network";
import { useEffect, useState, useSyncExternalStore } from "react";
import { AppState, Platform } from "react-native";

import {
  closeRoads,
  download,
  excludeFromBackup,
  look,
  roadsBuild,
  roadsBuilding,
  stopRoads,
  type Found,
  type LonLat,
  type Route,
  type RouteMode,
  type RouteStep,
} from "../../modules/kit-files";

import { size } from "@/kit/format";
import { place } from "@/kit/places";
import { FAILED, faked, spaceLeft } from "@/kit/qa";
import { store as kitStore, type Store } from "@/kit/store";

export const GEOFABRIK = process.env.EXPO_PUBLIC_GEOFABRIK || "https://download.geofabrik.de";

export const NOT_ON_WIFI = "ERR_NOT_ON_WIFI"; // only mobile data is there, and it isn't allowed
export const OFFLINE = "ERR_OFFLINE"; // no connection, or it dropped

// What this needs from the phone, so the tests can stand in for it
export type RoadsPhone = {
  dir: string; // the folder road data goes in, as a path
  // A file on the internet, once redirects are followed (Geofabrik's -latest goes on to the day's file): where it
  // ended up, its status, size and when it last changed
  head(url: string): Promise<{ url: string; status: number; size: number; modified: string }>;
  text(url: string): Promise<string>; // a small file on the internet
  // `length` bytes of a file on the internet from `offset`, at `at` into a file on the phone (it fails if it's gone)
  download(o: {
    url: string;
    path: string;
    cellular: boolean;
    offset: number;
    length: number;
    at: number;
  }): Promise<number>;
  list(): string[]; // what's in the folder, by name
  size(path: string): number; // -1 when there's no such file
  read(path: string): string | null;
  save(path: string, text: string): void; // a file of this text, made if it isn't there
  move(from: string, to: string): void;
  remove(path: string): void; // a file, or a folder and all in it
  folder(path: string): void; // made, if it isn't there
  md5(path: string): Promise<string>;
  build(pbfs: string[], dir: string): Promise<void>; // roads.bin into dir, by roads.c
  stopBuild(): void;
  close(): Promise<void>; // lets go of roads.bin, so that deleting it frees its room
  free(): number;
  awake(on: boolean): void; // keeps the screen on while it downloads
};

// The download under way, saved beside it so it carries on when the app is next open
type Next = {
  place: string;
  files: Pbf[]; // each place's, for several side by side
  checked?: boolean; // whole, and as Geofabrik says they are: to be prepared
};
type Pbf = {
  url: string; // the day's file
  day: string; // as 2026-11-28
  total: number;
  partial: string; // its name on the phone
  done: number[]; // parts on the phone
};

const PART = 8 << 20;
const AT_ONCE = 2; // Geofabrik asks downloads to keep to a few connections
const TRIES = 3; // a part that fails this many times running stops the download
const SPARE = 5e8; // room it leaves free on the phone
const EVERY = 1000; // ms between saves of how far it got
const GONE = /^ERR_HTTP_(404|410|416)$/;
const AGAIN = 60_000; // after a request that got no answer while the app is open, it asks again after this long

const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const coded = (code: string, message = code) => Object.assign(new Error(message), { code });

export function createRoads(
  store: Store,
  phone: RoadsPhone,
  // tests' parts and waits: smaller, and none
  { part = PART, wait = sleep, again = AGAIN }: { part?: number; wait?: typeof sleep; again?: number } = {},
) {
  const nextFile = `${phone.dir}/next.json`;
  const path = (name: string) => `${phone.dir}/${name}`;
  let busy: string | undefined; // the place being downloaded or prepared
  let run = 0; // goes up when what's going must stop
  let active = true; // the app is on screen
  let later: ReturnType<typeof setTimeout> | undefined; // asking again, after a request that got no answer
  const current = () => store.get().roadsDownload;
  // The place's map comes first, even one whose download stopped: it's tried again, or stopped with its directions
  const mapFirst = () => !!current() && store.get().mapDownload?.place === current()?.place;
  let seen = { d: current(), cellular: store.get().cellular, map: mapFirst() };

  function saved(): Next | undefined {
    try {
      const next = JSON.parse(phone.read(nextFile) ?? "null") ?? undefined;
      if (!next?.partial) return next;
      const { place, checked, ...file } = next; // one file, as versions before places side by side kept it
      return { place, files: [file], ...(checked && { checked }) };
    } catch {
      return undefined; // unreadable: start over
    }
  }

  function forget() {
    for (const f of saved()?.files ?? []) phone.remove(path(f.partial));
    phone.remove(nextFile);
    phone.remove(path("build"));
  }

  // How far this place's download got, if it's the one under way
  function load(id: string): Next | undefined {
    const next = saved();
    if (next?.place === id && next.files.every((f) => phone.size(path(f.partial)) >= 0)) return next;
    forget();
    return undefined;
  }

  // The day's file, by way of -latest, which can send it on to one that isn't up yet: then the newest of the week
  // before, as the kit does
  async function locate(pbf: string) {
    const latest = `${GEOFABRIK}/${pbf}`;
    let h = await phone.head(latest);
    for (let days = 1; h.status === 404 && latest.endsWith("-latest.osm.pbf") && days < 8; days++) {
      const yymmdd = new Date(Date.now() - days * 864e5).toISOString().slice(2, 10).replace(/-/g, "");
      h = await phone.head(latest.replace(/-latest\.osm\.pbf$/, `-${yymmdd}.osm.pbf`));
    }
    if (h.status !== 200) throw coded(`ERR_HTTP_${h.status}`);
    if (!(h.size > 0)) throw new Error("Geofabrik didn't say how big the road data is");
    const dated = /-(\d\d)(\d\d)(\d\d)\.osm\.pbf$/.exec(h.url);
    const modified = new Date(h.modified);
    const day = dated
      ? `20${dated[1]}-${dated[2]}-${dated[3]}`
      : (isNaN(+modified) ? new Date() : modified).toISOString().slice(0, 10);
    return { url: h.url, size: h.size, day };
  }

  async function plan(id: string): Promise<Next> {
    const p = place(id);
    if (!p) throw new Error("This version of the app doesn't know that place");
    const stamp = Date.now().toString(36);
    const files: Pbf[] = [];
    for (const [i, pbf] of p.pbfs.entries()) {
      const got = await locate(pbf);
      files.push({ url: got.url, day: got.day, total: got.size, partial: `next-${stamp}-${i}.osm.pbf`, done: [] });
    }
    // the download and roads.bin, about its size, are both on the phone for a while
    const total = files.reduce((n, f) => n + f.total, 0);
    if (phone.free() < 2 * total + SPARE) throw new Error(`Not enough free space for its ${size(2 * total)}`);
    for (const f of files) phone.save(path(f.partial), "");
    const next: Next = { place: id, files };
    phone.save(nextFile, JSON.stringify(next));
    return next;
  }

  // Each job, a few at a time, each tried again a little later unless that can't help. The first that still fails
  // stops the rest, and is thrown once they have.
  async function each<T>(jobs: T[], live: () => boolean, job: (j: T) => Promise<void>) {
    let failure: unknown;
    const worker = async () => {
      for (let j = jobs.shift(); j !== undefined; j = jobs.shift())
        for (let tries = 1; ; tries++) {
          if (failure !== undefined || !live()) return;
          try {
            await job(j);
            break;
          } catch (e) {
            if (failure !== undefined || !live()) return;
            const c = code(e);
            if (tries >= TRIES || !active || c === NOT_ON_WIFI || GONE.test(c)) return void (failure = e);
            await wait(1000 * 2 ** tries);
          }
        }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
    if (failure !== undefined) throw failure;
  }

  async function parts(next: Next, live: () => boolean) {
    const length = (f: Pbf, i: number) => Math.min(part, f.total - i * part);
    let received = next.files.reduce((n, f) => f.done.reduce((m, i) => m + length(f, i), n), 0);
    let at = Date.now();
    const todo = next.files.flatMap((f) => {
      const done = new Set(f.done);
      return Array.from({ length: Math.ceil(f.total / part) }, (_, i) => ({ f, i })).filter(({ i }) => !done.has(i));
    });
    try {
      await each(todo, live, async ({ f, i }) => {
        const o = { url: f.url, path: path(f.partial), offset: i * part, length: length(f, i), at: i * part };
        const n = await phone.download({ ...o, cellular: store.get().cellular });
        if (n !== length(f, i)) throw new Error("Part of the road data came through short");
        if (!live()) return;
        f.done.push(i);
        received += n;
        if (Date.now() - at >= EVERY) {
          at = Date.now();
          phone.save(nextFile, JSON.stringify(next));
          store.updateRoads({ received });
        }
      });
    } finally {
      if (current()?.place === next.place) phone.save(nextFile, JSON.stringify(next));
      if (live()) store.updateRoads({ received });
    }
  }

  // Whole, and the same as Geofabrik's, by the MD5 it publishes beside each file
  async function check(next: Next) {
    for (const f of next.files) {
      if (phone.size(path(f.partial)) !== f.total) throw new Error("The road data came through cut short");
      let want = "";
      try {
        want = (await phone.text(`${f.url}.md5`)).trim().split(/\s+/)[0].toLowerCase();
      } catch (e) {
        if (!GONE.test(code(e))) throw e; // none published: roads.c's own checks are left
      }
      if (/^[0-9a-f]{32}$/.test(want) && (await phone.md5(path(f.partial))).toLowerCase() !== want)
        throw coded("ERR_DAMAGED");
    }
    next.checked = true;
    phone.save(nextFile, JSON.stringify(next));
  }

  async function finish(next: Next) {
    const old = store.get().roads?.file;
    const day = next.files.map((f) => f.day).sort()[0]; // the oldest, for several
    const file = `${next.place.replace(/[^a-z0-9]+/gi, "-")}-${day}.bin`;
    phone.move(path("build/roads.bin"), path(file));
    forget();
    busy = undefined; // so the store's change isn't taken for a stop
    store.roadsReady(next.place, file, day);
    if (old && old !== file) {
      await phone.close(); // only now the new one is in place
      phone.remove(path(old));
    }
  }

  function failed(error: string) {
    store.updateRoads({ status: "failed", waiting: undefined, error });
  }

  async function go() {
    const d = current();
    if (busy || !d || d.status === "failed") return;
    if (mapFirst()) return void (d.waiting !== "map" && store.updateRoads({ waiting: "map" }));
    busy = d.place;
    const me = ++run;
    const live = () => run === me && current()?.place === d.place;
    phone.awake(true);
    try {
      let next = load(d.place);
      if (!next) {
        store.updateRoads({ status: "downloading", waiting: undefined, error: undefined, received: 0, total: 0 });
        next = await plan(d.place);
      }
      if (!next.checked) {
        if (!live()) return;
        const total = next.files.reduce((n, f) => n + f.total, 0);
        store.updateRoads({ status: "downloading", waiting: undefined, error: undefined, total });
        await parts(next, live);
        if (!live()) return;
        store.updateRoads({ status: "checking" });
        await check(next);
      }
      if (!live()) return;
      store.updateRoads({ status: "preparing", waiting: undefined, error: undefined });
      phone.remove(path("build"));
      phone.folder(path("build"));
      await phone.build(
        next.files.map((f) => path(f.partial)),
        path("build"),
      );
      if (live()) await finish(next);
    } catch (e) {
      if (live()) {
        const c = code(e);
        const why = e instanceof Error ? e.message : String(e);
        if (c === NOT_ON_WIFI) store.updateRoads({ waiting: "wifi" });
        else if (c === OFFLINE || (!active && current()?.status === "downloading")) {
          store.updateRoads({ waiting: "internet" });
          if (c === OFFLINE) console.warn(`Road data: ${why}`); // which the note doesn't say, in the phone's log
          // With the app open, it asks again a minute later, as a book does: a network that's there may answer then
          if (active) {
            clearTimeout(later);
            later = setTimeout(resume, again);
          }
        } else if (c === "ERR_DAMAGED" || c === "ERR_UNREADABLE") {
          forget(); // downloaded again from the start next time
          failed(c === "ERR_DAMAGED" ? "The road data came through damaged" : "This version can't read that road data");
        } else if (c === "ERR_ROOM") failed("Not enough free space to prepare it");
        else if (c === "ERR_MEMORY") failed("This phone hasn't the memory to prepare a place this big");
        else if (GONE.test(c)) failed("Geofabrik has no road data for this place right now");
        else failed(why);
      }
    } finally {
      busy = undefined;
      phone.awake(false);
      const now = current();
      if (!now)
        forget(); // stopped
      else if (run !== me && now.status !== "failed" && !now.waiting) void go(); // another place, or mobile data switched
    }
  }

  function changed() {
    const d = current();
    const { cellular } = store.get();
    const map = mapFirst();
    const was = seen;
    seen = { d, cellular, map };
    if (d === was.d && cellular === was.cellular && map === was.map) return;
    if (busy) {
      if (!d || d.place !== busy) {
        // stopped, or another place: what's downloading finishes its part, and what's being prepared stops
        run++;
        phone.stopBuild();
      } else if (cellular !== was.cellular && d.status === "downloading") run++; // then goes on, as the phone now may
    } else if (!d) {
      if (was.d) forget();
    } else if (d.status === "queued" || (d.waiting === "map" && !map) || (d.waiting && cellular !== was.cellular))
      void go();
  }

  function resume() {
    if (active && !busy && current()?.waiting && current()?.waiting !== "map") void go();
  }

  return {
    // Clears away what an earlier run left half done, then carries on with the download under way
    start() {
      const keep = [
        store.get().roads?.file,
        "next.json",
        ...((current() && saved()?.files.map((f) => f.partial)) || []),
      ];
      for (const name of phone.list()) if (!keep.includes(name)) phone.remove(path(name));
      if (!current()) forget();
      seen = { d: current(), cellular: store.get().cellular, map: mapFirst() };
      store.subscribe(changed);
      void go();
    },
    // The app came on screen, or left it
    shown(on: boolean) {
      active = on;
      resume();
    },
    // The phone joined or left a network
    network: resume,
  };
}

function code(e: unknown): string {
  return typeof e === "object" && e !== null && "code" in e ? String((e as { code: unknown }).code) : "";
}

// The folder road data goes in, as a path
export function roadsPath(): string {
  const dir = new Directory(Paths.document, "roads");
  return decodeURI(dir.uri.replace(/^file:\/\//, "")).replace(/\/$/, "");
}

// roads.bin for the place on the phone, as a path, once there is one
export function roadsFile(): string | undefined {
  const roads = kitStore.get().roads;
  return roads && `${roadsPath()}/${roads.file}`;
}

// fetch, given up on after 30 s, answer and all, as Kiwix's lookups are; one that got no answer is OFFLINE
async function within(url: string, method: "GET" | "HEAD") {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), 30_000);
  try {
    const res = await fetch(url, { method, signal: stop.signal });
    return { res, text: method === "GET" ? await res.text() : "" };
  } catch (e) {
    throw coded(OFFLINE, e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
  }
}

// Android asks Geofabrik with its own downloader, as it downloads the parts: React Native's fetch there (OkHttp) failed
// every time it asked Geofabrik on Android's emulator, while the same phone got the map. An iPhone's fetch is the
// phone's own.
function phone(): RoadsPhone {
  const dir = roadsPath();
  const file = (path: string) => new File(`file://${path}`);
  const folder = (path: string) => new Directory(`file://${path}`);
  return {
    dir,
    async head(url) {
      const own = look(url, kitStore.get().cellular);
      if (own) return own;
      const { res } = await within(url, "HEAD");
      const size = Number(res.headers.get("content-length") ?? 0);
      return { url: res.url || url, status: res.status, size, modified: res.headers.get("last-modified") ?? "" };
    },
    async text(url) {
      if (Platform.OS === "android") {
        const temp = `${dir}/next.txt`;
        try {
          await download({ url, path: temp, cellular: kitStore.get().cellular });
          return file(temp).textSync();
        } finally {
          if (file(temp).exists) file(temp).delete();
        }
      }
      const { res, text } = await within(url, "GET");
      if (!res.ok) throw coded(`ERR_HTTP_${res.status}`);
      return text;
    },
    download: (o) => (faked().failing ? Promise.reject(new Error(FAILED)) : download(o)),
    list: () =>
      folder(dir)
        .list()
        .map((f) => f.name),
    size: (path) => (file(path).exists ? file(path).size : -1),
    read: (path) => (file(path).exists ? file(path).textSync() : null),
    save: (path, text) => file(path).writeSync(text),
    move: (from, to) => file(from).moveSync(file(to), { overwrite: true }),
    remove(path) {
      if (file(path).exists) file(path).delete();
      else if (folder(path).exists) folder(path).delete();
    },
    folder: (path) => folder(path).create({ intermediates: true, idempotent: true }),
    md5: (path) => file(path).digest("MD5"),
    build: roadsBuild,
    stopBuild: stopRoads,
    close: closeRoads,
    free: spaceLeft,
    awake: (on) => void (on ? activateKeepAwakeAsync("roads") : deactivateKeepAwake("roads")).catch(() => {}),
  };
}

let started = false;

// Called once the store has loaded
export function startRoads() {
  if (started || Platform.OS === "web") return;
  started = true;
  const p = phone();
  new Directory(`file://${p.dir}`).create({ intermediates: true, idempotent: true });
  excludeFromBackup(p.dir);
  const roads = createRoads(kitStore, p);
  roads.start();
  AppState.addEventListener("change", (s) => roads.shown(s === "active"));
  addNetworkStateListener(() => roads.network());
}

// ------------------------------------------------------------------------------------------------------ the map's trip

// Where the map's directions go, a place picked in search, and where from: where the person is, unless they pick
// a start. going: they asked for the way there; guiding: they're on it, with each turn said as it comes; again: how
// many times they asked for it again. Kept while the app is open.
export type Trip = { to?: Found; from?: Found; going?: boolean; guiding?: boolean; again?: number; mode: RouteMode };

let trip: Trip = { mode: "car" };
const trips = new Set<() => void>();

export const getTrip = () => trip;

export function setTrip(next: Trip) {
  trip = next;
  trips.forEach((l) => l());
}

export function useTrip(): Trip {
  return useSyncExternalStore((l) => {
    trips.add(l);
    return () => void trips.delete(l);
  }, getTrip);
}

// Where the map last found the person, which search finds things near
let lastHere: LonLat | undefined;
export const sawHere = (at: LonLat) => void (lastHere = at);
export const here = () => lastHere;

// ------------------------------------------------------------------------------------------------ words

// A distance as a road sign gives it: miles, or feet under a tenth of a mile; kilometres, or metres under one
export function distance(m: number, imperial: boolean): string {
  if (imperial) {
    const miles = m / 1609.344;
    if (miles >= 0.1) return `${miles < 10 ? Math.round(miles * 10) / 10 : Math.round(miles)} mi`;
    const feet = m * 3.28084;
    return `${feet < 100 ? Math.max(10, Math.round(feet / 10) * 10) : Math.round(feet / 50) * 50} ft`;
  }
  if (m >= 1000) return `${m < 10000 ? Math.round(m / 100) / 10 : Math.round(m / 1000)} km`;
  return `${m < 100 ? Math.max(10, Math.round(m / 10) * 10) : Math.round(m / 50) * 50} m`;
}

// How long a route takes: 5 min, 1 hr 20 min
export function minutes(seconds: number): string {
  const m = Math.max(1, Math.round(seconds / 60));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} hr${m % 60 ? ` ${m % 60} min` : ""}`;
}

const COMPASS = ["north", "northeast", "east", "southeast", "south", "southwest", "west", "northwest"];
const BIG_ROADS = ["motorway", "motorway_link", "trunk", "trunk_link"];

// The road a step goes onto, as its signs name it: a motorway by its number, other roads by their name
function road(s: RouteStep): string {
  const big = BIG_ROADS.includes(s.cls);
  return (big ? s.ref || s.name : s.name || s.ref) || "";
}

const onto = (s: RouteStep) => (road(s) ? ` onto ${road(s)}` : "");
const side = (s: RouteStep) => (s.mod.endsWith("left") ? "left" : s.mod.endsWith("right") ? "right" : "");
const toward = (s: RouteStep) => (s.dest || s.destRef ? ` toward ${s.dest || s.destRef}` : onto(s));

function ordinal(n: number): string {
  const ends = n % 100 >= 11 && n % 100 <= 13 ? "th" : (["th", "st", "nd", "rd"][n % 10] ?? "th");
  return `${n}${ends}`;
}

// What to do at a step, as a sentence: "Turn left onto Main Street"
export function instruction(s: RouteStep): string {
  const lr = side(s);
  switch (s.type) {
    case "depart":
      return `Head ${COMPASS[Math.round(((s.bearing ?? 0) % 360) / 45) % 8]}${road(s) ? ` on ${road(s)}` : ""}`;
    case "arrive":
      return lr ? `Arrive at your destination, on the ${lr}` : "Arrive at your destination";
    case "roundabout":
      return `At the roundabout, take the ${ordinal(Number(s.exit) || 1)} exit${onto(s)}`;
    case "ramp":
      return `Take the ramp${lr ? ` on the ${lr}` : ""}${toward(s)}`;
    case "exit":
      return `Take exit${s.exit ? ` ${s.exit}` : ""}${lr ? ` on the ${lr}` : ""}${toward(s)}`;
    case "merge":
      return `Merge${onto(s)}`;
    case "fork":
      return `Keep ${lr || "straight"}${toward(s)}`;
    case "continue":
      return `Continue${onto(s)}`;
    default:
      switch (s.mod) {
        case "uturn":
          return `Make a U-turn${onto(s)}`;
        case "slight left":
        case "slight right":
          return `Bear ${lr}${onto(s)}`;
        case "sharp left":
        case "sharp right":
          return `Make a sharp ${lr}${onto(s)}`;
        default:
          return lr ? `Turn ${lr}${onto(s)}` : `Continue${onto(s)}`;
      }
  }
}

const PLACE_KINDS: Record<string, string> = { neighbourhood: "Neighborhood" };
const CATS: Record<string, string> = {
  "amenity=fuel": "Gas station",
  "amenity=doctors": "Doctor",
  "healthcare=urgent_care": "Urgent care",
  "shop=chemist": "Drugstore",
  "shop=convenience": "Convenience store",
  "shop=doityourself": "Hardware store",
  "shop=hardware": "Hardware store",
  "man_made=water_well": "Water well",
  "amenity=veterinary": "Vet",
  "amenity=community_centre": "Community center",
};
const sentence = (s: string) => (s.charAt(0).toUpperCase() + s.slice(1)).replace(/_/g, " ");

// What something found is: "Pharmacy", "Gas station", "Town"
export function what(f: Found): string {
  if (f.kind === "place") return PLACE_KINDS[f.place] ?? sentence(f.place);
  if (f.kind === "poi") return CATS[f.cat] ?? sentence(f.cat.slice(f.cat.indexOf("=") + 1));
  return f.kind === "street" ? "Street" : "Address";
}

// Its name: "Testville General Hospital", "101 Main Street", or what it is when it has none
export function foundName(f: Found): string {
  if (f.kind === "address") return `${f.house} ${f.street}`.trim();
  return f.name || what(f);
}

// And the line under it: how far, what it is, and where
export function foundLine(f: Found, imperial: boolean): string {
  const far = f.dist === null ? "" : distance(f.dist, imperial);
  const kind = f.kind === "place" || (f.kind === "poi" && f.name) ? what(f) : "";
  const street = f.street && `${f.house} ${f.street}`.trim();
  const where = f.kind === "address" ? [f.city, f.postcode].filter(Boolean).join(" ") : street || f.city;
  return [far, kind, where].filter(Boolean).join(" · ");
}

// ------------------------------------------------------------------------------------------------ following along

// A fix from the phone's location: heading and speed as it measures them from its movement, when it can
export type Fix = { at: LonLat; accuracy?: number | null; heading?: number | null; speed?: number | null };

// How each way of going is followed. A turn is said `early` metres ahead, or `ahead` seconds at the person's speed if
// that's further, and again as it comes. A fix further from the way than `off` is off it, and one within `there` of
// its end has arrived. `speed`, in metres a second, is for when the phone can't tell.
const GOING: Record<
  RouteMode,
  { early: number; now: number; off: number; there: number; speed: number; ahead: number }
> = {
  car: { early: 250, now: 40, off: 40, there: 30, speed: 13, ahead: 25 },
  bike: { early: 120, now: 20, off: 30, there: 20, speed: 4.5, ahead: 30 },
  foot: { early: 60, now: 12, off: 25, there: 15, speed: 1.4, ahead: 30 },
};

// What's been said of a step so far: how long the road to it is, then the turn ahead, then the turn itself
const LONG = 1;
const EARLY = 2;
const NOW = 3;
const MISSES = 2; // fixes in a row off the way before it's lost

export type Guide = {
  route: Route;
  name: string; // where it goes, for the words on arriving
  cum: number[]; // metres along the way to each of its points
  along: number; // metres along the way the person last was
  said: number[]; // for each step, the last of LONG, EARLY and NOW said
  off: number; // fixes in a row off the way
  first?: number; // metres from the way's start at the first fix
  joined: boolean; // on the way at least once, not just on the way to it
  there: boolean;
};

export type Followed = {
  next: number; // the step coming up, by its place in the route's steps
  toNext: number; // metres to it
  left: number; // metres to the end
  time: number; // seconds to the end, about
  lost: boolean; // off the way: time for a new one from where the person is
  there: boolean; // arrived
  say?: string; // words to say now
};

const M_PER_DEG = 111195; // metres in a degree of latitude, as roads.c has it
const kx = (lat: number) => M_PER_DEG * Math.cos((lat * Math.PI) / 180);
const metres = (a: LonLat, b: LonLat) => Math.hypot((b[0] - a[0]) * kx((a[1] + b[1]) / 2), (b[1] - a[1]) * M_PER_DEG);
// From one bearing to another: right is more than 0, left less, to 180 either way
const turnOf = (from: number, to: number) => ((((to - from + 540) % 360) + 360) % 360) - 180;
const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

// The way to follow, to a place by its name
export function guide(route: Route, name: string): Guide {
  const cum = [0];
  for (let i = 1; i < route.points.length; i++) cum.push(cum[i - 1] + metres(route.points[i - 1], route.points[i]));
  return { route, name, cum, along: 0, said: route.steps.map(() => 0), off: 0, joined: false, there: false };
}

// The nearest point on the stretch of the way ahead to where the person is: how far off it they are, how far along it
// it is, and which way the way goes there
function match(g: Guide, at: LonLat, ahead: number) {
  const pts = g.route.points;
  const x = kx(at[1]);
  let best = { off: Infinity, along: g.along, bearing: 0 };
  for (let k = 0; k + 1 < pts.length; k++) {
    if (g.cum[k + 1] < g.along - 50) continue;
    if (g.cum[k] > g.along + ahead) break;
    const ax = (pts[k][0] - at[0]) * x;
    const ay = (pts[k][1] - at[1]) * M_PER_DEG;
    const dx = (pts[k + 1][0] - pts[k][0]) * x;
    const dy = (pts[k + 1][1] - pts[k][1]) * M_PER_DEG;
    const len = dx * dx + dy * dy;
    const t = len ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / len)) : 0;
    const off = Math.hypot(ax + t * dx, ay + t * dy);
    if (off < best.off)
      best = { off, along: g.cum[k] + t * (g.cum[k + 1] - g.cum[k]), bearing: (Math.atan2(dx, dy) * 180) / Math.PI };
  }
  return best;
}

// A distance as a voice says it: "500 feet", "1 mile", "0.3 miles"
export function spoken(m: number, imperial: boolean): string {
  const [n, unit] = distance(m, imperial).split(" ");
  const one = n === "1";
  const words: Record<string, string> = {
    ft: "feet",
    mi: one ? "mile" : "miles",
    m: one ? "meter" : "meters",
    km: one ? "kilometer" : "kilometers",
  };
  return `${n} ${words[unit]}`;
}

// What to do at a step, as said ahead of it: "turn left onto Main Street", "you'll arrive at Grange Hall"
function ahead(g: Guide, i: number): string {
  const s = g.route.steps[i];
  if (s.type !== "arrive") return lower(instruction(s));
  const lr = side(s);
  const place = g.name || "your destination";
  return lr ? `${place} will be on the ${lr}` : `you'll arrive at ${place}`;
}

// The person's next fix along the way: where they are on it, what's next and how far, and what to say now. It notes
// in the guide what's been said, so each thing is said once.
export function follow(g: Guide, fix: Fix, imperial: boolean): Followed {
  const { route } = g;
  const G = GOING[route.mode];
  const known = fix.speed != null && fix.speed >= 0;
  const speed = known ? (fix.speed as number) : G.speed;
  const early = Math.max(G.early, speed * G.ahead);
  const soon = Math.max(G.now, speed * 5);
  const m = match(g, fix.at, Math.max(500, speed * 30));
  const heading = fix.heading != null && fix.heading >= 0 ? fix.heading : undefined;
  // going the wrong way along it, by car or bike, fast enough for the phone's heading to be right
  const wrong = route.mode !== "foot" && heading !== undefined && known && speed >= 3;
  const on =
    m.off <= G.off + Math.min(fix.accuracy ?? 0, 50) / 2 && !(wrong && Math.abs(turnOf(m.bearing, heading)) > 135);
  const start = metres(fix.at, route.points[0]);
  const first = g.first === undefined;
  if (first) g.first = start;
  if (on) {
    g.joined = true;
    g.along = m.along;
  }
  // Off it once on it; on the way to it until then, unless going away from where it starts
  const away = g.joined ? !on : start > (g.first ?? start) + 2 * G.off;
  g.off = away ? g.off + 1 : 0;

  const steps = route.steps;
  const at = (i: number) => g.cum[Math.min(steps[i].at, g.cum.length - 1)];
  let next = steps.findIndex((_, i) => i > 0 && at(i) > g.along);
  if (next < 0) next = steps.length - 1;
  const toNext = Math.max(0, at(next) - g.along);
  const total = g.cum[g.cum.length - 1];
  const left = Math.max(0, total - g.along);
  const time = route.dist > 0 ? (route.time * left) / route.dist : 0;
  const result = { next, toNext, left, time, lost: g.off >= MISSES && !g.there, there: g.there };
  if (g.there) return result;

  const d = spoken(toNext, imperial);
  // The turn as it comes, with the next one too if it comes right after
  const now = (i: number) => {
    g.said[i] = NOW;
    if (i + 1 >= steps.length || steps[i].dist > Math.max(G.early / 2, speed * 10)) return cap(ahead(g, i));
    g.said[i + 1] = Math.max(g.said[i + 1], EARLY);
    return `${cap(ahead(g, i))}, then ${ahead(g, i + 1)}`;
  };
  let say: string | undefined;
  if (left <= Math.max(G.there, speed * 3) || metres(fix.at, route.to) <= G.there) {
    g.there = true;
    const s = steps[steps.length - 1];
    const lr = s.type === "arrive" ? side(s) : "";
    say = lr
      ? `${cap(g.name || "your destination")} is on the ${lr}`
      : `You've arrived at ${g.name || "your destination"}`;
    return { ...result, lost: false, there: true, say };
  }
  if (first) {
    // Which way to set off, and what comes after: turning around first if the person is going the other way
    const back =
      next === 1 &&
      heading !== undefined &&
      known &&
      speed >= 2 &&
      steps[0].bearing !== undefined &&
      Math.abs(turnOf(heading, steps[0].bearing)) > 120;
    const depart = back ? (route.mode === "car" ? "Make a U-turn when you can" : "Turn around") : instruction(steps[0]);
    if (next > 1) say = undefined;
    else if (toNext <= soon) say = `${depart}, then ${lower(now(1))}`;
    else if (toNext <= early * 1.5) {
      g.said[1] = EARLY;
      say = `${depart}, then in ${d}, ${ahead(g, 1)}`;
    } else {
      g.said[1] = LONG;
      say = back ? `${depart}, then continue for ${d}` : `${depart} for ${d}`;
    }
    if (say) return { ...result, say };
  }
  if (!on || !g.joined) return result;
  if (g.said[next] < NOW && toNext <= soon && steps[next].type !== "arrive") say = now(next);
  else if (g.said[next] < EARLY && toNext <= early) {
    g.said[next] = EARLY;
    say = `In ${d}, ${ahead(g, next)}`;
  } else if (g.said[next] < LONG && toNext > Math.max(1000, 4 * early)) {
    g.said[next] = LONG;
    const on = road(steps[next - 1]);
    say = `Continue${on ? ` on ${on}` : ""} for ${d}`;
  }
  return { ...result, say };
}

// How far the phone has got preparing the road data, 0 to 1, while it is
export function usePreparing(on: boolean): number | undefined {
  const [done, setDone] = useState<number>();
  useEffect(() => {
    if (!on) return;
    const every = setInterval(() => setDone(roadsBuilding()), 1000);
    return () => clearInterval(every);
  }, [on]);
  return on ? done : undefined;
}
