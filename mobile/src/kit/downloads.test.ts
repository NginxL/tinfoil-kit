import { afterEach, beforeEach, expect, jest, test } from "@jest/globals";

import type { BookOptions, BookState } from "../../modules/kit-files";

import { catalog, lookFor, MODEL } from "./catalog";
import { createDownloads, type Phone } from "./downloads";
import { fake } from "./qa";
import { createStore } from "./store";

const [a, b, c] = catalog;
const SUM = "ab".repeat(32);
const zim = (id: string) => `${lookFor(catalog.find((x) => x.id === id)!)[0]}_2026-10.zim`;

// The phone's downloader and its records: what it has is what books() lists, until stopped or forgotten.
function fakePhone() {
  const phone = {
    library: "/docs/library",
    online: true,
    published: true,
    space: 100e9,
    failing: undefined as string | undefined, // why start() fails
    started: [] as BookOptions[],
    stopped: [] as string[],
    forgotten: [] as string[],
    has: new Map<string, BookState>(),
    files: new Set<string>(),
    start: async (o: BookOptions) => {
      if (phone.failing) throw new Error(phone.failing);
      phone.started.push(o);
      phone.has.set(o.id, { id: o.id, book: o.book, state: "downloading", cellular: o.cellular, received: 0 });
    },
    stop: (id: string) => {
      phone.stopped.push(id);
      phone.has.delete(id);
    },
    forget: (id: string) => {
      phone.forgotten.push(id);
      phone.has.delete(id);
    },
    books: async () => [...phone.has.values()],
    find: async (editions: string[]) => {
      if (!phone.online) throw new TypeError("Network request failed");
      const name = editions[0];
      return phone.published
        ? { name, date: "2026-10", file: `${name}_2026-10.zim`, url: `https://k/${name}.zim`, bytes: 5e8 }
        : undefined;
    },
    sum: SUM as string | undefined, // what Kiwix says each file adds up to
    asked: [] as string[], // the files whose sum was asked for
    checksum: async (url: string) => {
      if (!phone.online) throw new TypeError("Network request failed");
      phone.asked.push(url);
      return phone.sum;
    },
    free: () => phone.space,
    exists: (p: string) => phone.files.has(p),
    delete: (p: string) => void phone.files.delete(p),
  };
  return phone;
}

type FakePhone = ReturnType<typeof fakePhone>;

const settle = () => new Promise<void>((r) => setImmediate(() => r()));

// Time passes, long enough for the app to look at the downloads again
async function later(ms = 1000) {
  await jest.advanceTimersByTimeAsync(ms);
  await settle();
}

// The phone's downloader moves one on
function set(phone: FakePhone, id: string, to: Partial<BookState>) {
  phone.has.set(id, { ...phone.has.get(id)!, ...to });
}

async function setup(state = {}) {
  const store = createStore({ read: async () => JSON.stringify(state), write: async () => {} });
  await store.load();
  const phone = fakePhone();
  const downloads = createDownloads(store, phone as Phone);
  return { store, phone, downloads };
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ["queueMicrotask", "nextTick", "setImmediate"] });
});
afterEach(() => {
  jest.useRealTimers();
});

test("a book downloads over Wi-Fi only, then the phone checks it and puts it on the shelf", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  store.queue(a.id);
  await settle();
  const [o] = phone.started;
  expect(o).toMatchObject({
    book: a.id,
    title: a.title,
    url: `https://k/${lookFor(a)[0]}.zim`,
    incoming: `/docs/library/incoming/${zim(a.id)}`,
    path: `/docs/library/${zim(a.id)}`,
    sha256: SUM,
    cellular: false,
  });
  expect(store.get().items[a.id]).toMatchObject({ status: "downloading", total: 5e8, sha256: SUM, task: o.id });

  set(phone, o.id, { received: 2e8, total: 4.9e8 });
  await later();
  expect(store.get().items[a.id]).toMatchObject({ status: "downloading", received: 2e8, total: 4.9e8 });

  set(phone, o.id, { state: "downloaded" });
  await later();
  expect(store.get().items[a.id]).toMatchObject({ status: "checking", received: 4.9e8 });

  set(phone, o.id, { state: "ready" });
  await later();
  expect(store.get().items[a.id]).toMatchObject({ status: "ready", received: 4.9e8, file: zim(a.id), task: undefined });
  expect(phone.forgotten).toEqual([o.id]);
  await later();
  expect(jest.getTimerCount()).toBe(0); // nothing going: it stops looking
});

