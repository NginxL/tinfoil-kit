import { beforeEach, expect, jest, test } from "@jest/globals";

import type { Proof } from "../../modules/kit-files";
import {
  back,
  cohortOf,
  COHORTS,
  filling,
  findBacker,
  inCohort,
  LIMITS,
  mine,
  open,
  pretendSupporters,
  sendCard,
  supporters,
} from "./backers";
import { fake } from "./qa";
import { store } from "./store";
import { SUPPORTERS } from "./supporters";

const mockBack = jest.fn<(id: string) => Promise<{ state: string; proof?: Proof }>>();
const mockBacked = jest.fn<(ids: string[], restore: boolean) => Promise<Proof | undefined>>();
jest.mock("../../modules/kit-files", () => ({
  back: (id: string) => mockBack(id),
  backed: (ids: string[], restore: boolean) => mockBacked(ids, restore),
}));
const mockSend = jest.fn();
jest.mock("./sentry", () => ({ sendFeedback: (...args: unknown[]) => mockSend(...args) }));

const PROOF: Proof = {
  product: "backer.b",
  date: Date.UTC(2026, 11, 3),
  key: "0123456789abcdef",
  receipt: "eyJ.x.y",
  store: "apple",
};

beforeEach(() => {
  fake({ tips: undefined, supporters: undefined });
  store.forgetBacker();
  mockSend.mockClear();
});

test("cohorts of 10, 90 and 900 spots, then every backer after, each counting its open spots", () => {
  const list = pretendSupporters();
  expect(COHORTS.map((c) => c.title)).toEqual(["First 10", "First 100", "First 1,000", "Backers"]);
  expect(COHORTS.map((c) => open(c, []))).toEqual([10, 90, 900, Infinity]);
  expect(COHORTS.map((c) => inCohort(c, list).length)).toEqual([7, 41, 150, 0]);
  expect(open(COHORTS[0], list)).toBe(3);
  expect(filling([]).title).toBe("First 10");
  expect(filling(list).title).toBe("First 10");
  const full = Array.from({ length: 10 }, (_, i) => ({ ...list[0], n: i + 1 }));
  expect(filling(full).title).toBe("First 100");
  expect([1, 10, 11, 100, 101, 1000, 1001, 50000].map((n) => cohortOf(n).title)).toEqual([
    "First 10",
    "First 10",
    "First 100",
    "First 100",
    "First 1,000",
    "First 1,000",
    "Backers",
    "Backers",
  ]);
});

test("a phone finds its own spot by its purchase's key, once a version has it", () => {
  const list = pretendSupporters();
  expect(mine(list, "pretend12")?.n).toBe(12);
  expect(mine(list, "someone else")).toBeUndefined();
  expect(mine(list, undefined)).toBeUndefined();
});

test("the testing menu's pretend supporters look like real ones, each number once", () => {
  const list = pretendSupporters();
  expect(new Set(list.map((s) => s.n)).size).toBe(list.length);
  expect(list.every((s) => s.name && /^\d{4}-\d{2}-\d{2}$/.test(s.date) && s.key)).toBe(true);
  expect(list.filter((s) => s.message).length).toBeGreaterThan(list.length / 2);
  expect(supporters({})).toBe(SUPPORTERS);
  expect(supporters({ supporters: true })).toBe(list);
});

test("a backer's purchase keeps its proof; one waiting for approval or cancelled has none yet", async () => {
  mockBack.mockResolvedValueOnce({ state: "pending" });
  expect(await back("backer.b")).toBe("pending");
  mockBack.mockResolvedValueOnce({ state: "cancelled" });
  expect(await back("backer.b")).toBe("cancelled");
  expect(store.get().backer).toBeUndefined();
  mockBack.mockResolvedValueOnce({ state: "done", proof: PROOF });
  expect(await back("backer.b")).toBe("done");
  expect(mockBack).toHaveBeenLastCalledWith("backer.b");
  expect(store.get().backer).toEqual(PROOF);
});

test("finds a purchase from before a reinstall, asking the App Store first only to restore", async () => {
  mockBacked.mockResolvedValueOnce(undefined);
  await findBacker();
  expect(mockBacked).toHaveBeenLastCalledWith(["backer.a", "backer.b"], false);
  expect(store.get().backer).toBeUndefined();
  mockBacked.mockRejectedValueOnce(new Error("no Play Store"));
  await findBacker();
  expect(store.get().backer).toBeUndefined();
  mockBacked.mockResolvedValueOnce(PROOF);
  await findBacker(true);
  expect(mockBacked).toHaveBeenLastCalledWith(["backer.a", "backer.b"], true);
  expect(store.get().backer).toEqual(PROOF);
  // the same purchase found again keeps the card it sent
  store.cardSent({ name: "Maya", idea: "", message: "" }, 5);
  mockBacked.mockResolvedValueOnce({ ...PROOF, receipt: "a newer copy" });
  await findBacker();
  expect(store.get().backer).toMatchObject({ receipt: "eyJ.x.y", sent: 5 });
});

test("the card goes to Sentry with the receipt, trimmed to its limits, and sending again replaces it", () => {
  sendCard({ name: "Maya", idea: "", message: "" });
  expect(mockSend).not.toHaveBeenCalled(); // not a backer
  store.setBacker(PROOF);
  const long = "x".repeat(LIMITS.message + 20);
  sendCard({ name: "  Maya R.  ", idea: "A lighthouse in a storm", message: long });
  expect(mockSend).toHaveBeenCalledTimes(1);
  const [text, more] = mockSend.mock.calls[0] as [
    string,
    { name?: string; tags: object; attachments: { data: string }[] },
  ];
  expect(text.split("\n")).toEqual([
    "Founding backer",
    "Name: Maya R.",
    "Avatar idea: A lighthouse in a storm",
    `Message: ${"x".repeat(LIMITS.message)}`,
    "backer.b, bought 2026-12-03",
  ]);
  expect(more.name).toBe("Maya R.");
  expect(more.tags).toEqual({ kind: "backer", product: "backer.b" });
  expect(JSON.parse(more.attachments[0].data)).toEqual(PROOF);
  expect(store.get().backer?.card).toEqual({
    name: "Maya R.",
    idea: "A lighthouse in a storm",
    message: "x".repeat(160),
  });

  sendCard({ name: "", idea: "", message: "" });
  const [again, also] = mockSend.mock.calls[1] as [string, { name?: string }];
  expect(again).toContain("Name: (none)");
  expect(also.name).toBeUndefined();
  expect(store.get().backer?.card).toEqual({ name: "", idea: "", message: "" });
});

test("with the testing menu's pretend store, backing goes through or fails, and sends nothing", async () => {
  fake({ tips: "work" });
  expect(await back("backer.a")).toBe("done");
  expect(store.get().backer).toMatchObject({ product: "backer.a", key: "pretend12", store: "pretend" });
  sendCard({ name: "Tester", idea: "", message: "" });
  expect(mockSend).not.toHaveBeenCalled();
  expect(store.get().backer?.sent).toBeGreaterThan(0);
  fake({ tips: "fail" });
  await expect(back("backer.a")).rejects.toThrow("Failed on purpose");
});
