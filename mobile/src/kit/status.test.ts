import { expect, test } from "@jest/globals";

import {
  keepBatch,
  keepPace,
  restartPaces,
  MAP,
  mapLine,
  overall,
  percent,
  ROADS,
  roadsLine,
  statusLine,
  timeLeft,
  together,
} from "./status";
import type { MapDownload, RoadsDownload, State } from "./store";

test("a book waits for Wi-Fi unless mobile data is allowed", () => {
  const item = { status: "queued" as const, received: 0, total: 0 };
  expect(statusLine(item, false, false)).toBe("Waiting for Wi-Fi");
  expect(statusLine(item, false, true)).toBe("Waiting to download");
  expect(statusLine(item, true, false)).toBe("Waiting to download");
  const half = { status: "downloading" as const, received: 4e8, total: 8e8 };
  expect(statusLine(half, false, false)).toBe("Waiting for Wi-Fi · 400 MB of 800 MB");
});

test("with no internet, a book goes on when it's back", () => {
  expect(statusLine({ status: "queued", received: 0, total: 0 }, true, false, undefined, true)).toBe(
    "Starts when the internet's back",
  );
  expect(statusLine({ status: "downloading", received: 1.5e8, total: 4e8 }, true, false, undefined, true)).toBe(
    "150 MB of 400 MB · goes on when the internet's back",
  );
  expect(statusLine({ status: "ready", received: 2e8, total: 2e8 }, true, false, undefined, true)).toBe(
    "Ready · 200 MB",
  );
});

test("downloading, checking, ready and stopped", () => {
  expect(statusLine({ status: "downloading", received: 0, total: 1.8e9 }, true, false)).toBe("Starting");
  expect(statusLine({ status: "downloading", received: 1.2e9, total: 1.8e9 }, true, false)).toBe("1.2 GB of 1.8 GB");
  expect(percent({ status: "downloading", received: 1.2e9, total: 1.8e9 })).toBe(66);
  expect(statusLine({ status: "checking", received: 2e8, total: 2e8 }, true, false)).toBe("Checking the download");
  expect(statusLine({ status: "ready", received: 2e8, total: 2e8 }, true, false)).toBe("Ready · 200 MB");
  // a copy, from a file, another phone or the kit at home, until it's checked against Kiwix's
  const copy = { status: "ready", received: 2e8, total: 2e8, copy: "unchecked" } as const;
  expect(statusLine(copy, true, false)).toBe("Ready · 200 MB · a copy, not checked yet");
  expect(statusLine({ ...copy, copy: "differs" }, true, false)).toBe(
    "Not the same as the original. Touch and hold to download it again.",
  );
  expect(statusLine({ status: "failed", received: 0, total: 0, error: "The phone is full." }, true, false)).toBe(
    "Stopped: The phone is full. Tap to try again.",
  );
});

test("directions: downloaded after the map, then prepared on the phone", () => {
  const d = { place: "p", received: 0, total: 0 };
  expect(roadsLine({ ...d, status: "queued", waiting: "map" })).toBe("Downloads after the map");
  expect(roadsLine({ ...d, status: "queued" })).toBe("Waiting to download");
  expect(roadsLine({ ...d, status: "downloading", received: 4e7, total: 1.46e8 }, "about 1 min left")).toBe(
    "40 MB of 146 MB · about 1 min left",
  );
  expect(roadsLine({ ...d, status: "downloading", received: 4e7, total: 1.46e8, waiting: "wifi" })).toBe(
    "Waiting for Wi-Fi · 40 MB of 146 MB",
  );
  expect(roadsLine({ ...d, status: "checking" })).toBe("Checking the download");
  expect(roadsLine({ ...d, status: "preparing" })).toBe("Preparing");
  expect(roadsLine({ ...d, status: "preparing" }, undefined, 0.456)).toBe("Preparing · 45%");
  expect(roadsLine({ ...d, status: "failed", error: "Not enough free space to prepare it" })).toBe(
    "Stopped: Not enough free space to prepare it. Tap to try again.",
  );
});

