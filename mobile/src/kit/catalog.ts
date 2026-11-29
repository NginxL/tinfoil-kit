// What a phone can get: the kit's books (kit.json's library, with the website's titles and sizes in sources.json), and
// the AI for a phone without one built in. A copy of both files goes into the app when it's built; the website serves
// newer ones.
import kitJson from "../../../site/kit.json";
import sourcesJson from "../../../site/sources.json";

// One of the sizes Kiwix publishes a book in, as the phone offers it
export type Edition = { name: string; label: string; bytes: number };

export type Book = {
  id: string; // the kit's name for it, e.g. wikipedia_en_all_maxi
  title: string;
  why: string;
  group: string;
  starter: boolean; // one of the kit's try-it books
  editions: string[]; // every Kiwix name that is this book, for telling a kit's or a file's copy of it
  options: Edition[]; // the sizes the phone offers, smallest first: one for most books
  edition: string; // the one it gets unless the person picks another
  bytes?: number; // the size of that one
};

type Source = { id: string; group: string; title: string; why: string; bytes?: number };
type LibraryEntry = { zim: string; enabled?: boolean; starter?: boolean };

// Kiwix publishes some books in several editions: maxi (with pictures), nopic and mini (the opening of each article).
const FLAVORS = ["mini", "nopic", "maxi"];

export function editions(id: string): string[] {
  const m = /^(.*)_(maxi|nopic|mini)$/.exec(id);
  if (!m) return [id];
  return FLAVORS.slice(0, FLAVORS.indexOf(m[2]) + 1).map((f) => `${m[1]}_${f}`);
}

// The editions Kiwix publishes of the kit's books that come in several, with their sizes (the kiwix search workflow,
// 2026-11-29). The phone gets the smallest, except Wikipedia: the opening paragraphs alone answer too little, so it
// gets the best 50,000 articles in full, as the kit's essentials do. A download tells the real size. A title here
// stands in for the website's when that names an edition the phone doesn't get by itself.
const OPTIONS: Record<string, { pick?: string; title?: string; sizes: [string, string, number][] }> = {
  wikipedia_en_all_maxi: {
    pick: "wikipedia_en_top_nopic",
    title: "Wikipedia",
    sizes: [
      ["wikipedia_en_top_mini", "Best 50,000 articles, opening paragraphs", 297e6],
      ["wikipedia_en_top_nopic", "Best 50,000 articles, text only", 2.7e9],
      ["wikipedia_en_top_maxi", "Best 50,000 articles, with pictures", 7.0e9],
      ["wikipedia_en_all_mini", "Every article, opening paragraphs", 14.4e9],
      ["wikipedia_en_all_nopic", "Every article, text only", 52.7e9],
      ["wikipedia_en_all_maxi", "Every article, with pictures", 127.4e9],
    ],
  },
  mdwiki_en_all_maxi: { sizes: [["mdwiki_en_all_maxi", "With pictures", 2.3e9]] },
  appropedia_en_all_maxi: { sizes: [["appropedia_en_all_maxi", "With pictures", 582e6]] },
  energypedia_en_all_nopic: {
    sizes: [
      ["energypedia_en_all_nopic", "Text only", 723e6],
      ["energypedia_en_all_maxi", "With pictures", 800e6],
    ],
  },
  wiktionary_en_all_nopic: { sizes: [["wiktionary_en_all_nopic", "Text only", 14.8e9]] },
  wikibooks_en_all_maxi: {
    sizes: [
      ["wikibooks_en_all_nopic", "Text only", 3.5e9],
      ["wikibooks_en_all_maxi", "With pictures", 4.7e9],
    ],
  },
  wikivoyage_en_all_maxi: {
    sizes: [
      ["wikivoyage_en_all_nopic", "Text only", 273e6],
      ["wikivoyage_en_all_maxi", "With pictures", 1.1e9],
    ],
  },
  wikiversity_en_all_maxi: {
    sizes: [
      ["wikiversity_en_all_nopic", "Text only", 1.6e9],
      ["wikiversity_en_all_maxi", "With pictures", 2.1e9],
    ],
  },
};

export function buildCatalog(library: LibraryEntry[], sources: Source[]): Book[] {
  const byId = new Map(sources.map((s) => [s.id, s]));
  return library
    .filter((e) => e.enabled !== false && byId.has(e.zim))
    .map((e) => {
      const s = byId.get(e.zim)!;
      const known = OPTIONS[e.zim];
      // A book in one edition is the kit's, at the kit's size. One in several the app doesn't know yet: the first of
      // its editions Kiwix publishes, smallest first, sized once it downloads.
      const options = known
        ? known.sizes.map(([name, label, bytes]) => ({ name, label, bytes }))
        : editions(e.zim).length === 1 && s.bytes
          ? [{ name: e.zim, label: "", bytes: s.bytes }]
          : [];
      const edition = known?.pick ?? options[0]?.name ?? e.zim;
      return {
        id: e.zim,
        title: known?.title ?? s.title,
        why: s.why,
        group: s.group,
        starter: e.starter === true,
        editions: [...new Set([...editions(e.zim), ...options.map((o) => o.name)])],
        options,
        edition,
        bytes: options.find((o) => o.name === edition)?.bytes,
      };
    });
}

export const catalog: Book[] = buildCatalog(kitJson.library as LibraryEntry[], sourcesJson.sources as Source[]);

export const groups: string[] = [...new Set(catalog.map((b) => b.group))];

export const starter: Book[] = catalog.filter((b) => b.starter);

const byId = new Map(catalog.map((b) => [b.id, b]));

export function book(id: string): Book | undefined {
  return byId.get(id);
}

// Where to look for a book in Kiwix's catalog: the edition picked, else every edition, smallest first
export function lookFor(b: Book, picked?: string): string[] {
  if (picked && b.editions.includes(picked)) return [picked];
  return b.options.length ? [b.edition] : b.editions;
}

// The size of a book in an edition, when it's known
export function bytesIn(b: Book, edition = b.edition): number | undefined {
  return b.options.find((o) => o.name === edition)?.bytes;
}

export function bytesOf(books: Book[]): number {
  return books.reduce((sum, b) => sum + (b.bytes ?? 0), 0);
}

// The AI a phone downloads when it has none built in: Google's open Gemma 4 E2B, in its build for phones (LiteRT-LM), from
// Google's own page on Hugging Face, at the commit the app was made with, checked against that file's SHA-256. The
// download tells its exact size.
const HUGGING_FACE = process.env.EXPO_PUBLIC_HUGGING_FACE || "https://huggingface.co";
export const MODEL = {
  id: "gemma-4-E2B-it",
  title: "AI for this phone",
  file: "gemma-4-E2B-it.litertlm",
  url: `${HUGGING_FACE}/litert-community/gemma-4-E2B-it-litert-lm/resolve/6e5c4f1e395deb959c494953478fa5cec4b8008f/gemma-4-E2B-it.litertlm`,
  bytes: 2.59e9,
  sha256: "181938105e0eefd105961417e8da75903eacda102c4fce9ce90f50b97139a63c",
};
