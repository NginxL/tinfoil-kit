/// <reference types="node" />
import { expect, test } from "@jest/globals";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";

import { chunks, database, documents, keywords, search, text, type Book, type Passage } from "./search";
import { book, type Item } from "./test-zim";
import { Zim, type Source } from "./zim";

const med = (ns: string): Item[] => [
  {
    ns,
    path: "Fever",
    body: `<html><head><title>Fever</title><style>p{}</style></head><body><h1>Fever</h1>
<p>A <b>fever</b> is a body temperature above the normal range, usually 38 &deg;C (100.4 &deg;F) or higher.<sup>[1]</sup></p>
<h2>When to seek urgent help</h2><ul><li>A baby younger than 3 months with a temperature of 38 &deg;C or more.</li>
<li>A stiff neck, confusion, or a rash that does not fade when pressed.</li></ul>
<h2>Treatment</h2><p>Give plenty of fluids to prevent dehydration. Paracetamol or ibuprofen can reduce discomfort.
Do not give aspirin to children.</p><script>var x = "fever fever fever";</script></body></html>`,
  },
  { ns, path: "Temperature", to: `${ns}Fever` },
  { ns, path: "Fever_of_unknown_origin", title: "Fever of unknown origin", body: "<p>A fever that lasts weeks.</p>" },
  {
    ns,
    path: "Dehydration",
    body: `<p><b>Dehydration</b> is a lack of total body water.</p><p>Oral rehydration solution: 1 litre of clean water,
6 level teaspoons of sugar and half a level teaspoon of salt.</p>`,
  },
  { ns: "M", path: "Title", mime: "text/plain", body: "Test Medical Library" },
];
const survival: Item[] = [
  {
    ns: "C",
    path: "Water_purification",
    title: "Water purification",
    body: `<p><b>Water purification</b> makes water safe to drink.</p><h2>Boiling</h2><p>Bring water to a rolling boil for
1 minute, then let it cool.</p>`,
  },
  { ns: "C", path: "Water_tower", title: "Water tower", body: "<p>A tower that holds water for a town.</p>" },
  { ns: "C", path: "Watermelon", body: "<p>A fruit that is mostly water.</p>" },
];
// Opened anew each time it's asked for, as the phone may have closed it since
const opener = (src: Source) => () => new Zim(src);
const books = (): Book[] => [
  { id: "med", title: "Medical library", zim: opener(book(med("C"))) },
  { id: "survival", title: "Survival guide", zim: opener(book(survival)) },
];

test("the words that find something, as the kit page picks them", () => {
  expect(keywords("How do I purify water? It's what we're out of")).toEqual(["purify", "water"]);
  expect(keywords("¿Cómo purificar el agua?")).toEqual(["cómo", "purificar", "agua"]);
  expect(keywords("what can I do")).toEqual([]);
});

test("a page's words, without its scripts, notes and markup", () => {
  const t = text(med("C")[0].body as string);
  expect(t).toContain("usually 38 °C (100.4 °F) or higher.");
  expect(t).toContain("- A stiff neck");
  expect(t).not.toMatch(/\[1\]|var x|p\{\}/);
  expect(chunks("a\nb\nc", 3)).toEqual(["a\nb", "c"]);
});

test("a question finds the passages that answer it, from every book, the best first", async () => {
  const water = await search("How do I purify water?", books());
  expect(water[0]).toMatchObject({ book: "survival", bookTitle: "Survival guide", title: "Water purification" });
  expect(water[0].page).toBe("/Water_purification");
  expect(water[0].text).toContain("rolling boil");

  const fever = await search("what helps a child with a fever", books());
  expect(fever[0]).toMatchObject({ book: "med", title: "Fever", page: "/Fever" });
  expect(fever[0].text).toContain("aspirin to children");
  expect(fever.map((p) => p.title)).toContain("Fever of unknown origin");

  expect(await search("what can I do", books())).toEqual([]);
  expect(await search("quantum chromodynamics", books())).toEqual([]);
});