test("the AI a phone downloads comes as a book does, from its publisher, checked by the sum the app carries", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  store.queue(MODEL.id);
  await settle();
  const [o] = phone.started;
  expect(o).toMatchObject({
    book: MODEL.id,
    title: "AI for this phone",
    url: MODEL.url,
    incoming: `/docs/library/incoming/${MODEL.file}`,
    path: `/docs/library/${MODEL.file}`,
    sha256: MODEL.sha256,
    cellular: false,
  });
  expect(MODEL.url).toMatch(
    /^https:\/\/huggingface\.co\/litert-community\/.+\/resolve\/[0-9a-f]{40}\/gemma-4-E2B-it\.litertlm$/,
  );
  expect(phone.asked).toEqual([]); // nothing asked of Kiwix

  phone.space = MODEL.bytes; // without room for it and some to spare, it stops and says so
  downloads.remove(MODEL.id);
  store.queue(MODEL.id);
  await settle();
  expect(store.get().items[MODEL.id]).toMatchObject({
    status: "failed",
    error: "Not enough free space for its 2.6 GB",
  });
});

test("a download that failed says why, and can be tried again", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  store.queue(a.id);
  await settle();
  set(phone, phone.started[0].id, { state: "failed", error: "It came through damaged" });
  await later();
  expect(store.get().items[a.id]).toMatchObject({
    status: "failed",
    error: "It came through damaged",
    task: undefined,
  });
  expect(phone.forgotten).toEqual([phone.started[0].id]);

  store.retry(a.id);
  await settle();
  expect(phone.started).toHaveLength(2);
  expect(store.get().items[a.id]).toMatchObject({ status: "downloading", task: phone.started[1].id });
});

test("a book waits while Kiwix can't be reached, and asks again", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  phone.online = false;
  store.queue(a.id);
  await settle();
  expect(store.get().items[a.id].status).toBe("queued");
  phone.online = true;
  store.queue(b.id); // other changes don't make it ask again straight away
  await settle();
  expect(phone.started.map((o) => o.book)).toEqual([b.id]);
  downloads.wake(); // back in the app, or another network
  await settle();
  expect(phone.started.map((o) => o.book)).toEqual([b.id, a.id]);
});

test("allowing mobile data starts the downloads again with it, and so does taking it away", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  store.queue(a.id);
  await settle();
  store.setCellular(true);
  await later();
  expect(phone.stopped).toEqual([phone.started[0].id]);
  expect(phone.started[1]).toMatchObject({ book: a.id, cellular: true });
  store.setCellular(false);
  await later();
  expect(phone.stopped).toEqual([phone.started[0].id, phone.started[1].id]);
  expect(phone.started[2]).toMatchObject({ book: a.id, cellular: false });
});

test("a removed book's download stops", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  store.queue(a.id);
  await settle();
  store.remove(a.id);
  await later();
  expect(phone.stopped).toEqual([phone.started[0].id]);
});

test("what Kiwix doesn't publish, doesn't fit, or the phone can't start, stops with the reason", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  phone.published = false;
  store.queue(a.id);
  await settle();
  expect(store.get().items[a.id]).toMatchObject({ status: "failed", error: "Kiwix doesn't publish it at the moment" });
  phone.published = true;
  phone.space = 9e8;
  store.queue(b.id);
  await settle();
  expect(store.get().items[b.id]).toMatchObject({ status: "failed", error: "Not enough free space for its 500 MB" });
  phone.space = 100e9;
  phone.failing = "Not a web address";
  store.queue(c.id);
  await settle();
  expect(store.get().items[c.id]).toMatchObject({ status: "failed", error: "Not a web address", task: undefined });
  expect(phone.started).toHaveLength(0);
});

test("on the next start: what finished while the app was closed is taken in, lost downloads start again", async () => {
  const item = { received: 1, total: 5e8, sha256: SUM };
  const { store, phone, downloads } = await setup({
    welcomed: true,
    cellular: false,
    items: {
      [a.id]: { ...item, status: "downloading", file: zim(a.id), task: "a@2" },
      [b.id]: { ...item, status: "downloading", file: zim(b.id), task: "b@1" },
      [c.id]: { ...item, status: "checking", file: zim(c.id), task: "c@1" },
    },
  });
  const done = { book: a.id, cellular: false };
  phone.has.set("a@2", { ...done, id: "a@2", state: "ready" });
  phone.has.set("a@1", { ...done, id: "a@1", state: "failed", error: "Stopped" }); // an earlier try's outcome
  phone.has.set("x@1", { id: "x@1", book: "gone", state: "downloading", cellular: false });
  phone.files.add(`/docs/library/${zim(c.id)}`); // filed just before its record was written

  await downloads.start();
  await settle();
  expect(store.get().items[a.id]).toMatchObject({ status: "ready", received: 5e8 });
  expect(store.get().items[c.id]).toMatchObject({ status: "ready", received: 5e8 });
  expect(phone.forgotten.sort()).toEqual(["a@1", "a@2"]);
  expect(phone.stopped).toEqual(["x@1"]);
  expect(phone.started.map((o) => o.book)).toEqual([b.id]); // b's download was lost: it starts over
  expect(store.get().items[b.id]).toMatchObject({ status: "downloading", task: phone.started[0].id });
});

