import { beforeEach, expect, jest, test } from "@jest/globals";

import site from "../../../site/public/phone.json";
import { PRODUCTS } from "../../store/products";
import { fake } from "./qa";
import { store } from "./store";
import {
  amountOf,
  BUILT,
  give,
  jar,
  parse,
  pretendPrice,
  prices,
  readSettings,
  share,
  TIERS,
  versionOf,
  YEARLY,
  yearlyTip,
  type Tips,
} from "./tips";

const mockPrices = jest.fn<(ids: string[]) => Promise<{ id: string; price: string }[]>>();
const mockTip = jest.fn<(id: string) => Promise<string>>();
const mockYearly = jest.fn<(ids: string[]) => Promise<unknown>>(async () => undefined);
jest.mock("../../modules/kit-files", () => ({
  tipPrices: (ids: string[]) => mockPrices(ids),
  tip: (id: string) => mockTip(id),
  yearly: (ids: string[]) => mockYearly(ids),
  settleTips: () => {},
  backed: async () => undefined,
}));

const TEST: Tips = { test: "t", a: { library: false }, b: { library: true } };

beforeEach(() => {
  fake({ tips: undefined, tipVersion: undefined, tipCard: undefined });
});

test("reads the website's switch, and ignores what it doesn't understand", () => {
  expect(parse({ tips: TEST })).toEqual(TEST);
  expect(parse({ tips: { a: { library: true } } })).toEqual({ a: { library: true } });
  expect(parse({ tips: { a: {} } })).toEqual({ a: { library: false } });
  expect(parse({ tips: { a: { style: "pays", library: "yes" } } })).toEqual({ a: { library: false } }); // an older file's words
  // a second version only counts with a test's name, which splits the phones
  expect(parse({ tips: { a: TEST.a, b: TEST.b } })).toEqual({ a: TEST.a });
  expect(parse({ tips: { a: "hats" } })).toBeUndefined();
  expect(parse({ tips: {} })).toBeUndefined();
  expect(parse("hello")).toBeUndefined();
  expect(parse(null)).toBeUndefined();
});

test("until it reads the website, the app goes by the switch it was built with", () => {
  expect(BUILT).toEqual(parse(site));
});

test("a test splits phones about half and half, each always the same way, and a new test splits them afresh", () => {
  const seeds = Array.from({ length: 4000 }, (_, i) => `seed${i}`);
  const inB = seeds.filter((s) => versionOf(TEST, s) === "b");
  expect(inB.length / seeds.length).toBeGreaterThan(0.46);
  expect(inB.length / seeds.length).toBeLessThan(0.54);
  expect(seeds.every((s) => versionOf(TEST, s) === versionOf(TEST, s))).toBe(true);
  const again = seeds.filter((s) => versionOf({ ...TEST, test: "t2" }, s) === "b");
  const both = inB.filter((s) => again.includes(s));
  expect(both.length / inB.length).toBeLessThan(0.6); // about half of b stays in b
  expect(share("x", "t")).toBeGreaterThanOrEqual(0);
  expect(share("x", "t")).toBeLessThan(1);
  expect(versionOf({ a: TEST.a }, "anything")).toBe("a");
});

test("each version tips, once or every year, and backs with its own store products", () => {
  const seed = Array.from({ length: 50 }, (_, i) => `s${i}`).find((s) => versionOf(TEST, s) === "b")!;
  const b = jar({ welcomed: true, cellular: false, items: {}, tipSeed: seed, tips: { ...TEST, at: 1 } });
  expect(b).toEqual({
    version: "b",
    library: true,
    ids: ["tip.b.1", "tip.b.2", "tip.b.3", "tip.b.4", "tip.b.5", "tip.b.6", "tip.b.7"],
    yearly: ["yearly.b.1", "yearly.b.2", "yearly.b.3", "yearly.b.4", "yearly.b.5", "yearly.b.6", "yearly.b.7"],
    backer: "backer.b",
  });
  const a = jar({ welcomed: true, cellular: false, items: {}, tipSeed: seed, tips: { a: TEST.a, at: 1 } });
  expect(a.ids.slice(0, 2)).toEqual(["tip.a.1", "tip.a.2"]); // the two tips there were before Another amount
  expect(a.backer).toBe("backer.a");
  // a phone finds the yearly tip it gives in either version, and each product is the same amount in both
  expect(YEARLY).toEqual([...a.yearly, ...b.yearly]);
  expect(amountOf("yearly.b.4")).toBe(amountOf("tip.a.4"));
  expect(TIERS.map((t) => t.title)).toEqual(["Tip the dev", "Support continued development"]);
  // the testing menu picks a version, and the card in Reading, whatever the website says
  const faked = jar({ welcomed: true, cellular: false, items: {}, tips: { ...TEST, at: 1 } }, { tipVersion: "b" });
  expect(faked.version).toBe("b");
  expect(jar({ welcomed: true, cellular: false, items: {} }, { tipCard: true }).library).toBe(true);
});

