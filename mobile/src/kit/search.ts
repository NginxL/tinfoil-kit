// Search: the passages in this phone's books that best answer a question, picked as the kit page's Search picks them
// (keywords, the pages Kiwix's full-text search finds with them, the paragraphs with the most of them). A book without
// a full-text index is searched by its titles, which every book lists in order. A collection of documents is searched
// by its list of them.
import { address } from "./books";
import { Fulltext } from "./fulltext";
import { pace, type Rest } from "./pmtiles";
import { utf8, type Entry, type Zim } from "./zim";

// A book is opened when it's needed: the phone keeps only a few open at a time
export type Book = { id: string; title: string; zim(): Zim };
// `by` and `file`: a document in a collection, its authors and its type (pdf, epub)
export type Passage = {
  book: string;
  bookTitle: string;
  title: string;
  page: string;
  text: string;
  by?: string;
  file?: string;
};

// The kit page's, so both ask a book the same words
const STOP = new Set(
  (
    "a about above after again against all am an and any are aren't as at be because been before being below between both but by can can't cannot could " +
    "did do does doing don't down during each few for from further get got had has have having he her here hers herself him himself his how i if in into is isn't it " +
    "it's its itself just let's like me more most my myself need no nor not now of off on once only or other ought our ours ourselves out over own please same she " +
    "should so some such than that the their theirs them themselves then there these they this those through to too under until up use using very want was we were " +
    "what when where which while who whom why will with without would you your yours yourself what's how's i'm i've my best way tell know thing things make made " +
    "someone something one ones much many also really"
  ).split(" "),
);

export function stem(w: string): string {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 4 && /(ed|es)$/.test(w)) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss")) return w.slice(0, -1);
  return w;
}

// What two forms of a word share: "purify" and "purification" both give "purif", "children" and "child" "child"
const root = (w: string) => stem(w).slice(0, 5);

function words(text: string): string[] {
  return text.toLowerCase().match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
}

export function keywords(text: string): string[] {
  const out = new Set<string>();
  for (let w of words(text)) {
    w = w.replace(/'s$/, "");
    // nor contractions (we're, won't, I'd): they find nothing worth reading
    if (w.length < 3 || STOP.has(w) || /'(re|ve|ll|d|m)$|n't$/.test(w)) continue;
    out.add(w);
  }
  return [...out];
}

const NAMED: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "-",
  mdash: "-",
  hellip: "...",
  deg: "°",
  times: "x",
  rsquo: "'",
  lsquo: "'",
  rdquo: '"',
  ldquo: '"',
};

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
    if (e[0] === "#") {
      const n = e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try {
        return String.fromCodePoint(n);
      } catch {
        return m;
      }
    }
    return NAMED[e.toLowerCase()] ?? m;
  });
}

// A page's words, a paragraph to a line, without its menus, notes and scripts
export function text(html: string): string {
  let s = /<body[^>]*>([\s\S]*)<\/body>/i.exec(html)?.[1] ?? html;
  s = s
    .replace(/<(script|style|noscript|svg|nav|footer|header|figure|sup)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<(br|\/p|\/div|\/li|\/h[1-6]|\/tr|\/table|\/ul|\/ol|\/dd|\/dt|\/blockquote|\/section)\b[^>]*>/gi, "\n")
    .replace(/<li\b[^>]*>/gi, "\n- ")
    .replace(/<(td|th)\b[^>]*>/gi, " | ")
    .replace(/<[^>]+>/g, " ");
  return decode(s)
    .replace(/\[(\d+|edit|citation needed)\]/gi, "")
    .split("\n")
    .map((l) => l.replace(/[ \t ]+/g, " ").trim())
    .filter((l) => l && l !== "-" && l !== "|")
    .join("\n");
}

// Paragraphs gathered into pieces of about `size` characters
export function chunks(text: string, size = 900): string[] {
  const out: string[] = [];
  let cur = "";
  for (const p of text.split("\n")) {
    if (cur && cur.length + p.length > size) {
      out.push(cur);
      cur = "";
    }
    if (p.length > size * 1.6) for (let i = 0; i < p.length; i += size) out.push(p.slice(i, i + size));
    else cur += (cur ? "\n" : "") + p;
  }
  if (cur) out.push(cur);
  return out;
}

function overlap(text: string, roots: Set<string>) {
  let hits = 0;
  const found = new Set<string>();
  for (const w of words(text)) {
    const r = root(w);
    if (roots.has(r)) {
      hits++;
      found.add(r);
    }
  }
  return { found: found.size, hits };
}