test("time left: from the speed over the last two minutes, once a download has gone on a few seconds", () => {
  const state = (received: number): State => ({
    welcomed: true,
    cellular: false,
    items: { a: { status: "downloading", received, total: 1e9 } },
    mapDownload: { place: "p", status: "downloading", received, total: 2e9 },
    roadsDownload: { place: "p", status: "downloading", received, total: 4e8 },
  });
  keepPace(state(0), 0);
  keepPace(state(5e6), 1000); // 5 MB a second
  expect(timeLeft("a", 5e6, 1e9, 1000)).toBeUndefined(); // too soon to tell
  keepPace(state(5e6), 1500); // half a second on: not counted
  for (let s = 2; s <= 5; s++) keepPace(state(s * 5e6), s * 1000);
  expect(timeLeft("a", 25e6, 1e9, 5000)).toBe("about 4 min left");
  expect(timeLeft(MAP, 25e6, 2e9, 5000)).toBe("about 7 min left");
  expect(timeLeft(ROADS, 25e6, 4e8, 5000)).toBe("about 2 min left");
  expect(statusLine({ status: "downloading", received: 25e6, total: 1e9 }, true, false, "about 4 min left")).toBe(
    "25 MB of 1.0 GB · about 4 min left",
  );
  expect(mapLine({ place: "p", status: "downloading", received: 25e6, total: 2e9 }, "about 7 min left")).toBe(
    "25 MB of 2.0 GB · about 7 min left",
  );
  // The app back on screen measures afresh, as does a long silence, a pause (no Wi-Fi) or a download that starts over
  restartPaces();
  keepPace(state(30e6), 60_000);
  expect(timeLeft("a", 30e6, 1e9, 60_000)).toBeUndefined();
  for (let s = 61; s <= 70; s++) keepPace(state(30e6 + (s - 60) * 5e6), s * 1000);
  expect(timeLeft("a", 80e6, 1e9, 70_000)).toBe("about 4 min left");
  keepPace(state(85e6), 400_000);
  expect(timeLeft("a", 85e6, 1e9, 400_000)).toBeUndefined();
  keepPace({ welcomed: true, cellular: false, items: {} }, 401_000);
  expect(timeLeft("a", 85e6, 1e9, 401_000)).toBeUndefined();
});

test("time left for parts that come in whole, many seconds apart: steady, not a part's worth one moment and none the next", () => {
  // Directions for New York and its neighbors: 1.6 GB in 8 MB parts, two at a time, at 400 KB a second, so a pair
  // comes in every 40 seconds, while the books' progress changes the store each second
  const total = 1.6e9;
  const received = (t: number) => Math.floor(t / 40) * 16e6;
  const state = (t: number): State => ({
    welcomed: true,
    cellular: false,
    items: {},
    roadsDownload: { place: "us/new-york", status: "downloading", received: received(t), total },
  });
  const minutes = (left: string) => {
    const [, n, unit] = /^about (\d+) (min|hours?) left$/.exec(left)!;
    return unit === "min" ? +n : 60 * +n;
  };
  for (let t = 0; t <= 600; t++) {
    keepPace(state(t), t * 1000);
    if (t < 160) continue;
    const truth = (total - received(t)) / 4e5 / 60; // about an hour
    const left = minutes(timeLeft(ROADS, received(t), total, t * 1000)!);
    expect(left).toBeGreaterThan(truth * 0.7);
    expect(left).toBeLessThan(truth * 1.4);
  }
  restartPaces();
});

test("the downloads under way, as one: each one in still counts, till they all are", () => {
  const state = (a: number, b: number): State => ({
    welcomed: true,
    cellular: false,
    items: {
      a: { status: a < 100 ? "downloading" : "ready", received: a, total: 100 },
      b: { status: b < 200 ? "downloading" : "ready", received: b, total: 200 },
      old: { status: "ready", received: 50, total: 50 }, // in before these started: not one of them
    },
  });
  expect(overall()).toBeUndefined();
  keepBatch(state(50, 0));
  expect(overall()).toMatchObject({ count: 2, done: 0, received: 50, total: 300 });
  keepBatch(state(100, 20));
  expect(overall()).toMatchObject({ count: 2, done: 1, received: 120, total: 300 });
  expect(overall()!.parts.map((p) => p.title)).toEqual(["a", "b"]);
  keepBatch(state(100, 200));
  expect(overall()).toBeUndefined();
});

