// A book from a file, such as one another phone sent with AirDrop or Quick Share, or one saved in Files: checked, named
// and filed in the library like a downloaded one. Only the app's own books: the name a book gives itself says which.
// Nothing proves a copy is what Kiwix published, so it never takes the place of a book on the phone without asking,
// and it's a copy, "not checked yet", until the phone can check it against Kiwix's own (downloads.ts).
import { Directory } from "expo-file-system";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Alert, Platform } from "react-native";

import { addBook, adding, moveBook } from "../../modules/kit-files";

import { closeBook, openBook } from "@/kit/books";
import { catalog } from "@/kit/catalog";
import { libraryPath, removeBook } from "@/kit/downloads";
import { size } from "@/kit/format";
import { ZIM } from "@/kit/kiwix";
import { spaceLeft } from "@/kit/qa";
import { store } from "@/kit/store";
import type { Zim } from "@/kit/zim";

const SPARE = 5e8; // room a copy leaves free on the phone, as a download does

const byId = new Map(catalog.map((b) => [b.id, b]));
const dateOf = (file: string) => ZIM.exec(file)?.[2] ?? "";

export type Outcome =
  | { added: string } // the book's id
  | { have: string } // on the phone already, as new or newer
  | { kept: string } // the person kept the phone's own
  | { refused: "not-a-book" | "not-ours" | "damaged" | "space" | "failed"; bytes?: number };

// Asks the person a yes or no question: yes to go ahead
export type Ask = (title: string, message: string) => Promise<boolean>;

const CHECKED = "Tinfoil Kit checks copies against the original the next time this phone is online.";
const MONTHS = "January February March April May June July August September October November December".split(" ");

// "October 2026", from a file's name
function month(file?: string): string | undefined {
  const date = ZIM.exec(file ?? "")?.[2];
  return date && `${MONTHS[Number(date.slice(5)) - 1]} ${date.slice(0, 4)}`;
}

// Whether a copy takes the place of the book on the phone, which may have come from Kiwix
function replaceQuestion(id: string, theirs: string, mine?: string): [string, string] {
  const [a, b] = [month(theirs), month(mine)];
  return [
    `Replace your copy of ${byId.get(id)?.title ?? "this book"}?`,
    (a && b ? `This copy is from ${a}, yours from ${b}. ` : "") + CHECKED,
  ];
}

export const askFirst: Ask = (title, message) =>
  new Promise((resolve) =>
    Alert.alert(
      title,
      message,
      [
        { text: "Keep mine", style: "cancel", onPress: () => resolve(false) },
        { text: "Replace", style: "destructive", onPress: () => resolve(true) },
      ],
      { cancelable: true, onDismiss: () => resolve(false) },
    ),
  );

// Which of the app's books a file is, by the name the book gives itself (with its edition, for books in several), else
// by its file name, and Kiwix's name for its file
export function identify(zim: Zim, name: string): { id: string; file: string } | undefined {
  const meta = (key: string) => zim.metadata(key)?.trim() || undefined;
  const own = meta("Name");
  const flavour = meta("Flavour");
  const named = ZIM.exec(name);
  for (const edition of [own && flavour && `${own}_${flavour}`, own, named?.[1]]) {
    const book = edition && catalog.find((b) => b.editions.includes(edition));
    if (!book) continue;
    const date = named?.[1] === edition ? named[2] : /^\d{4}-\d{2}/.exec(meta("Date") ?? "")?.[0];
    return { id: book.id, file: date ? `${edition}_${date}.zim` : `${edition}.zim` };
  }
  return undefined;
}

// What to tell the person, if anything: they know already when they kept their own
export function describe(o: Outcome): [string, string] | undefined {
  const title = (id: string) => byId.get(id)?.title ?? "The book";
  if ("kept" in o) return undefined;
  if ("added" in o)
    return [`${title(o.added)} is on this phone`, `It's in your library, ready without the internet. ${CHECKED}`];
  if ("have" in o)
    return [`${title(o.have)} is on this phone already`, "The copy here is as new as that one, or newer."];
  if (o.refused === "not-a-book")
    return ["That file isn't a book", "Tinfoil Kit takes its books as ZIM files, like the ones another phone sends."];
  if (o.refused === "not-ours")
    return ["That book isn't one of Tinfoil Kit's", "Tinfoil Kit takes the books listed in Settings."];
  if (o.refused === "damaged")
    return ["That book came through damaged", "It was cut short or changed on the way. Ask for it again."];
  if (o.refused === "space")
    return ["Not enough free space", `The book needs ${size(o.bytes ?? 0)}, and room to spare.`];
  return ["That book couldn't be added", "Try again."];
}

