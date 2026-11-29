import { expect, test } from "@jest/globals";

import { catalog } from "./catalog";
import {
  ESSENTIALS,
  INFO,
  listOf,
  MAP,
  mapBytes,
  PACKS,
  packBooks,
  RECOMMENDED,
  sizeOf,
  TOPICS,
  topicsOf,
  essentials,
} from "./guide";
import { place } from "./places";

const gb = (ids: string[]) => ids.reduce((n, id) => n + sizeOf(id), 0) / 1e9;

test("every download has its page: topics, what it is, why, what's inside and what it answers", () => {
  const topics = new Set(TOPICS.map((t) => t.id));
  for (const id of [MAP, ...catalog.map((b) => b.id)]) {
    const i = INFO[id];
    expect([id, !!i]).toEqual([id, true]);
    expect(i.topics.length).toBeGreaterThan(0);
    for (const t of i.topics) expect(topics.has(t)).toBe(true);
    expect(new Set(i.topics).size).toBe(i.topics.length);
    for (const text of [i.about, i.why, i.by, ...i.inside, ...i.asks]) expect(text.trim()).toBe(text);
    expect(i.about.length).toBeGreaterThan(10);
    expect(i.why.length).toBeGreaterThan(10);
    expect(i.inside.length).toBeGreaterThanOrEqual(3);
    expect(i.asks.length).toBeGreaterThanOrEqual(1);
    for (const ask of i.asks) expect(ask.endsWith("?")).toBe(true);
  }
  // and nothing the catalog doesn't have
  for (const id of Object.keys(INFO)) expect([id, id === MAP || catalog.some((b) => b.id === id)]).toEqual([id, true]);
});

test("every topic has downloads for it", () => {
  for (const t of TOPICS) expect([t.id, listOf({ topic: t.id, sort: "recommended" }).length > 0]).toEqual([t.id, true]);
});

test("the essentials and the packs: each book in one place, the essentials in none of the packs", () => {
  const all = [...ESSENTIALS, ...PACKS.flatMap((p) => p.books)];
  expect(new Set(all).size).toBe(all.length);
  for (const id of all) expect([id, catalog.some((b) => b.id === id)]).toEqual([id, true]);
  expect(essentials().map((b) => b.id)).toEqual(ESSENTIALS);
  for (const p of PACKS) expect(packBooks(p).length).toBe(p.books.length);
});

test("the sizes Travis was told: 3.2 GB of essentials, and each pack", () => {
  expect(gb(ESSENTIALS)).toBeCloseTo(3.2, 1);
  const sizes = Object.fromEntries(PACKS.map((p) => [p.id, Math.round(gb(p.books) * 10) / 10]));
  expect(sizes).toEqual({ medicine: 3.4, survival: 12.6, food: 5.2, repair: 12.7, wikipedia: 3, school: 12.8 });
});

test("the full list: every book once, by topic, by words, smallest first or by name", () => {
  expect([...RECOMMENDED].sort()).toEqual(catalog.map((b) => b.id).sort());
  expect(RECOMMENDED.slice(0, ESSENTIALS.length)).toEqual(ESSENTIALS);
  const water = listOf({ topic: "water", sort: "recommended" });
  expect(water).toContain("zimgit-water_en");
  for (const id of water) expect(topicsOf(id)).toContain("water");
  expect(listOf({ words: "radio antennas", sort: "recommended" })).toEqual(["ham.stackexchange.com_en_all"]);
  const small = listOf({ sort: "smallest" });
  for (let i = 1; i < small.length; i++) expect(sizeOf(small[i])).toBeGreaterThanOrEqual(sizeOf(small[i - 1]));
  expect(listOf({ sort: "name" })[0]).toBe("ham.stackexchange.com_en_all"); // Amateur radio Q&A
  expect(listOf({ topic: "medical", words: "nothing like this", sort: "name" })).toEqual([]);
});

test("a map's size, before its download works it out", () => {
  const alabama = mapBytes(place("us/alabama")!); // measured: 669 MB, and its road data 146 MB
  expect(alabama).toBeGreaterThan(0.45e9);
  expect(alabama).toBeLessThan(0.9e9);
  expect(mapBytes(place("italy")!)).toBeGreaterThan(3.5e9); // measured: 4.9 GB
});
