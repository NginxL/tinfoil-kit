/// <reference types="node" />
// Directions and address search, from roads.c built for this computer, on a made-up town (test-roads.ts)
import { beforeAll, describe, expect, test } from "@jest/globals";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { at, pbf, town } from "./test-roads";

const C = join(__dirname, "../../modules/kit-files/ios/roads.c");
let work = "";
let bin = "";

type Step = { type: string; mod: string; name: string; ref: string; exit: string | number; dist: number; at: number };
type Route = {
  mode: string;
  dist: number;
  time: number;
  from: number[];
  to: number[];
  points: number[][];
  steps: Step[];
};
type Found = {
  kind: string;
  name: string;
  cat: string;
  house: string;
  street: string;
  city: string;
  lat: number;
  lon: number;
  dist: number | null;
};

// roads.c as the phone builds it, warnings as errors, and with the sanitizers, so that a read past an end fails here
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
  ];
  execFileSync("cc", [...flags, "-DROADS_CLI", "-o", bin, C, "-lz", "-lm"], { stdio: "inherit" });
  build("town", pbf(town()));
}, 60_000);

const env = { ...process.env, ASAN_OPTIONS: "detect_leaks=0" };

// Builds roads.bin from an extract into its own folder: undefined once it's there, or what went wrong
function build(name: string, bytes: Uint8Array, stop?: number): string | undefined {
  const dir = join(work, name);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "extract.osm.pbf"), bytes);
  try {
    execFileSync(bin, ["build", join(dir, "extract.osm.pbf"), dir], {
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
    expect(nearest("volcano")).toEqual([]);
  });
});