test("a book from before 2021: its pages are in A, and its title list has redirects", async () => {
  const old: Book = { id: "old", title: "Old library", zim: opener(book(med("A"), { old: true })) };
  expect((await search("fever", [old]))[0]).toMatchObject({ title: "Fever", page: "/A/Fever" });
  expect((await search("is my temperature too high", [old]))[0]).toMatchObject({ title: "Fever", page: "/A/Fever" });
});

// Real books made by libzim (tests/make_zims.py), when CI or a developer has built them
const real = process.env.ZIM_FIXTURES;
(real && existsSync(real) ? test : test.skip)("books libzim made", async () => {
  const books = readdirSync(real!)
    .filter((n) => n.endsWith(".zim"))
    .map((name): Book => {
      const bytes = new Uint8Array(readFileSync(join(real!, name)));
      const zim = new Zim({ size: bytes.length, read: (o, n) => bytes.subarray(o, o + n) });
      return { id: name, title: zim.metadata("Title") ?? name, zim: () => zim };
    });
  const bleach = await search("How much bleach do I put in a gallon of water?", books);
  expect(bleach[0]).toMatchObject({ title: "Water purification", page: "/Water_purification" });
  expect(bleach[0].text).toContain("8 drops");
  expect((await search("signs of dehydration", books))[0].text).toContain("dark urine");
});

// A phone with many books: searched a step at a time, never holding the app long at once (search.ts). Their pages are
// decompressed outside the app's JavaScript, as the phone does it.
const words = real && join(real, "testwords_en_2026-03.zim");
(words && existsSync(words) ? test : test.skip)(
  "many books are searched in steps, never long at once, so the app keeps answering",
  async () => {
    const bytes = new Uint8Array(readFileSync(words!));
    const books = Array.from({ length: 60 }, (_, i): Book => {
      const zim = new Zim({
        size: bytes.length,
        read: (o, n) => bytes.subarray(o, o + n),
        unzstd: (o, n) => new Uint8Array(zstdDecompressSync(bytes.subarray(o, o + n))),
      });
      return { id: `words${i}`, title: `Words ${i}`, zim: () => zim };
    });
    const answers = JSON.parse(readFileSync(words!.replace(/zim$/, "json"), "utf8")) as Record<string, string[]>;
    const question = Object.keys(answers)
      .filter((q) => answers[q].length)
      .join(" ");
    let last = performance.now();
    let longest = 0;
    const tick = setInterval(() => {
      longest = Math.max(longest, performance.now() - last);
      last = performance.now();
    }, 1);
    let found: Passage[] = [];
    try {
      found = await search(question, books);
    } finally {
      clearInterval(tick);
    }
    expect(found.length).toBeGreaterThan(0);
    expect(Math.max(longest, performance.now() - last)).toBeLessThan(100); // ms: about 25, and 300 or more in one go
  },
);

// A collection libzim made as nautilus does, its list of documents as Python writes it
const knots = real && join(real, "testknots_en_2026-04.zim");
(knots && existsSync(knots) ? test : test.skip)("a collection libzim made", async () => {
  const bytes = new Uint8Array(readFileSync(knots!));
  const zim = new Zim({ size: bytes.length, read: (o, n) => bytes.subarray(o, o + n) });
  const docs = documents(zim);
  expect(docs.map((d) => d.title)).toEqual(["Bowline", "Clove hitch", "Taut-line hitch", "Sheet bend"]);
  expect(docs[0]).toMatchObject({
    text: "A fixed loop at the end of a rope that won't slip or jam.",
    by: "Camp Leaders' Handbook",
  });
  expect(docs[2].files).toEqual(["taut-line-hitch.pdf", "taut-line-hitch-es.pdf"]);
  const found = await search("How do I tie a rope to a tree?", [{ id: "knots", title: "Knots", zim: () => zim }]);
  expect(found[0]).toMatchObject({ title: "Clove hitch", page: "/files/clove-hitch.pdf", file: "pdf" });
});

