/// <reference types="node" />
// Directions and address search: roads.c built for this computer, on a made-up town (test-roads.ts), and the app's
// side of it, which downloads a place's road data, has roads.c prepare it and puts its answers into words (roads.ts)
import { beforeAll, describe, expect, jest, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type { Found, LonLat, Route } from "../../modules/kit-files";
import {
  createRoads,
  distance,
  follow,
  foundLine,
  foundName,
  GEOFABRIK,
  guide,
  instruction,
  minutes,
  spoken,
  type Fix,
  type RoadsPhone,
} from "./roads";
import { createStore, type State } from "./store";
import { at, pbf, town } from "./test-roads";

const C = join(__dirname, "../../modules/kit-files/ios/roads.c");
let work = "";
let bin = "";

// roads.c as the phone builds it, warnings as errors, and with the sanitizers, so that a read past an end fails here.
// Android's headers define far and near away, as old DOS compilers wanted, so a name like those breaks only its build.
beforeAll(() => {
  work = mkdtempSync(join(tmpdir(), "roads-"));
  bin = join(work, "roads");
  const flags = [
    "-O1",
    "-g",
    "-Wall",
    "-Wextra",
    "-Werror",
    "-fsanitize=address,undefined",
    "-fno-sanitize-recover=all",
    "-Dfar=",
    "-Dnear=",
  ];
  execFileSync("cc", [...flags, "-DROADS_CLI", "-o", bin, C, "-lz", "-lm"], { stdio: "inherit" });
  build("town", pbf(town()));
}, 60_000);

const env = { ...process.env, ASAN_OPTIONS: "detect_leaks=0" };

// Builds roads.bin from an extract, or several side by side, into its own folder: undefined once it's there, or what
// went wrong
function build(name: string, extracts: Uint8Array | Uint8Array[], stop?: number): string | undefined {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  const files = [extracts].flat().map((bytes, i) => {
    const file = join(dir, i ? `extract-${i}.osm.pbf` : "extract.osm.pbf");
    writeFileSync(file, bytes);
    return file;
  });
  try {
    execFileSync(bin, ["build", ...files, dir], {
      env: stop === undefined ? env : { ...env, ROADS_STOP: String(stop) },
      encoding: "utf8",
    });
    return undefined;
  } catch (e) {
    return String((e as { stdout: string }).stdout)
      .replace("error: ", "")
      .trim();
  }
}

const run = (...args: string[]) => JSON.parse(execFileSync(bin, args, { env, encoding: "utf8" }));

function route(from: [number, number], to: [number, number], mode = "car", dir = "town"): Route {
  const [a, b] = [at(...from), at(...to)];
  return run("route", join(work, dir), ...[a.lat, a.lon, b.lat, b.lon].map(String), mode);
}

const search = (words: string, near: [number, number] = [2, 1], limit = 10, dir = "town"): Found[] => {
  const p = at(...near);
  return run("search", join(work, dir), words, String(p.lat), String(p.lon), String(limit));
};

const nearest = (kind: string, near: [number, number] = [0, 0]): Found[] => {
  const p = at(...near);
  return run("nearest", join(work, "town"), kind, String(p.lat), String(p.lon), "5");
};

// The town in two, either side of 4th Avenue, as Geofabrik has neighboring states: each with the ways that cross
// into it, whole, and their relations, and with every node of those ways, or with only those on its own side
function halves(whole: boolean) {
  const t = town();
  const lon = new Map(t.nodes.map((n) => [n.id, n.lon]));
  const cut = at(2.75, 0).lon;
  return [(x: number) => x < cut, (x: number) => x >= cut].map((side) => {
    const ways = t.ways.filter((w) => w.nodes.some((id) => lon.has(id) && side(lon.get(id)!)));
    const used = new Set(ways.flatMap((w) => w.nodes));
    const has = new Set(ways.map((w) => w.id));
    return pbf({
      nodes: t.nodes.filter((n) => side(n.lon) || (whole && used.has(n.id))),
      ways,
      relations: t.relations.filter((r) => r.members.some((m) => m.type === "way" && has.has(m.ref))),
    });
  });
}

const turns = (r: Route) => r.steps.map((s) => [s.type, s.mod, s.name || s.ref].filter((x) => x !== "").join(" "));

describe("building", () => {
  test("reads the town", () => {
    expect(run("info", join(work, "town"))).toMatchObject({ restrictions: 1, exits: 1 });
  });

  test("an unsorted extract, or one counted in other units, gives the same routes", () => {
    expect(build("unsorted", pbf(town(), { sorted: false, perBlock: 7 }))).toBeUndefined();
    expect(build("coarse", pbf(town(), { granularity: 1000, compression: "none" }))).toBeUndefined();
    for (const [from, to, mode] of [
      [[0.5, 0], [1, 1.5], "car"],
      [[0, 3.2], [6, 3], "car"],
      [[2, 1.8], [2, 0.2], "bike"],
    ] as [[number, number], [number, number], string][]) {
      const want = route(from, to, mode);
      expect(turns(route(from, to, mode, "unsorted"))).toEqual(turns(want));
      expect(route(from, to, mode, "unsorted").dist).toBeCloseTo(want.dist, 0);
      expect(route(from, to, mode, "coarse").dist).toBeCloseTo(want.dist, -1);
    }
  });

  test("extracts side by side give what one of them all gives, with each road, place and address once", () => {
    expect(build("halves", halves(true))).toBeUndefined();
    expect(build("split", halves(false))).toBeUndefined();
    expect(build("twice", [pbf(town()), pbf(town())])).toBeUndefined();
    const names = (found: Found[]) => found.map((f) => [f.kind, f.name, f.house, f.street].join(" "));
    for (const dir of ["halves", "split", "twice"]) {
      expect(run("info", join(work, dir))).toEqual(run("info", join(work, "town")));
      for (const [from, to] of [
        [
          [0, 3.2],
          [6, 3],
        ],
        [
          [0.5, 0],
          [4, 2],
        ],
      ] as [number, number][][]) {
        expect(turns(route(from, to, "car", dir))).toEqual(turns(route(from, to)));
        expect(route(from, to, "car", dir).dist).toBeCloseTo(route(from, to).dist, 1);
      }
      for (const words of ["Main Street", "Testville", "Riverside Park", "12 East Road"])
        expect(names(search(words, [2, 1], 10, dir))).toEqual(names(search(words)));
    }
  });

  test("a damaged extract, or one it can't read, is refused, leaving nothing behind", () => {
    const good = pbf(town());
    expect(build("cut", good.slice(0, good.length - 40))).toBe("damaged");
    expect(build("empty", new Uint8Array(0))).toBe("damaged");
    expect(build("text", new TextEncoder().encode("<html>Not found</html>"))).toBe("damaged");
    expect(build("zstd", pbf(town(), { compression: "zstd" }))).toBe("unreadable");
    expect(build("history", pbf(town(), { features: ["HistoricalInformation"] }))).toBe("unreadable");
    expect(build("stopped", good, 0.5)).toBe("stopped");
    for (const dir of ["cut", "empty", "text", "zstd", "history", "stopped"])
      expect(readdirSync(join(work, dir))).toEqual(["extract.osm.pbf"]);
    expect(existsSync(join(work, "town", "roads.bin"))).toBe(true);
  });
});

describe("routes", () => {
  test("keep to a turn that isn't allowed by car and by bike, but not on foot", () => {
    const walk = route([0.5, 0], [1, 1.5], "foot");
    expect(turns(walk).slice(0, 2)).toEqual(["depart Main Street", "turn left 2nd Avenue"]);
    for (const mode of ["car", "bike"]) {
      const r = route([0.5, 0], [1, 1.5], mode);
      expect(turns(r)[1]).not.toBe("turn left 2nd Avenue");
      expect(r.dist).toBeGreaterThan(walk.dist + 150);
    }
  });

  test("go one way along a one-way street, except by bike", () => {
    expect(route([2, 1.8], [2, 0.2], "bike").dist).toBeLessThan(350);
    expect(route([2, 1.8], [2, 0.2], "car").dist).toBeGreaterThan(700);
    expect(route([2, 0.2], [2, 1.8], "car").dist).toBeLessThan(350);
  });

  test("stop cars at a bollard, and keep them off paths", () => {
    expect(route([3.2, 2], [3.8, 2], "foot").dist).toBeLessThan(150);
    expect(route([3.2, 2], [3.8, 2], "car").dist).toBeGreaterThan(500);
    const walk = route([0.1, 1.1], [0.9, 1.9], "foot");
    expect(walk.dist).toBeLessThan(250);
    expect(route([0.1, 1.1], [0.9, 1.9], "car").dist).toBeGreaterThan(walk.dist + 100);
  });

  test("count a roundabout's exits", () => {
    expect(route([5, 1], [7.5, 1]).steps).toContainEqual(
      expect.objectContaining({ type: "roundabout", exit: 2, name: "East Road" }),
    );
    expect(route([5, 1], [6, 2.5]).steps).toContainEqual(
      expect.objectContaining({ type: "roundabout", exit: 3, name: "North Road" }),
    );
    expect(route([5, 1], [6, -0.5]).steps).toContainEqual(
      expect.objectContaining({ type: "roundabout", exit: 1, name: "South Road" }),
    );
  });

  test("take the interstate: up the ramp, merge, and off at the exit by its number", () => {
    const r = route([0, 3.2], [6, 3]);
    expect(r.steps.map((s) => s.type)).toEqual(["depart", "ramp", "merge", "exit", "continue", "arrive"]);
    expect(r.steps[2]).toMatchObject({ ref: "I 99" });
    expect(r.steps[3]).toMatchObject({ exit: "12", dest: "North Road" });
    expect(r.steps[4]).toMatchObject({ name: "North Road" });
    expect(r.time).toBeLessThan(120);
  });

  test("draw the way and say where each turn is along it", () => {
    const r = route([0.5, 0], [1, 1.5], "foot");
    const start = at(0.5, 0);
    expect(r.points[0][0]).toBeCloseTo(start.lon, 5);
    expect(r.points[0][1]).toBeCloseTo(start.lat, 5);
    const corner = r.points[r.steps[1].at];
    expect(corner[0]).toBeCloseTo(at(1, 0).lon, 5);
    expect(corner[1]).toBeCloseTo(at(1, 0).lat, 5);
    expect(r.steps.at(-1)).toMatchObject({ type: "arrive", at: r.points.length - 1 });
    expect(r.steps.reduce((sum, s) => sum + s.dist, 0)).toBeCloseTo(r.dist, 0);
  });

  test("start from the nearest road a route can leave by, not one cut off from the rest", () => {
    const r = route([12.2, 0.1], [7.5, 1]);
    expect(r.from[0]).toBeCloseTo(at(8, 0).lon, 4);
    expect(route([8, 0.5], [7.5, 1]).dist).toBeLessThan(300);
  });

  test("say when there's no road near, or no way there", () => {
    const [a, far] = [at(1, 1), at(400, 1)];
    expect(run("route", join(work, "town"), ...[far.lat, far.lon, a.lat, a.lon].map(String), "car")).toEqual({
      error: "from",
    });
    expect(run("route", join(work, "town"), ...[a.lat, a.lon, far.lat, far.lon].map(String), "car")).toEqual({
      error: "to",
    });
    // the interstate west of the ramp can't be got to: a route there ends at the nearest road that can, 1st Avenue's end
    expect(route([1, 1], [-1.5, 4]).to[0]).toBeCloseTo(at(0, 3.8).lon, 4);
  });
});

describe("search", () => {
  const first = (words: string) => search(words)[0];

  test("finds places, streets and points of interest by their words, abbreviated or not", () => {
    expect(first("testville")).toMatchObject({ kind: "place", name: "Testville" });
    expect(first("testv")).toMatchObject({ kind: "place", name: "Testville" });
    expect(first("main st")).toMatchObject({ kind: "street", name: "Main Street", city: "Testville" });
    expect(first("main street")).toMatchObject({ kind: "street", name: "Main Street" });
    expect(first("5th ave")).toMatchObject({ kind: "street", name: "5th Avenue" });
    expect(first("fifth avenue")).toMatchObject({ kind: "street", name: "5th Avenue" });
    expect(first("hospital")).toMatchObject({ kind: "poi", name: "Testville General Hospital" });
    expect(first("bean")).toMatchObject({ name: "Bean There", cat: "amenity=cafe" });
    expect(first("elm")).toMatchObject({ kind: "place", name: "Elm Grove" });
    expect(first("i99")).toMatchObject({ kind: "street", name: "I 99" });
    expect(first("I-99")).toMatchObject({ kind: "street", name: "I 99" });
    expect(first("☕ bean 😀")).toMatchObject({ name: "Bean There" }); // symbols and emoji are spaces
  });

  test("finds what's mapped as a building or an area, at its middle", () => {
    const shop = first("fresh market");
    expect(shop).toMatchObject({ kind: "poi", cat: "shop=supermarket" });
    expect(shop.lat).toBeCloseTo(at(2.5, 2.5).lat, 5);
    expect(shop.lon).toBeCloseTo(at(2.5, 2.5).lon, 5);
    const park = first("riverside park");
    expect(park).toMatchObject({ cat: "leisure=park" });
    expect(park.lat).toBeCloseTo(at(0.5, 1.5).lat, 5);
  });

  test("finds what the kit page's Nearest finds without a name, but not other things without one", () => {
    expect(first("pharmacy")).toMatchObject({ kind: "poi", name: "", cat: "amenity=pharmacy" });
    expect(first("gas")).toMatchObject({ name: "Corner Gas" });
    expect(search("cafe")).toHaveLength(1);
  });

  test("finds addresses by number and street, and the town of one without", () => {
    expect(first("101 main")).toMatchObject({
      kind: "address",
      house: "101",
      street: "Main Street",
      city: "Testville",
    });
    expect(first("103 Main Street, Testville")).toMatchObject({ kind: "address", house: "103" });
    expect(first("110a main st")).toMatchObject({ kind: "address", house: "110A" });
    expect(first("200 oak")).toMatchObject({ kind: "address", house: "200", street: "Oak Street" });
    expect(first("12 east road")).toMatchObject({ kind: "address", house: "12", city: "Elm Grove" });
    expect(first("main 10")).toMatchObject({ kind: "address" });
    expect(search("999 main").filter((f) => f.kind === "address")).toEqual([]);
  });

  test("puts nearer things first, and works without a place to be near", () => {
    const fromWest = search("street", [0, 0]).map((f) => f.name);
    const fromEast = search("street", [4, 2]).map((f) => f.name);
    expect(fromWest).not.toEqual(fromEast);
    const p = at(0, 0);
    const anywhere = run("search", join(work, "town"), "testville", "nan", "nan", "3");
    expect(anywhere[0]).toMatchObject({ name: "Testville", dist: null });
    expect(run("search", join(work, "town"), "", String(p.lat), String(p.lon), "3")).toEqual([]);
    expect(search("zzzz")).toEqual([]);
  });

  test("finds the nearest of a kind", () => {
    expect(nearest("hospital")[0]).toMatchObject({ name: "Testville General Hospital" });
    expect(nearest("drinking_water")[0]).toMatchObject({ cat: "amenity=drinking_water" });
    expect(nearest("gas").map((f) => f.name)).toEqual(["Corner Gas"]);
    // two the app asks for that the kit page's Nearest doesn't offer
    expect(nearest("vet").map((f) => f.name)).toEqual(["Happy Paws"]);
    expect(nearest("community_centre").map((f) => f.name)).toEqual(["Grange Hall"]);
    expect(nearest("volcano")).toEqual([]);
  });
});

// ------------------------------------------------------------------------------------------------ on the phone

const LATEST = `${GEOFABRIK}/north-america/us/alabama/alabama-latest.osm.pbf`; // the town is in Huntsville
const DAY = `${GEOFABRIK}/north-america/us/alabama/alabama-261128.osm.pbf`;
const PART = 100;
const OPTIONS = { part: PART, wait: async () => {} };
const coded = (code: string) => Object.assign(new Error(code), { code });
const md5 = (b: Uint8Array) => createHash("md5").update(b).digest("hex");
const settle = () => new Promise((r) => setTimeout(r, 0));

async function until(done: () => boolean) {
  for (let i = 0; i < 1000 && !done(); i++) await settle();
  expect(done()).toBe(true);
}

// The phone, with Geofabrik as tests want it: the town's extract, by way of -latest, with its MD5; and roads.c itself
// to prepare what came
function fakePhone() {
  const extract = pbf(town());
  const files = new Map<string, Uint8Array>();
  const t = {
    extract,
    files,
    sources: new Map([[DAY, extract]]),
    redirects: new Map([[LATEST, DAY]]),
    wifi: true,
    online: true,
    free: 1e12,
    awake: false,
    damage: (_offset: number) => false, // parts that land as zeros
    allow: Infinity, // parts that go through before the rest wait
    count: 0,
    held: [] as (() => void)[],
    requests: [] as { url: string; offset: number; cellular: boolean }[],
    got: [] as number[], // the offsets of parts that went through
    builds: 0,
    refuse: "", // what roads.c says instead of preparing it
    release() {
      t.allow = Infinity;
      for (const go of t.held.splice(0)) go();
    },
  };
  const phone: RoadsPhone = {
    dir: "/roads",
    async head(url) {
      if (!t.online) throw coded("ERR_OFFLINE");
      const to = t.redirects.get(url) ?? url;
      const src = t.sources.get(to);
      return { url: to, status: src ? 200 : 404, size: src?.length ?? 0, modified: "Sat, 28 Nov 2026 21:20:00 GMT" };
    },
    async text(url) {
      if (!t.online) throw coded("ERR_OFFLINE");
      const src = url.endsWith(".md5") && t.sources.get(url.slice(0, -4));
      if (!src) throw coded("ERR_HTTP_404");
      return `${md5(src)}  ${url.slice(url.lastIndexOf("/") + 1, -4)}\n`;
    },
    async download({ url, path, cellular, offset, length, at: to }) {
      t.requests.push({ url, offset, cellular });
      if (!t.online) throw coded("ERR_OFFLINE");
      if (!t.wifi && !cellular) throw coded("ERR_NOT_ON_WIFI");
      if (t.count++ >= t.allow) await new Promise<void>((go) => t.held.push(go));
      const src = t.sources.get(url);
      if (!src) throw coded("ERR_HTTP_404");
      const bytes = t.damage(offset) ? new Uint8Array(length) : src.slice(offset, offset + length);
      const was = files.get(path);
      if (!was) throw coded("ERR_GONE");
      const out = new Uint8Array(Math.max(was.length, to + bytes.length));
      out.set(was);
      out.set(bytes, to);
      files.set(path, out);
      t.got.push(offset);
      return bytes.length;
    },
    list: () => [...new Set([...files.keys()].map((p) => p.slice("/roads/".length).split("/")[0]))],
    size: (path) => files.get(path)?.length ?? -1,
    read: (path) => (files.has(path) ? new TextDecoder().decode(files.get(path)) : null),
    save: (path, text) => void files.set(path, new TextEncoder().encode(text)),
    move(from, to) {
      const f = files.get(from);
      if (!f) throw new Error(`No ${from}`);
      files.set(to, f);
      files.delete(from);
    },
    remove(path) {
      for (const p of [...files.keys()]) if (p === path || p.startsWith(`${path}/`)) files.delete(p);
    },
    folder: () => {},
    md5: async (path) => md5(files.get(path) ?? new Uint8Array(0)),
    async build(extracts, dir) {
      if (t.refuse) throw coded(t.refuse);
      const name = `phone-${++t.builds}`;
      const failed = build(
        name,
        extracts.map((e) => files.get(e) ?? new Uint8Array(0)),
      );
      if (failed) throw coded(`ERR_${failed.toUpperCase()}`);
      files.set(`${dir}/roads.bin`, readFileSync(join(work, name, "roads.bin")));
    },
    stopBuild: () => {},
    close: async () => {},
    free: () => t.free,
    awake: (on) => void (t.awake = on),
  };
  return { phone, t };
}

async function newStore(state: Partial<State> = { welcomed: true }) {
  let text = JSON.stringify(state);
  const store = createStore({ read: async () => text, write: async (s) => void (text = s) });
  await store.load();
  return store;
}

describe("road data on the phone", () => {
  test("comes with the map, after it: the day's file in parts, checked, prepared, and then deleted", async () => {
    const { phone, t } = fakePhone();
    const store = await newStore();
    createRoads(store, phone, OPTIONS).start();
    store.getMap("us/alabama");
    await until(() => store.get().roadsDownload?.waiting === "map");
    expect(t.requests).toEqual([]);
    store.mapReady("us/alabama", "us-alabama-20261127.pmtiles");
    await until(() => !!store.get().roads);
    expect(store.get().roads).toEqual({ place: "us/alabama", file: "us-alabama-2026-11-28.bin", day: "2026-11-28" });
    expect(store.get().roadsDownload).toBeUndefined();
    expect([...t.files.keys()]).toEqual(["/roads/us-alabama-2026-11-28.bin"]);
    expect(t.requests.every((r) => r.url === DAY && !r.cellular)).toBe(true);
    expect(t.got.sort((a, b) => a - b)).toEqual(
      Array.from({ length: Math.ceil(t.extract.length / PART) }, (_, i) => i * PART),
    );
    expect(t.awake).toBe(false);
    // what roads.c made answers
    expect(route([5, 1], [7.5, 1], "car", `phone-${t.builds}`).steps).toContainEqual(
      expect.objectContaining({ type: "roundabout", exit: 2 }),
    );
    // the map of the same place again doesn't get directions again
    store.getMap("us/alabama");
    expect(store.get().roadsDownload).toBeUndefined();
  });

  test("for a place with another beside it, comes as each one's file, prepared together", async () => {
    const { phone, t } = fakePhone();
    const [west, east] = halves(true);
    const GEORGIA = `${GEOFABRIK}/north-america/us/georgia/georgia-latest.osm.pbf`;
    const GEORGIA_DAY = GEORGIA.replace("latest", "261127");
    t.sources = new Map([
      [DAY, west],
      [GEORGIA_DAY, east],
    ]);
    t.redirects.set(GEORGIA, GEORGIA_DAY);
    const store = await newStore();
    createRoads(store, phone, OPTIONS).start();
    store.getRoads("us/alabama+us/georgia");
    await until(() => !!store.get().roads);
    // named for the oldest of the two
    expect(store.get().roads).toEqual({
      place: "us/alabama+us/georgia",
      file: "us-alabama-us-georgia-2026-11-27.bin",
      day: "2026-11-27",
    });
    expect([...t.files.keys()]).toEqual(["/roads/us-alabama-us-georgia-2026-11-27.bin"]);
    expect(new Set(t.requests.map((r) => r.url))).toEqual(new Set([DAY, GEORGIA_DAY]));
    expect(t.got).toHaveLength(Math.ceil(west.length / PART) + Math.ceil(east.length / PART));
    // a way across where they meet
    expect(turns(route([0, 3.2], [6, 3], "car", `phone-${t.builds}`))).toEqual(turns(route([0, 3.2], [6, 3])));
  });

  test("carries on a download that an earlier version started, as it kept it", async () => {
    const { phone, t } = fakePhone();
    const store = await newStore({
      welcomed: true,
      roadsDownload: { place: "us/alabama", status: "downloading", received: 0, total: 0 },
    });
    t.files.set("/roads/next-old.osm.pbf", t.extract.slice(0, 3 * PART));
    const old = {
      place: "us/alabama",
      url: DAY,
      day: "2026-11-28",
      total: t.extract.length,
      partial: "next-old.osm.pbf",
      done: [0, 1, 2],
    };
    phone.save("/roads/next.json", JSON.stringify(old));
    createRoads(store, phone, OPTIONS).start();
    await until(() => !!store.get().roads);
    expect(t.got).not.toContain(0);
    expect(t.got).toHaveLength(Math.ceil(t.extract.length / PART) - 3);
  });

  test("waits for Wi-Fi unless mobile data is allowed, and carries on where it left off", async () => {
    const { phone, t } = fakePhone();
    const store = await newStore();
    t.allow = 3;
    createRoads(store, phone, OPTIONS).start();
    store.getRoads("us/alabama");
    await until(() => t.held.length > 0);
    t.wifi = false;
    t.release();
    await until(() => store.get().roadsDownload?.waiting === "wifi");
    const { received = 0, total = 0 } = store.get().roadsDownload ?? {};
    expect(received).toBeGreaterThanOrEqual(3 * PART);
    expect(received).toBeLessThan(total);
    store.setCellular(true);
    await until(() => !!store.get().roads);
    expect(new Set(t.got).size).toBe(t.got.length); // no part twice
    expect(t.requests.at(-1)?.cellular).toBe(true);
  });

  test("asks Geofabrik again a minute later while the app is open, when a request got no answer", async () => {
    const { phone, t } = fakePhone();
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    try {
      t.online = false;
      const store = await newStore();
      createRoads(store, phone, { ...OPTIONS, again: 1 }).start();
      store.getRoads("us/alabama");
      await until(() => store.get().roadsDownload?.waiting === "internet");
      expect(warn).toHaveBeenCalledWith("Road data: ERR_OFFLINE"); // why, in the phone's log
      t.online = true;
      await until(() => !!store.get().roads);
    } finally {
      warn.mockRestore();
    }
  });

  test("takes the newest file of the week before when the day's isn't up yet", async () => {
    const { phone, t } = fakePhone();
    const yymmdd = new Date(Date.now() - 864e5).toISOString().slice(2, 10).replace(/-/g, "");
    const older = DAY.replace("261128", yymmdd);
    t.sources = new Map([[older, t.extract]]);
    const store = await newStore();
    createRoads(store, phone, OPTIONS).start();
    store.getRoads("us/alabama");
    await until(() => !!store.get().roads);
    expect(store.get().roads?.day).toBe(`20${yymmdd.slice(0, 2)}-${yymmdd.slice(2, 4)}-${yymmdd.slice(4)}`);
    expect(t.requests.every((r) => r.url === older)).toBe(true);
  });

  test("refuses road data that isn't Geofabrik's, and downloads it all again when asked", async () => {
    const { phone, t } = fakePhone();
    t.damage = (offset) => offset === 2 * PART;
    const store = await newStore();
    createRoads(store, phone, OPTIONS).start();
    store.getRoads("us/alabama");
    await until(() => store.get().roadsDownload?.status === "failed");
    expect(store.get().roadsDownload?.error).toBe("The road data came through damaged");
    expect([...t.files.keys()]).toEqual([]);
    expect(t.builds).toBe(0);
    t.damage = () => false;
    t.got = [];
    store.getRoads("us/alabama");
    await until(() => !!store.get().roads);
    expect(t.got).toHaveLength(Math.ceil(t.extract.length / PART));
  });

  test("says when roads.c can't prepare it, keeping the download for another try", async () => {
    const { phone, t } = fakePhone();
    t.refuse = "ERR_ROOM";
    const store = await newStore();
    createRoads(store, phone, OPTIONS).start();
    store.getRoads("us/alabama");
    await until(() => store.get().roadsDownload?.status === "failed");
    expect(store.get().roadsDownload?.error).toBe("Not enough free space to prepare it");
    const requests = t.requests.length;
    t.refuse = "";
    store.getRoads("us/alabama");
    await until(() => !!store.get().roads);
    expect(t.requests).toHaveLength(requests); // prepared from what came before
  });

  test("stops, deleting what came, and says when the phone hasn't the room", async () => {
    const { phone, t } = fakePhone();
    t.allow = 2;
    const store = await newStore();
    createRoads(store, phone, OPTIONS).start();
    store.getRoads("us/alabama");
    await until(() => t.held.length > 0);
    store.stopRoads();
    t.release();
    await until(() => t.files.size === 0);
    t.free = 1000;
    store.getRoads("us/alabama");
    await until(() => store.get().roadsDownload?.status === "failed");
    expect(store.get().roadsDownload?.error).toMatch(/^Not enough free space for its \d+ MB$/);
  });
});

describe("words", () => {
  test("distances as road signs give them, and how long", () => {
    expect([30, 150, 2.34 * 1609.344, 12.6 * 1609.344].map((m) => distance(m, true))).toEqual([
      "100 ft",
      "500 ft",
      "2.3 mi",
      "13 mi",
    ]);
    expect([44, 240, 1234, 15400].map((m) => distance(m, false))).toEqual(["40 m", "250 m", "1.2 km", "15 km"]);
    expect([20, 600, 3600, 4800].map(minutes)).toEqual(["1 min", "10 min", "1 hr", "1 hr 20 min"]);
  });

  test("each turn as a sentence", () => {
    const say = (from: [number, number], to: [number, number], mode = "car") =>
      route(from, to, mode).steps.map(instruction);
    expect(say([0, 3.2], [6, 3])).toEqual([
      "Head north on 1st Avenue",
      "Take the ramp on the right",
      "Merge onto I 99",
      "Take exit 12 on the right toward North Road",
      "Continue onto North Road",
      "Arrive at your destination",
    ]);
    expect(say([5, 1], [7.5, 1])).toEqual([
      "Head east on Oak Street",
      "At the roundabout, take the 2nd exit onto East Road",
      "Arrive at your destination",
    ]);
    expect(say([0.5, 0], [1, 1.5], "foot")).toEqual([
      "Head east on Main Street",
      "Turn left onto 2nd Avenue",
      "Arrive at your destination",
    ]);
  });

  test("what search finds: its name, how far, what it is and where", () => {
    const say = (words: string, imperial = true) => {
      const f = search(words, [0, 0])[0];
      return [foundName(f), foundLine(f, imperial)];
    };
    expect(say("101 main")).toEqual(["101 Main Street", "0.2 mi · Testville 35801"]);
    expect(say("testville")).toEqual(["Testville", "0.3 mi · Town"]);
    expect(say("main st")).toEqual(["Main Street", "0.1 mi · Testville"]);
    expect(say("hospital")).toEqual(["Testville General Hospital", "0.5 mi · Hospital · Testville"]);
    expect(say("hospital", false)).toEqual(["Testville General Hospital", "750 m · Hospital · Testville"]);
    expect(say("pharmacy")).toEqual(["Pharmacy", "0.2 mi · Testville"]); // it has no name
    expect(say("bean")).toEqual(["Bean There", "0.1 mi · Cafe · Testville"]);
    expect(say("vet")[1]).toMatch(/ · Vet · Testville$/);
    expect(say("community center")).toEqual(["Grange Hall", expect.stringMatching(/ · Community center · Testville$/)]);
  });
});

describe("following along", () => {
  // Fixes every `every` metres along a route's line, as a phone moving along it at `speed` gives them
  const M = 111195;
  const metres = (a: LonLat, b: LonLat) =>
    Math.hypot((b[0] - a[0]) * M * Math.cos((((a[1] + b[1]) / 2) * Math.PI) / 180), (b[1] - a[1]) * M);
  function fixes(points: LonLat[], every: number, speed?: number): Fix[] {
    const out: Fix[] = [];
    let base = 0;
    let next = 0;
    for (let k = 0; k + 1 < points.length; k++) {
      const [a, b] = [points[k], points[k + 1]];
      const l = metres(a, b);
      const dx = (b[0] - a[0]) * Math.cos((a[1] * Math.PI) / 180);
      const heading = ((Math.atan2(dx, b[1] - a[1]) * 180) / Math.PI + 360) % 360;
      for (; next <= base + l; next += every) {
        const t = l ? (next - base) / l : 0;
        out.push({ at: [a[0] + t * (b[0] - a[0]), a[1] + t * (b[1] - a[1])], accuracy: 5, heading, speed });
      }
      base += l;
    }
    return [...out, { at: points[points.length - 1], accuracy: 5, speed }];
  }
  const lonlat = (x: number, y: number): LonLat => [at(x, y).lon, at(x, y).lat];
  // What's said, following a route along its line, with what was coming up and how far when it was
  function said(r: Route, name: string, every: number, speed?: number) {
    const g = guide(r, name);
    return fixes(r.points, every, speed)
      .map((f) => follow(g, f, true))
      .filter((f) => f.say)
      .map((f) => f.say);
  }

  test("says how long the road is, each turn ahead and as it comes, and where the place is on arriving", () => {
    expect(said(route([0.5, 0], [1, 1.5], "foot"), "Grange Hall", 5, 1.4)).toEqual([
      "Head east on Main Street for 350 feet",
      "In 200 feet, turn left onto 2nd Avenue",
      "Turn left onto 2nd Avenue",
      "In 200 feet, you'll arrive at Grange Hall",
      "You've arrived at Grange Hall",
    ]);
    expect(said(route([0.5, 0], [3.5, 1.5]), "Testville General Hospital", 10, 13)).toEqual([
      "Head east on Main Street, then in 0.2 miles, turn left onto 3rd Avenue",
      "Turn left onto 3rd Avenue",
      "In 0.1 miles, turn right onto Oak Street",
      "Turn right onto Oak Street",
      "In 0.2 miles, Testville General Hospital will be on the left",
      "Testville General Hospital is on the left",
    ]);
    expect(said(route([5, 1], [7.5, 1]), "", 10, 10)).toEqual([
      "Head east on Oak Street, then in 400 feet, at the roundabout, take the 2nd exit onto East Road",
      "At the roundabout, take the 2nd exit onto East Road",
      "In 0.2 miles, you'll arrive at your destination",
      "You've arrived at your destination",
    ]);
  });

  test("says further ahead the faster the person goes, and two turns at once when one comes right after the other", () => {
    expect(said(route([0, 3.2], [6, 3]), "Exit 12", 10, 25)).toEqual([
      "Head north on 1st Avenue, then take the ramp on the right, then merge onto I 99",
      "Merge onto I 99",
      "In 0.4 miles, take exit 12 on the right toward North Road",
      "Take exit 12 on the right toward North Road, then continue onto North Road",
      "Continue onto North Road, then you'll arrive at Exit 12",
      "You've arrived at Exit 12",
    ]);
  });

  test("says how far and how long is left, and what's next", () => {
    const r = route([0.5, 0], [3.5, 1.5]);
    const g = guide(r, "Testville General Hospital");
    const f = follow(g, { at: lonlat(1.5, 0), accuracy: 5, heading: 90, speed: 13 }, true);
    expect(f).toMatchObject({ next: 1, lost: false, there: false });
    expect(f.toNext).toBeCloseTo(100, -1);
    expect(f.left).toBeCloseTo(r.dist - 200, -1);
    expect(f.time).toBeCloseTo((r.time * f.left) / r.dist, 3);
  });

  test("is lost two fixes off the way, but not on the way to where it starts unless going away from it", () => {
    const r = route([0.5, 0], [1, 1.5], "foot");
    const g = guide(r, "Grange Hall");
    // on east along Main Street, past the corner
    const past = fixes([lonlat(0.5, 0), lonlat(2, 0)], 5, 1.4).map((f) => ({ f, out: follow(g, f, true) }));
    const lost = past.findIndex((p) => p.out.lost);
    expect(past.slice(0, lost).every((p) => !p.out.lost)).toBe(true);
    expect(metres(past[lost].f.at, lonlat(1, 0))).toBeGreaterThan(25);
    expect(metres(past[lost].f.at, lonlat(1, 0))).toBeLessThan(40);
    expect(past.slice(lost).every((p) => p.out.lost && !p.out.say)).toBe(true);
    // from 60 m off the road, to it, and away from it
    const toward = guide(r, "Grange Hall");
    expect([0.3, 0.2, 0.1, 0.05, 0.02].map((y) => follow(toward, { at: lonlat(0.5, y) }, true).lost)).not.toContain(
      true,
    );
    const away = guide(r, "Grange Hall");
    expect([0.3, 0.4, 0.5, 0.6, 0.7].map((y) => follow(away, { at: lonlat(0.5, y) }, true).lost)).toEqual([
      false,
      false,
      false,
      false,
      true,
    ]);
  });

  test("starts with a U-turn when the person is going the other way", () => {
    const g = guide(route([0.5, 0], [3.5, 1.5]), "Testville General Hospital");
    expect(follow(g, { at: lonlat(0.5, 0), heading: 270, speed: 10 }, true).say).toBe(
      "Make a U-turn when you can, then in 0.2 miles, turn left onto 3rd Avenue",
    );
    const walk = guide(route([0.5, 0], [1, 1.5], "foot"), "Grange Hall");
    expect(follow(walk, { at: lonlat(0.5, 0), heading: 270, speed: 2 }, true).say).toBe(
      "Turn around, then continue for 350 feet",
    );
  });

  test("counts a car going the wrong way along the way as off it", () => {
    const r = route([0.5, 0], [3.5, 1.5]);
    const g = guide(r, "Testville General Hospital");
    follow(g, { at: lonlat(0.5, 0), heading: 90, speed: 10 }, true);
    const back = [1.5, 1.4].map((x) => follow(g, { at: lonlat(x, 0), heading: 90, speed: 10 }, true));
    expect(back.map((f) => f.lost)).toEqual([false, false]);
    const wrong = [1.3, 1.2].map((x) => follow(g, { at: lonlat(x, 0), heading: 270, speed: 10 }, true));
    expect(wrong.map((f) => f.lost)).toEqual([false, true]);
  });

  test("says distances in words", () => {
    expect([30, 150, 1609.344, 2.34 * 1609.344].map((m) => spoken(m, true))).toEqual([
      "100 feet",
      "500 feet",
      "1 mile",
      "2.3 miles",
    ]);
    expect([44, 1000, 1234].map((m) => spoken(m, false))).toEqual(["40 meters", "1 kilometer", "1.2 kilometers"]);
  });
});
