import { expect, test } from "@jest/globals";

import { keepBatch, keepPace, MAP, mapLine, overall, percent, ROADS, roadsLine, statusLine, timeLeft } from "./status";
import type { State } from "./store";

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

test("time left: from a running average of the speed, once a download has gone on a few seconds", () => {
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
  // A pause (no Wi-Fi, the app away) measures afresh, as does a download that starts over
  keepPace(state(30e6), 60_000);
  expect(timeLeft("a", 30e6, 1e9, 60_000)).toBeUndefined();
  keepPace({ welcomed: true, cellular: false, items: {} }, 61_000);
  expect(timeLeft("a", 30e6, 1e9, 61_000)).toBeUndefined();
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