// The kit page's searches for a question, without the AI: its first three keywords, its two longest, and each of
// those alone. "split meet" is the same search as "meet split".
export function queries(kw: string[]): string[] {
  const long = [...kw].sort((a, b) => b.length - a.length);
  const out = new Map<string, string>();
  for (const q of [
    kw.length >= 2 && kw.slice(0, 3).join(" "),
    long.length >= 2 && long.slice(0, 2).join(" "),
    ...long.slice(0, 2),
  ])
    if (q && !out.has(q.split(" ").sort().join(" "))) out.set(q.split(" ").sort().join(" "), q);
  return [...out.values()];
}

type Candidate = { entry: Entry; score: number };

// A book's pages for the question: each search's three best, as the kit asks Kiwix, scored by the words it found
// them with; and pages whose titles start with the question's words, each word alone and each pair with the second
// cut to its root, so "purify water" finds "Water purification". A redirect counts by its own title: "Temperature"
// finds the page it leads to. Not the files pages are made from, such as the raw template of a collection's home page,
// which its index can hold too, nor that home page, which lists the collection's documents only once a script runs:
// neither answers anything.
async function candidates(zim: Zim, kw: string[], roots: Set<string>, rest: Rest): Promise<Candidate[]> {
  const seen = new Map<number, Candidate>();
  let home: number | undefined;
  try {
    if (documents(zim).length) home = zim.mainPage()?.index;
  } catch {} // a book without one
  const add = (e: Entry, extra: number) => {
    const entry = zim.follow(e);
    if (!entry.mime.startsWith("text/html") || entry.index === home || !zim.page(entry)) return;
    const score = overlap(e.title, roots).found * 3 + extra;
    const known = seen.get(entry.index);
    if (!known || known.score < score) seen.set(entry.index, { entry, score });
  };
  const index = Fulltext.of(zim);
  if (index)
    for (const q of queries(kw)) {
      await rest();
      index.search(q, 3).forEach((e, rank) => add(e, q.split(" ").length + 1 / (1 + rank)));
    }
  const longest = [...kw].sort((a, b) => b.length - a.length).slice(0, 4); // the likeliest to be in a title
  const prefixes = new Set<string>();
  for (const a of longest) {
    prefixes.add(a);
    for (const b of longest) if (a !== b) prefixes.add(`${a} ${root(b)}`);
  }
  for (const p of prefixes) {
    await rest();
    for (const e of zim.titles(p, p.includes(" ") ? 10 : 5)) add(e, 0);
  }
  return [...seen.values()];
}

// A collection of documents (Kiwix's zimgit books, made by nautilus) lists them in database.js, as Python writes a list
// of dictionaries: each one's title (ti), description (dsc), authors (aut) and files (fp, under files/)
export type Doc = { title: string; text: string; by: string; files: string[] };

export function database(js: string): Doc[] {
  type Value = string | Value[] | { [key: string]: Value } | null;
  let i = js.indexOf("[");
  if (i < 0) return [];
  const skip = () => {
    while (i < js.length && /[\s,:]/.test(js[i])) i++;
  };
  const quoted = (): string => {
    const q = js[i++];
    let out = "";
    while (i < js.length && js[i] !== q) {
      const ch = js[i++];
      if (ch !== "\\") {
        out += ch;
        continue;
      }
      const e = js[i++];
      const hex = (n: number) => {
        const code = parseInt(js.slice(i, i + n), 16);
        i += n;
        return Number.isNaN(code) ? "" : String.fromCodePoint(code);
      };
      out +=
        e === "n"
          ? "\n"
          : e === "t"
            ? "\t"
            : e === "r"
              ? ""
              : e === "x"
                ? hex(2)
                : e === "u"
                  ? hex(4)
                  : e === "U"
                    ? hex(8)
                    : e;
    }
    i++;
    return out;
  };
  const value = (): Value => {
    skip();
    const ch = js[i];
    if (ch === "'" || ch === '"') return quoted();
    if (ch === "[") {
      i++;
      const list: Value[] = [];
      for (skip(); i < js.length && js[i] !== "]"; skip()) list.push(value());
      i++;
      return list;
    }
    if (ch === "{") {
      i++;
      const dict: { [key: string]: Value } = {};
      for (skip(); i < js.length && js[i] !== "}"; skip()) {
        const key = value();
        skip();
        if (js[i] === "}") break;
        const v = value();
        if (typeof key === "string") dict[key] = v;
      }
      i++;
      return dict;
    }
    i += /^[\w.+-]*/.exec(js.slice(i, i + 40))![0].length || 1; // a number, True, False or None
    return null;
  };
  const list = value();
  if (!Array.isArray(list)) return [];
  const docs: Doc[] = [];
  for (const d of list) {
    if (!d || typeof d !== "object" || Array.isArray(d)) continue;
    const text = (k: string) => (typeof d[k] === "string" ? (d[k] as string).trim() : "");
    const files = Array.isArray(d.fp) ? d.fp.filter((f): f is string => typeof f === "string" && f !== "") : [];
    if (text("ti") && files.length) docs.push({ title: text("ti"), text: text("dsc"), by: text("aut"), files });
  }
  return docs;
}