let current: string | undefined; // the file being added
const listeners = new Set<() => void>();

function set(name: string | undefined) {
  current = name;
  listeners.forEach((l) => l());
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

// The file being added, if one is, and how much of it is checked
export function useAdding(): { name: string; percent: number } | undefined {
  const name = useSyncExternalStore(subscribe, () => current);
  const [seen, setSeen] = useState<{ name: string; percent: number }>();
  useEffect(() => {
    if (!name) return;
    const timer = setInterval(() => {
      const { done, total } = adding();
      setSeen({ name, percent: total ? Math.floor((100 * done) / total) : 0 });
    }, 500);
    return () => clearInterval(timer);
  }, [name]);
  return name ? { name, percent: seen?.name === name ? seen.percent : 0 } : undefined;
}

function clear(folder: string) {
  try {
    const d = new Directory(`file://${folder}`);
    if (d.exists) d.delete();
  } catch {} // tried again next time
}

// What's left of a book the app was closed while adding
export function startAdding() {
  if (!current) clear(`${libraryPath()}/adding`);
}

const loaded = () =>
  new Promise<void>((resolve) => {
    if (store.loaded()) return resolve();
    const stop = store.subscribe(() => {
      if (!store.loaded()) return;
      stop();
      resolve();
    });
  });

// Adds a book from a file: `from` is where the phone has it, a file or, on Android, a document another app hands over.
// `ask` asks the person before it takes the place of the book on the phone.
export async function addFile(from: string, name: string, bytes?: number, ask: Ask = askFirst): Promise<Outcome> {
  if (current) return { refused: "failed" }; // one at a time
  set(name);
  try {
    await loaded();
    return await take(from, name, ask, bytes);
  } catch (e) {
    console.error(e);
    return { refused: "failed" };
  } finally {
    set(undefined);
  }
}

async function take(from: string, name: string, ask: Ask, bytes?: number): Promise<Outcome> {
  const library = libraryPath();
  // Android copies it, which takes room; iOS moves its own copy
  if (Platform.OS === "android" && bytes && spaceLeft() < bytes + SPARE) return { refused: "space", bytes };
  const folder = `${library}/adding`;
  clear(folder);
  const incoming = `${folder}/${Date.now()}.zim`;
  let got: Awaited<ReturnType<typeof addBook>>;
  try {
    got = await addBook(from, incoming);
  } catch (e) {
    const code = (e as { code?: string }).code;
    return { refused: code === "ERR_NOT_A_BOOK" ? "not-a-book" : code === "ERR_DAMAGED" ? "damaged" : "failed" };
  }
  let found: ReturnType<typeof identify>;
  try {
    found = identify(openBook(incoming), name);
  } catch {
    found = undefined; // a whole file, but not a book this app can read
  } finally {
    closeBook(incoming);
  }
  if (!found) {
    clear(folder);
    return { refused: "not-ours" };
  }
  let it = store.get().items[found.id];
  if (it?.status === "ready" && it.file && dateOf(found.file) <= dateOf(it.file)) {
    clear(folder);
    return { have: found.id };
  }
  if (it?.status === "ready" && !(await ask(...replaceQuestion(found.id, found.file, it.file)))) {
    clear(folder);
    return { kept: found.id };
  }
  it = store.get().items[found.id]; // as it is now, after the question
  if (it && it.status !== "ready") removeBook(found.id); // its download stops: this takes its place
  try {
    moveBook(incoming, `${library}/${found.file}`);
  } catch {
    clear(folder);
    return { refused: "failed" };
  }
  if (it?.status === "ready" && it.file !== found.file) removeBook(found.id); // the older one, once this one is in
  store.added(found.id, found.file, got.bytes, got.sha256);
  return { added: found.id };
}