// As nautilus makes Kiwix's zimgit books: a home page that a script fills from database.js, the raw template it was
// made from (indexed, but not one of the book's pages), and the documents themselves, under files/
const collection: Item[] = [
  {
    ns: "C",
    path: "home",
    body: `<html><head><title>Water treatment</title></head><body><input placeholder="Keywords…"><p>Loading…</p>
<p>No result for this search request.</p><p>Resources about water collection and purification</p></body></html>`,
  },
  {
    ns: "C",
    path: "home.html",
    front: false,
    body: `<html><head><title>{{ title }}</title></head><body><p>{{ loading_label }}</p><p>{{ no_result_text }}</p>
<p>{{about_content|safe}} water purification</p>{% if secondary_logo %}{% endif %}</body></html>`,
  },
  {
    ns: "C",
    path: "database.js",
    mime: "text/javascript",
    body:
      "var DATABASE = [\n" +
      "{'_id': '00000', 'ti': 'Distillation For Home Water Treatment', 'dsc': 'For people with a water quality problem', " +
      "'aut': 'Michigan State University', 'fp': ['distillation.pdf']},\n" +
      `{'_id': '00001', 'ti': "Purifying Water During an Emergency", 'dsc': "The treatments described work only to remove ` +
      `bacteria or viruses from water. Don't drink floodwater.", 'aut': 'Washington State Dept of Health', ` +
      "'fp': ['purifying.pdf', 'purifying-es.pdf']},\n" +
      "{'_id': '00002', 'ti': 'Knots for campers', 'dsc': '', 'aut': '', 'fp': ['knots.pdf']},\n" +
      "{'_id': '00003', 'ti': 'Lost file', 'dsc': 'Water', 'aut': '', 'fp': ['missing.pdf']},\n" +
      "];\n",
  },
  { ns: "C", path: "files/distillation.pdf", mime: "application/pdf", body: "%PDF-1.4" },
  { ns: "C", path: "files/purifying.pdf", mime: "application/pdf", body: "%PDF-1.4" },
  { ns: "C", path: "files/knots.pdf", mime: "application/pdf", body: "%PDF-1.4" },
];

test("a collection of documents: its list of them is searched, never its home page or the template behind it", async () => {
  const water: Book = { id: "water", title: "Water treatment", zim: opener(book(collection, { main: "home" })) };
  const found = await search("How do I purify water?", [water]);
  expect(found.map((p) => p.title)).toEqual([
    "Purifying Water During an Emergency",
    "Distillation For Home Water Treatment",
  ]);
  expect(found[0]).toMatchObject({
    book: "water",
    page: "/files/purifying.pdf",
    by: "Washington State Dept of Health",
    file: "pdf",
  });
  expect(found[0].text).toContain("Don't drink floodwater.");
  expect((await search("home water purification", [water])).map((p) => p.page)).not.toContain("/home");
  expect((await search("home water purification", [water])).map((p) => p.page)).not.toContain("/home.html");
  // Any other book's home page is one of its pages, and can answer
  const guide: Book = {
    id: "survival",
    title: "Survival guide",
    zim: opener(book(survival, { main: "Water_purification" })),
  };
  expect((await search("How do I purify water?", [guide]))[0].page).toBe("/Water_purification");
});

test("a collection's list, as Python writes it", () => {
  expect(
    database(
      `var DATABASE = [\n{'ti': 'It\\'s "quoted"', 'dsc': "Caf\\xe9 \\u2014 notes\\n", 'aut': '', 'fp': ['a.pdf'], 'n': 5, ` +
        `'x': None},\n{'ti': '', 'fp': ['b.pdf']},\n{'ti': 'No files', 'fp': []},\n];`,
    ),
  ).toEqual([{ title: `It's "quoted"`, text: "Café — notes", by: "", files: ["a.pdf"] }]);
  expect(database("not a list")).toEqual([]);
  expect(database("var DATABASE = [{'ti': 'Cut short', 'fp': ['c.pdf']")).toEqual([
    { title: "Cut short", text: "", by: "", files: ["c.pdf"] },
  ]);
});
