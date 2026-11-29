/// <reference types="node" />
import { expect, test } from "@jest/globals";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";

import { Fulltext } from "./fulltext";
import { book, pages, png } from "./test-zim";
import { utf8, Zim, type Source } from "./zim";

const read = (zim: Zim, ns: string, path: string) => utf8(zim.read(zim.find(ns, path)!));

// A book's bytes, unpacked by a decoder of the phone's own, as the app's native code does: given exactly a cluster's
// frame, since zstd refuses one cut short or followed by more
function native(source: Source, frames: number[][] = []): Source {
  return {
    ...source,
    unzstd(offset, length) {
      frames.push([offset, length]);
      return new Uint8Array(zstdDecompressSync(source.read(offset, length)));
    },
  };
}

test("a book from 2021 on: pages in C, a main page, redirects, pictures, metadata and titles", () => {
  for (const wide of [false, true]) {
    const zim = new Zim(book(pages("C"), { main: "Fever", wide }));
    expect(zim.content).toBe("C");
    expect(zim.mainPage()).toMatchObject({ namespace: "C", path: "Fever", title: "Fever", mime: "text/html" });
    expect(read(zim, "C", "Fever")).toContain("38 °C");
    expect(zim.follow(zim.find("C", "Temperature")!).path).toBe("Fever");
    expect(zim.read(zim.find("C", "fever.png")!)).toEqual(png);
    expect(zim.find("C", "Fevers")).toBeUndefined();
    expect(zim.metadata("Title")).toBe("Test Medical Library");
    expect(zim.titles("water").map((e) => e.title)).toEqual(["Water purification"]);
    expect(zim.titles("D").map((e) => e.path)).toEqual(["Dehydration"]);
    expect(zim.titles("x")).toEqual([]);
  }
});

test("an older book: pages in A, pictures in I, the header's title list", () => {
  const zim = new Zim(book(pages("A"), { old: true, main: "Dehydration" }));
  expect(zim.content).toBe("A");
  expect(zim.mainPage()?.path).toBe("Dehydration");
  expect(read(zim, "A", "Fever")).toContain("<h1>Fever</h1>");
  expect(zim.read(zim.find("I", "fever.png")!)).toEqual(png);
  expect(zim.titles("fev").map((e) => e.title)).toEqual(["Fever"]);
});

test("a book's own picture: the sharper one where it has two, and an older book's favicon", () => {
  const sharp = png.map((b) => 255 - b);
  const one = { ns: "M", path: "Illustration_48x48@1", mime: "image/png", body: png };
  expect(new Zim(book([...pages("C"), one])).illustration()).toEqual(png);
  const two = { ns: "M", path: "Illustration_48x48@2", mime: "image/png", body: sharp };
  expect(new Zim(book([...pages("C"), one, two])).illustration()).toEqual(sharp);
  const favicon = { ns: "-", path: "favicon", mime: "image/png", body: png };
  expect(new Zim(book([...pages("A"), favicon], { old: true })).illustration()).toEqual(png);
  expect(new Zim(book(pages("C"))).illustration()).toBeUndefined();
});

test("a book's pages, as its list by title has them, and the files they're made from", () => {
  const zim = new Zim(
    book([
      ...pages("C"),
      { ns: "C", path: "home.html", title: "Fever", front: false, body: "<p>{{ title }}</p>" },
      { ns: "C", path: "app.js", mime: "text/javascript", body: "" },
    ]),
  );
  expect(zim.page(zim.find("C", "Fever")!)).toBe(true);
  expect(zim.page(zim.find("C", "home.html")!)).toBe(false); // the same title as a page, but not one
  expect(zim.page(zim.find("C", "app.js")!)).toBe(false);
  const old = new Zim(book(pages("A"), { old: true }));
  expect(old.page(old.find("A", "Fever")!)).toBe(true);
  expect(old.page(old.find("I", "fever.png")!)).toBe(false);
});

