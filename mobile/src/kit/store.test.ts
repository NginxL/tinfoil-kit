import { expect, test } from "@jest/globals";

import { createStore, type Storage } from "./store";

function memory(text: string | null = null): Storage & { text: string | null } {
  const m = {
    text,
    read: async () => m.text,
    write: async (t: string) => {
      m.text = t;
    },
  };
  return m;
}

test("starts on the first screen, with mobile data off", async () => {
  const s = createStore(memory());
  await s.load();
  expect(s.loaded()).toBe(true);
  expect(s.get()).toEqual({ welcomed: false, cellular: false, items: {} });
});

test("past the first screen, the guide opens, and every change is saved", async () => {
  const disk = memory();
  const s = createStore(disk);
  await s.load();
  s.welcome(["a", "b"]);
  expect(s.get().welcomed).toBe(true);
  expect(Object.keys(s.get().items)).toEqual(["a", "b"]);
  s.update("a", { status: "ready", received: 10, total: 10 });
  s.remove("b");
  s.setCellular(true);
  const again = createStore(disk);
  await again.load();
  expect(again.get()).toEqual({
    welcomed: true,
    guide: "open", // the download guide opens next
    cellular: true,
    items: { a: { status: "ready", received: 10, total: 10 } },
  });
});

test("an unreadable file starts over", async () => {
  const s = createStore(memory("{not json"));
  await s.load();
  expect(s.get().welcomed).toBe(false);
});

test("queueing twice keeps the first", async () => {
  const s = createStore(memory());
  await s.load();
  s.queue("a");
  s.update("a", { status: "downloading", received: 5 });
  s.queue("a");
  expect(s.get().items.a.status).toBe("downloading");
});

test("a new place's map brings its directions, and stopping it stops them; the same place's newer map doesn't", async () => {
  const s = createStore(memory());
  await s.load();
  s.getMap("a");
  expect(s.get().roadsDownload).toEqual({ place: "a", status: "queued", received: 0, total: 0 });
  s.stopMap();
  expect(s.get().roadsDownload).toBeUndefined();
  s.getMap("a");
  s.mapReady("a", "a.pmtiles");
  s.roadsReady("a", "a.bin", "2026-11-28");
  s.getMap("a"); // its newest map: it has directions
  expect(s.get().roadsDownload).toBeUndefined();
  s.stopMap();
  s.forgetRoads();
  s.getRoads("a"); // asked for apart from the map, which then updates: stopping that leaves them be
  s.getMap("a");
  s.stopMap();
  expect(s.get().roadsDownload).toMatchObject({ place: "a" });
  s.getMap("b"); // another place: its directions, in place of these
  expect(s.get().roadsDownload).toMatchObject({ place: "b" });
});

test("the guide's books come in one go, each in the size picked, keeping any already there", async () => {
  const s = createStore(memory());
  await s.load();
  s.queue("a");
  s.update("a", { status: "ready" });
  s.queueAll(["a", "b", "c"], { b: "b_maxi" });
  expect(s.get().items).toEqual({
    a: { status: "ready", received: 0, total: 0 },
    b: { status: "queued", received: 0, total: 0, edition: "b_maxi" },
    c: { status: "queued", received: 0, total: 0 },
  });
  s.setGuide("done");
  s.startOver(true);
  expect(s.get().guide).toBeUndefined();
});
