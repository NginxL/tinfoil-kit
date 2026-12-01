import { expect, test } from "@jest/globals";
import { act, renderHook } from "@testing-library/react-native";

import { createStore, store, useKit, type Storage } from "./store";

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

test("past the first screen, and every change is saved", async () => {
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
  s.startOver(true);
  expect(s.get().welcomed).toBe(false);
  expect(Object.keys(s.get().items)).toEqual(["a", "b", "c"]); // kept
});

// Downloads report every book each second: all of it is one change, so screens redraw once, and none when nothing moved
test("several books' progress is one change, and progress that didn't move is none", async () => {
  const disk = memory();
  const s = createStore(disk);
  await s.load();
  s.queueAll(["a", "b", "c"]);
  let changes = 0;
  s.subscribe(() => changes++);
  s.updateMany([
    ["a", { status: "downloading", received: 5, total: 10 }],
    ["b", { status: "downloading", received: 1, total: 10 }],
    ["gone", { received: 3 }],
  ]);
  expect(changes).toBe(1);
  expect(s.get().items.a).toEqual({ status: "downloading", received: 5, total: 10 });
  expect(JSON.parse(disk.text!).items.b.received).toBe(1);
  const before = s.get();
  s.updateMany([["a", { received: 5 }]]);
  s.update("b", { status: "downloading", task: undefined });
  expect(changes).toBe(1);
  expect(s.get()).toBe(before);
  s.update("c", { received: 2 });
  expect(changes).toBe(2);
  expect(s.get().items.a).toBe(before.items.a); // a book that didn't change is the same, for screens that pick it
});

// A screen that picks a part of the state, such as the app's frame by whether the first slides are done, doesn't redraw
// as books download
test("a part of the state redraws its screen when it changes, not with downloads' progress", async () => {
  await act(() => store.load());
  let draws = 0;
  const { result } = await renderHook(() => {
    draws++;
    return useKit((s) => s.welcomed);
  });
  const drawn = draws;
  await act(() => {
    store.queue("progress-test");
    store.update("progress-test", { status: "downloading", received: 1, total: 9 });
  });
  expect(draws).toBe(drawn);
  await act(() => store.welcome([]));
  expect(result.current).toBe(true);
  expect(draws).toBe(drawn + 1);
  await act(() => store.remove("progress-test"));
});