test("the phone's own decoder unpacks the clusters, where it has one", () => {
  const frames: number[][] = [];
  const zim = new Zim(native(book(pages("C"), { main: "Fever" }), frames));
  expect(read(zim, "C", "Fever")).toContain("38 °C");
  expect(read(zim, "C", "Dehydration")).toContain("<h1>Dehydration</h1>"); // the same cluster, kept
  expect(zim.read(zim.find("C", "fever.png")!)).toEqual(png); // stored as it is: read straight from the file
  expect(frames).toHaveLength(1);
});

test("what it can't read, it says so", () => {
  expect(() =>
    new Zim(book(pages("C"), { xz: true })).read(new Zim(book(pages("C"), { xz: true })).find("C", "Fever")!),
  ).toThrow("older format");
  const junk = new Uint8Array(100);
  expect(() => new Zim({ size: 100, read: (o, n) => junk.subarray(o, o + n) })).toThrow("This isn't a ZIM book");
});

// Real books made by libzim (tests/make_zims.py), when CI or a developer has built them
const real = process.env.ZIM_FIXTURES;
(real && existsSync(real) ? test : test.skip)("books libzim made", () => {
  for (const name of readdirSync(real!).filter((n) => n.endsWith(".zim"))) {
    const bytes = new Uint8Array(readFileSync(join(real!, name)));
    const source: Source = { size: bytes.length, read: (o, n) => bytes.subarray(o, o + n) };
    const zim = new Zim(source);
    const main = zim.mainPage()!;
    expect(utf8(zim.read(main))).toContain(`<h1>${main.title}</h1>`);
    expect(new Zim(native(source)).read(main)).toEqual(zim.read(main));
    expect(zim.metadata("Language")).toBe("eng");
    expect(zim.titles(main.title.slice(0, 3).toLowerCase())[0].path).toBe(main.path);
    const picture = zim.illustration()!;
    expect(utf8(picture.subarray(1, 4))).toBe("PNG");
    expect(new DataView(picture.buffer, picture.byteOffset).getUint32(16)).toBe(96); // the sharp one, twice 48
  }
});

// Damage where the app reads a book, or a book cut short there, ends in an error the screens catch, never a freeze. A
// reader that keeps on reading is stuck.
test("a damaged book says so, and never freezes the app", () => {
  const own = book(pages("C"), { main: "Fever" });
  const books = [own.read(0, own.size)];
  if (real && existsSync(real))
    for (const name of readdirSync(real).filter((n) => n.endsWith(".zim")))
      books.push(new Uint8Array(readFileSync(join(real, name))));
  let seed = 1;
  const random = (n: number) => Math.floor(((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31) * n);
  const browse = (src: Source) => {
    const zim = new Zim(src);
    zim.metadata("Name"); // as adding a book does
    for (const e of [zim.mainPage(), ...zim.titles("d", 5), ...zim.titles("f", 5)]) if (e) zim.read(e);
    for (const e of Fulltext.of(zim)?.search("fever dehydration water") ?? []) zim.read(e);
  };
  for (const bytes of books) {
    const reads: number[][] = []; // where an undamaged book is read, headers most of all
    browse({ size: bytes.length, read: (o, n) => (reads.push([o, n]), bytes.subarray(o, o + n)) });
    const spot = () => {
      const [o, n] = reads[random(reads.length)];
      return o + random(Math.min(n, random(2) ? 16 : 64));
    };
    for (let run = 0; run < 100; run++) {
      const copy = bytes.slice();
      for (let k = random(6); k >= 0; k--) copy[spot()] = random(256);
      const size = random(3) ? copy.length : spot();
      let count = 0;
      const read = (o: number, n: number) => {
        if (++count > 20000) throw new Error("Stuck");
        return copy.subarray(o, Math.min(o + n, size));
      };
      try {
        browse({ size, read });
      } catch (e) {
        expect(String(e)).not.toContain("Stuck");
      }
    }
  }
});