test("what Ask waits for: books and the AI, never the map or its directions, which say when they're being prepared", () => {
  const place = "us/rhode-island";
  const state = (book: number, mapDownload?: MapDownload, roadsDownload?: RoadsDownload): State => ({
    welcomed: true,
    cellular: false,
    items: { a: { status: book < 100 ? "downloading" : "ready", received: book, total: 100 } },
    mapDownload,
    roadsDownload,
  });
  const m: MapDownload = { place, status: "downloading", received: 1e8, total: 2e8 };
  const r: RoadsDownload = { place, status: "queued", received: 0, total: 1e8, waiting: "map" };
  keepBatch(state(50, m, r));
  expect(overall()).toMatchObject({ count: 3, done: 0, preparing: false });
  expect(overall(undefined, false)).toMatchObject({ count: 1, done: 0, received: 50, total: 100, preparing: false });
  // The book in: nothing left for Ask, though the map goes on
  keepBatch(state(100, m, r));
  expect(overall(undefined, false)).toBeUndefined();
  expect(overall()).toMatchObject({ count: 3, done: 1, preparing: false });
  // All in, and directions being prepared on the phone: nothing more to download
  keepBatch(state(100, undefined, { ...r, status: "preparing", waiting: undefined, received: 1e8 }));
  expect(overall()).toMatchObject({ count: 3, done: 2, preparing: true });
  expect(overall(undefined, false)).toBeUndefined();
  keepBatch(state(100));
  expect(overall()).toBeUndefined();
});

test("the map and its directions as one download: their sizes add up, and the map's still counts once it's in", () => {
  const at = 1_000_000;
  const place = "us/rhode-island";
  const state = (mapDownload?: MapDownload, roadsDownload?: RoadsDownload): State => ({
    welcomed: true,
    cellular: false,
    items: {},
    mapDownload,
    roadsDownload,
  });
  const m: MapDownload = { place, status: "downloading", received: 1e8, total: 2e8 };
  const r: RoadsDownload = { place, status: "queued", received: 0, total: 1e8, waiting: "map" };
  keepBatch(state(m, r));
  expect(together(m, r, false, undefined, at)).toEqual({
    place,
    kicker: "Downloading",
    line: "100 MB of 300 MB",
    value: 33,
  });
  expect(together({ ...m, waiting: "wifi" }, r, false, undefined, at)?.line).toBe(
    "Waiting for Wi-Fi · 100 MB of 300 MB",
  );
  expect(together(m, r, true, undefined, at)).toMatchObject({ kicker: "Paused", tone: "paused" });
  expect(together({ ...m, status: "failed", error: "The phone is full." }, r, false, undefined, at)).toEqual({
    place,
    kicker: "Stopped",
    tone: "stopped",
    line: "Stopped: The phone is full. Tap to try again.",
    failed: "map",
  });

  // The map in, then directions, counted with it, then prepared on the phone
  const going: RoadsDownload = { place, status: "downloading", received: 5e7, total: 1e8 };
  keepBatch(state(undefined, going));
  expect(together(undefined, going, false, undefined, at)).toEqual({
    place,
    kicker: "Downloading directions",
    line: "250 MB of 300 MB",
    value: 83,
  });
  const preparing: RoadsDownload = { ...going, status: "preparing", received: 1e8 };
  keepBatch(state(undefined, preparing));
  expect(together(undefined, preparing, false, 0.456, at)).toEqual({
    place,
    kicker: "Preparing directions",
    line: "Preparing · 45%",
    value: 45,
  });
  expect(together(undefined, preparing, true, 0.456, at)?.kicker).toBe("Preparing directions"); // offline too
  keepBatch(state());
  expect(together(undefined, undefined, false)).toBeUndefined();

  // Directions alone, with the app started again: only theirs
  const alone: RoadsDownload = { place, status: "queued", received: 0, total: 0 };
  expect(together(undefined, alone, false, undefined, at)).toEqual({
    place,
    kicker: "Waiting",
    tone: "paused",
    line: "Waiting to download",
    value: undefined,
  });
});