test("reads the switch at most once a day, without cookies, and keeps the last good one", async () => {
  const fetch = jest.fn<typeof global.fetch>(async () => new Response(JSON.stringify({ tips: TEST })));
  global.fetch = fetch;
  await readSettings(1000);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0][1]).toMatchObject({ credentials: "omit" });
  expect(store.get().tips).toEqual({ ...TEST, at: 1000 });

  await readSettings(1000 + 60 * 60 * 1000); // an hour on
  expect(fetch).toHaveBeenCalledTimes(1);

  fetch.mockImplementation(async () => new Response("{ not json"));
  await readSettings(1000 + 25 * 60 * 60 * 1000); // a day on
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(store.get().tips).toEqual({ ...TEST, at: 1000 });

  fetch.mockImplementation(async () => {
    throw new TypeError("Network request failed");
  });
  await readSettings(1000 + 26 * 60 * 60 * 1000);
  expect(store.get().tips).toEqual({ ...TEST, at: 1000 });

  fetch.mockImplementation(async () => new Response(JSON.stringify({ tips: { a: TEST.b } })));
  await readSettings(2000, true); // the testing menu's "now"
  expect(store.get().tips).toEqual({ a: TEST.b, at: 2000 });
});

test("shows the store's prices only when it has every product", async () => {
  const ids = ["tip.a.1", "tip.a.2", "backer.a"];
  mockPrices.mockResolvedValueOnce([
    { id: "backer.a", price: "$25.00" },
    { id: "tip.a.1", price: "$1.00" },
    { id: "tip.a.2", price: "$10.00" },
  ]);
  expect(await prices(ids)).toEqual(["$1.00", "$10.00", "$25.00"]);
  mockPrices.mockResolvedValueOnce([{ id: "tip.a.1", price: "$1.00" }]);
  expect(await prices(ids)).toBeUndefined();
  fake({ tips: "work" });
  expect(await prices(ids)).toEqual(["$1.00", "$10.00", "$25.00"]);
  expect(await prices(["tip.b.1", "tip.b.2", "backer.b"])).toEqual(["$1.00", "$10.00", "$100.00"]);
  // Another amount's, the same once or every year
  const more = ["3", "4", "5", "6", "7"];
  expect(await prices(more.map((n) => `tip.a.${n}`))).toEqual(["$5.00", "$25.00", "$50.00", "$100.00", "$250.00"]);
  expect(await prices(more.map((n) => `yearly.b.${n}`))).toEqual(["$5.00", "$25.00", "$50.00", "$100.00", "$250.00"]);
});

test("a tip that goes through is remembered, so Reading stops offering; one waiting or cancelled isn't", async () => {
  mockTip.mockResolvedValueOnce("pending");
  expect(await give("tip.a.1")).toBe("pending");
  mockTip.mockResolvedValueOnce("cancelled");
  expect(await give("tip.a.1")).toBe("cancelled");
  expect(store.get().tipped).toBeUndefined();
  mockTip.mockResolvedValueOnce("done");
  expect(await give("tip.a.2")).toBe("done");
  expect(mockTip).toHaveBeenLastCalledWith("tip.a.2");
  expect(store.get().tipped).toBe(true);

  fake({ tips: "fail" });
  await expect(give("tip.a.1")).rejects.toThrow("Failed on purpose");
  expect(mockTip).toHaveBeenCalledTimes(3);
});

test("the yearly tip given is the store's, and the pretend store's is the one it last sold", async () => {
  mockYearly.mockResolvedValueOnce({ id: "yearly.a.2", renews: false });
  expect(await yearlyTip()).toEqual({ id: "yearly.a.2", renews: false });
  expect(mockYearly).toHaveBeenLastCalledWith(YEARLY);
  mockYearly.mockRejectedValueOnce(new Error("Tips work in the phone app"));
  expect(await yearlyTip()).toBeUndefined();

  fake({ tips: "work" });
  expect(await yearlyTip()).toBeUndefined();
  expect(await give("yearly.a.4")).toBe("done");
  expect(await yearlyTip()).toEqual({ id: "yearly.a.4", renews: true });
  expect(await give("tip.a.7")).toBe("done"); // a tip given once leaves it as it was
  expect(await yearlyTip()).toEqual({ id: "yearly.a.4", renews: true });
});

test("the store setup script makes every product the app sells, at the price the pretend store shows", () => {
  const sold = (["a", "b"] as const).flatMap((v) => {
    const j = jar({ welcomed: true, cellular: false, items: {} }, { tipVersion: v });
    return [...j.ids, ...j.yearly, j.backer];
  });
  expect(PRODUCTS.map((p) => p.id)).toEqual(sold);
  for (const p of PRODUCTS) expect(`${p.id} ${pretendPrice(p.id)}`).toBe(`${p.id} $${p.usd.toFixed(2)}`);
});