test("a book comes off the phone with its file, and one still downloading stops", async () => {
  const { store, phone, downloads } = await setup();
  await downloads.start();
  store.queue(a.id);
  store.queue(b.id);
  await settle();
  const [oa, ob] = phone.started;
  set(phone, oa.id, { state: "ready" });
  phone.files.add(`/docs/library/${zim(a.id)}`);
  await later();
  expect(store.get().items[a.id].status).toBe("ready");

  downloads.remove(a.id);
  expect(store.get().items[a.id]).toBeUndefined();
  expect(phone.files.has(`/docs/library/${zim(a.id)}`)).toBe(false);

  downloads.remove(b.id);
  await later();
  expect(store.get().items[b.id]).toBeUndefined();
  expect(phone.stopped).toEqual([ob.id]);
});

test("a book from the kit at home comes from the kit, with its code, over its Wi-Fi only, checked by its sum", async () => {
  const home = { name: "Kitchen Mac", address: "192.168.1.20:8000", code: "48217736" };
  const { store, phone, downloads } = await setup({ home, cellular: true });
  await downloads.start();
  const from = { path: "downloads/library/medicine_en_all_2026-10.zim", bytes: 7e7, sha256: "cd".repeat(32) };
  store.copy(b.id, from);
  await settle();
  const [o] = phone.started;
  expect(o).toMatchObject({
    book: b.id,
    url: "http://192.168.1.20:8000/data/files/downloads/library/medicine_en_all_2026-10.zim",
    path: "/docs/library/medicine_en_all_2026-10.zim",
    sha256: from.sha256,
    cellular: false, // though mobile data is allowed: the kit is on the Wi-Fi
    headers: { Authorization: "Bearer 48217736" },
  });
  expect(store.get().items[b.id]).toMatchObject({ status: "downloading", total: 7e7, from });
  await later();
  expect(phone.stopped).toEqual([]); // and it isn't started again for mobile data

  // a kit that speaks TLS: to its address over https, held to its key
  const pin = "p".repeat(43);
  store.setHome({ ...home, key: "tk_" + "k".repeat(43), pin });
  store.copy(a.id, { ...from, path: "downloads/library/survival_en_2026-05.zim" });
  await settle();
  expect(phone.started.at(-1)).toMatchObject({
    book: a.id,
    url: "https://192.168.1.20:8000/data/files/downloads/library/survival_en_2026-05.zim",
    headers: { Authorization: `Bearer tk_${"k".repeat(43)}` },
    pin,
  });

  store.setHome(undefined);
  store.copy(c.id, from);
  await settle();
  expect(store.get().items[c.id]).toMatchObject({ status: "failed", error: expect.stringMatching(/forgotten/) });
});

test("a copy is checked against Kiwix's sum for its file once the phone can reach Kiwix, then it's as a download", async () => {
  const { store, phone, downloads } = await setup();
  phone.online = false; // on the kit's Wi-Fi, say, without the internet
  await downloads.start();
  const older = zim(a.id).replace("2026-10", "2026-09");
  store.added(a.id, older, 5e8, SUM); // from a file
  await settle();
  expect(store.get().items[a.id].copy).toBe("unchecked");
  phone.online = true;
  await later(); // no timer of its own: it waits for the next wake
  expect(phone.asked).toEqual([]);
  downloads.wake();
  await settle();
  // an older file than Kiwix's newest is in the same folder
  expect(phone.asked).toEqual([`https://k/${older}`]);
  expect(store.get().items[a.id]).toEqual({ status: "ready", received: 5e8, total: 5e8, file: older, sha256: SUM });

  // one that isn't the same says so; one Kiwix gives no sum for waits a day
  phone.sum = "ef".repeat(32);
  store.added(b.id, zim(b.id), 7e7, SUM);
  await settle();
  expect(store.get().items[b.id].copy).toBe("differs");
  phone.sum = undefined;
  store.added(c.id, zim(c.id), 7e7, SUM);
  await settle();
  downloads.wake();
  await settle();
  expect(phone.asked.filter((u) => u.endsWith(zim(c.id)))).toHaveLength(1);
  expect(store.get().items[c.id].copy).toBe("unchecked");
  phone.sum = SUM;
  await jest.advanceTimersByTimeAsync(86_400_000);
  downloads.wake();
  await settle();
  expect(store.get().items[c.id].copy).toBeUndefined();
});

test("a book copied from the kit is a copy too, checked by the sum it came with; the testing menu can fail it", async () => {
  const home = { name: "Kitchen Mac", address: "192.168.1.20:8000", code: "48217736" };
  const { store, phone, downloads } = await setup({ home });
  await downloads.start();
  fake({ differs: true });
  try {
    store.copy(b.id, { path: `downloads/library/${zim(b.id)}`, bytes: 7e7, sha256: SUM });
    await settle();
    expect(store.get().items[b.id]).toMatchObject({ status: "downloading", copy: "unchecked" });
    set(phone, phone.started[0].id, { state: "ready" });
    await later();
    expect(store.get().items[b.id]).toMatchObject({ status: "ready", copy: "differs" });
  } finally {
    fake({ differs: undefined });
  }
});