const collections = new WeakMap<Zim, Doc[]>();

// A collection's documents, or none for any other book
export function documents(zim: Zim): Doc[] {
  let docs = collections.get(zim);
  if (docs) return docs;
  docs = [];
  try {
    const list = zim.find(zim.content, "database.js") ?? zim.find("-", "database.js");
    if (list) docs = database(utf8(zim.read(list)));
  } catch {} // not a collection, or one this phone can't read: its pages are searched as ever
  collections.set(zim, docs);
  return docs;
}

// A collection's documents for the question, scored as passages are: the words found in each one's title, description
// and authors, the title's counting most
function inDocuments(book: Book, zim: Zim, roots: Set<string>): (Passage & { score: number })[] {
  const found: (Passage & { score: number })[] = [];
  for (const d of documents(zim)) {
    const all = overlap(`${d.title}\n${d.text}\n${d.by}`, roots);
    if (!all.found) continue;
    const entry = zim.find(zim.content, `files/${d.files[0]}`);
    if (!entry) continue;
    found.push({
      book: book.id,
      bookTitle: book.title,
      title: d.title,
      page: address(zim, entry),
      text: d.text,
      by: d.by || undefined,
      file: /\.(\w{2,4})$/.exec(d.files[0])?.[1].toLowerCase(),
      score: all.found * 3 + overlap(d.title, roots).found * 2 + Math.min(all.hits, 12) * 0.5,
    });
  }
  return found.sort((a, b) => b.score - a.score).slice(0, 3);
}

// Template tags left unfilled, as in a page made to be filled in by a script ({{ title }}, {% if %}): never an answer
const TEMPLATE = /\{\{[^}]*\}\}|\{%[^%]*%\}/;

// The best passages for a question, at most `limit`, the best first. A phone's books take a second or more to search
// together, so it goes a step at a time, a search or a page, with a turn for the rest of the app between (rest).
export async function search(question: string, books: Book[], limit = 5, rest = pace()): Promise<Passage[]> {
  const kw = keywords(question).slice(0, 6);
  if (!kw.length) return [];
  const roots = new Set(kw.map(root));
  const all: (Candidate & { book: Book })[] = [];
  for (const book of books)
    try {
      for (const c of await candidates(book.zim(), kw, roots, rest)) all.push({ book, ...c });
    } catch {} // a book this phone can't open: the others still can be
  // The best pages, the shortest titles (the most general) first among equals, at most three from a book
  const perBook = new Map<string, number>();
  const pages = all
    .sort((a, b) => b.score - a.score || a.entry.title.length - b.entry.title.length)
    .filter((p) => {
      perBook.set(p.book.id, (perBook.get(p.book.id) ?? 0) + 1);
      return perBook.get(p.book.id)! <= 3;
    })
    .slice(0, 8);
  const found: (Passage & { score: number })[] = [];
  for (const { book, entry, score } of pages) {
    await rest();
    let html: string;
    let zim: Zim;
    try {
      zim = book.zim();
      html = utf8(zim.read(entry));
    } catch {
      continue; // a page this phone can't read: the others still can be
    }
    const best = chunks(text(html))
      .filter((piece) => !TEMPLATE.test(piece))
      .map((piece, position) => {
        const o = overlap(piece, roots);
        return { piece, score: score * 0.5 + o.found * 3 + Math.min(o.hits, 12) * 0.5 - position * 0.15 };
      })
      .sort((a, b) => b.score - a.score)[0];
    if (!best) continue;
    found.push({
      book: book.id,
      bookTitle: book.title,
      title: entry.title,
      page: address(zim, entry),
      text: best.piece,
      score: best.score,
    });
  }
  for (const book of books)
    try {
      await rest();
      found.push(...inDocuments(book, book.zim(), roots));
    } catch {} // a book this phone can't open
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _, ...p }) => p);
}
