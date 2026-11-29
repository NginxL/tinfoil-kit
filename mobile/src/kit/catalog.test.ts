import { expect, test } from "@jest/globals";

import { book, buildCatalog, bytesIn, bytesOf, catalog, editions, lookFor, starter } from "./catalog";

test("a phone looks for the smallest edition first", () => {
  expect(editions("wikipedia_en_all_maxi")).toEqual([
    "wikipedia_en_all_mini",
    "wikipedia_en_all_nopic",
    "wikipedia_en_all_maxi",
  ]);
  expect(editions("energypedia_en_all_nopic")).toEqual(["energypedia_en_all_mini", "energypedia_en_all_nopic"]);
  expect(editions("zimgit-water_en")).toEqual(["zimgit-water_en"]);
});

test("the catalog is the kit's library, switched-off books left out", () => {
  const books = buildCatalog(
    [{ zim: "a_en_all_maxi", starter: true }, { zim: "b_en" }, { zim: "c_en", enabled: false }, { zim: "unknown" }],
    [
      { id: "a_en_all_maxi", group: "Medical", title: "A", why: "Why A", bytes: 5e9 },
      { id: "b_en", group: "Reference", title: "B", why: "Why B", bytes: 2e8 },
      { id: "c_en", group: "Reference", title: "C", why: "Why C", bytes: 1e9 },
    ],
  );
  expect(books.map((b) => b.id)).toEqual(["a_en_all_maxi", "b_en"]);
  expect(books[0]).toMatchObject({ starter: true, bytes: undefined }); // a smaller edition may exist: sized later
  expect(books[1]).toMatchObject({ starter: false, bytes: 2e8 });
});

test("the real catalog has the try-it books and no AI models", () => {
  expect(catalog.length).toBeGreaterThan(20);
  expect(catalog.some((b) => b.group === "AI models")).toBe(false);
  expect(starter.map((b) => b.id)).toContain("zimgit-water_en");
  expect(bytesOf(starter)).toBeGreaterThan(1e8);
  expect(bytesOf(starter)).toBeLessThan(3e9);
});

test("Wikipedia comes as its best articles in full, and any other size Kiwix has can be picked", () => {
  const w = book("wikipedia_en_all_maxi")!;
  expect(w.edition).toBe("wikipedia_en_top_nopic");
  expect(w.bytes).toBe(2.7e9);
  expect(lookFor(w)).toEqual(["wikipedia_en_top_nopic"]);
  expect(lookFor(w, "wikipedia_en_all_maxi")).toEqual(["wikipedia_en_all_maxi"]);
  expect(lookFor(w, "something_else")).toEqual(["wikipedia_en_top_nopic"]); // not one of its sizes
  expect(bytesIn(w, "wikipedia_en_all_mini")).toBe(14.4e9);
  // a kit's or a file's copy is Wikipedia in any of its sizes
  expect(w.editions).toEqual(expect.arrayContaining(["wikipedia_en_all_maxi", "wikipedia_en_top_maxi"]));
  expect(w.options.map((o) => o.bytes)).toEqual([...w.options.map((o) => o.bytes)].sort((a, b) => a - b));
});

test("the other books in several sizes get the smallest, and every book's size is known", () => {
  expect(book("wikibooks_en_all_maxi")).toMatchObject({ edition: "wikibooks_en_all_nopic", bytes: 3.5e9 });
  expect(book("energypedia_en_all_nopic")!.editions).toContain("energypedia_en_all_maxi");
  expect(book("mdwiki_en_all_maxi")!.options).toHaveLength(1); // Kiwix publishes WikiMed with pictures only
  for (const b of catalog) expect(b.bytes).toBeGreaterThan(0);
});
