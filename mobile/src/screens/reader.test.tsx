import { expect, jest, test } from "@jest/globals";
import { act, fireEvent, render, screen, userEvent } from "@testing-library/react-native";
import type { Ref } from "react";

import type { Page } from "../../modules/kit-files";
import { book } from "@/kit/test-zim";
import { Zim } from "@/kit/zim";

import { Reader } from "./reader";

// The page view is native: a stand-in that lets the test say what the page is doing
let mockSay: ((page: Page) => void) | undefined;
const mockPrintPage = jest.fn();
jest.mock("../../modules/kit-files", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  const { useImperativeHandle } = jest.requireActual<typeof import("react")>("react");
  function Pages({ onPage, ref }: { onPage(e: { nativeEvent: Page }): void; ref: Ref<unknown> }) {
    mockSay = (page) => onPage({ nativeEvent: page });
    useImperativeHandle(ref, () => ({ print: () => mockPrintPage() }));
    return createElement(View, { testID: "book-pages" });
  }
  return { bookView: () => Pages, canPrint: () => true };
});
let mockZim: Zim | undefined; // a real book, or a stand-in with no pages
const mockPreview = jest.fn(async (..._: unknown[]) => true);
jest.mock("@/kit/books", () => ({
  openBook: () => mockZim ?? { mainPage: () => undefined, titles: () => [] },
  origin: (id: string) => `zim://${id}`,
  address: (_: unknown, entry: { path: string }) => `/${entry.path.split("/").map(encodeURIComponent).join("/")}`,
  preview: (...args: unknown[]) => mockPreview(...args),
  cover: () => null,
}));
jest.mock("@/kit/fulltext", () => ({ Fulltext: { of: () => undefined } }));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/library" }));
jest.mock("@/kit/store", () => {
  const state = {
    items: {
      "zimgit-medicine_en": { status: "ready", file: "zimgit-medicine_en.zim" },
      "zimgit-water_en": { status: "ready", file: "zimgit-water_en.zim" },
    },
  };
  return { useKit: (pick?: (s: typeof state) => unknown) => (pick ? pick(state) : state) };
});
// The header's options, for its search field
let mockOptions: {
  title?: string;
  headerSearchBarOptions?: { onChangeText(e: { nativeEvent: { text: string } }): void };
};
const mockPush = jest.fn();
jest.mock("expo-router", () => ({
  router: { push: (...args: unknown[]) => mockPush(...args) },
  Stack: {
    Screen: ({ options }: { options: typeof mockOptions }) => {
      mockOptions = options;
      return null;
    },
    Toolbar: Object.assign(() => null, { Button: () => null, View: () => null }),
  },
}));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const page = (more: Partial<Page>): Page => ({
  url: "zim://zimgit-medicine_en/",
  title: "",
  back: false,
  forward: false,
  loading: true,
  ...more,
});

test("a book shows its name on paper until its first page has its title, then a thin bar while it finishes", async () => {
  await render(<Reader id="zimgit-medicine_en" back="Reading" />);
  expect(screen.getByTestId("book-opening")).toBeOnTheScreen();
  expect(screen.getByTestId("book-home")).toBeOnTheScreen(); // the toolbar stays usable

  await act(async () => mockSay?.(page({ title: "zim://zimgit-medicine_en/" }))); // Android's title until the page's
  expect(screen.getByTestId("book-opening")).toBeOnTheScreen();

  await act(async () => mockSay?.(page({ title: "Field medicine" })));
  expect(screen.queryByTestId("book-opening")).toBeNull();
  expect(screen.getByTestId("book-loading")).toBeOnTheScreen();

  await act(async () => mockSay?.(page({ title: "Field medicine", loading: false })));
  expect(screen.queryByTestId("book-loading")).toBeNull();

  // On paper as it's shown, on the phone's print screen
  await userEvent.setup().press(screen.getByRole("button", { name: "Print this page" }));
  expect(mockPrintPage).toHaveBeenCalled();

  // Another page of the book: the bar again, never the cover
  await act(async () => mockSay?.(page({ url: "zim://zimgit-medicine_en/fever", title: "Field medicine" })));
  expect(screen.getByTestId("book-loading")).toBeOnTheScreen();
  expect(screen.queryByTestId("book-opening")).toBeNull();
});

test("a page that never says it has loaded still shows after a while", async () => {
  jest.useFakeTimers();
  await render(<Reader id="zimgit-medicine_en" back="Reading" />);
  expect(screen.getByTestId("book-opening")).toBeOnTheScreen();
  await act(async () => jest.advanceTimersByTime(10000));
  expect(screen.queryByTestId("book-opening")).toBeNull();
  jest.useRealTimers();
});

// As nautilus makes most of the try-it books: a home page a script fills from database.js, and the files it lists
const collection = book(
  [
    {
      ns: "C",
      path: "home",
      body: "<html><head><title>Water treatment</title></head><body><p>Loading…</p></body></html>",
    },
    { ns: "M", path: "Description", mime: "text/plain", body: "Resources about water collection and purification" },
    {
      ns: "C",
      path: "database.js",
      mime: "text/javascript",
      body:
        "var DATABASE = [\n" +
        "{'ti': 'Distillation For Home Water Treatment', 'dsc': 'For people with a water quality problem', " +
        "'aut': 'Michigan State University', 'fp': ['distillation.pdf']},\n" +
        "{'ti': 'Purifying Water During an Emergency', 'dsc': 'Boil it, or use bleach.', 'aut': 'Washington State', " +
        "'fp': ['purifying.pdf', 'purifying-es.pdf']},\n" +
        "{'ti': 'Lost file', 'dsc': 'Water', 'aut': '', 'fp': ['missing.pdf']},\n" +
        "];\n",
    },
    { ns: "C", path: "files/distillation.pdf", mime: "application/pdf", body: "%PDF-1.4" },
    { ns: "C", path: "files/purifying.pdf", mime: "application/pdf", body: "%PDF-1.4" },
    { ns: "C", path: "files/purifying-es.pdf", mime: "application/pdf", body: "%PDF-1.4" },
  ],
  { main: "home" },
);

test("a collection opens at its own list of documents, searched as it's typed, and a document in the phone's viewer", async () => {
  mockZim = new Zim(collection);
  try {
    await render(<Reader id="zimgit-water_en" back="Reading" />);
    expect(screen.getByTestId("collection")).toBeOnTheScreen();
    expect(screen.queryByTestId("book-pages")).toBeNull(); // not the home page a script fills in
    expect(mockOptions.title).toBe("Water treatment");
    expect(screen.getByText("Resources about water collection and purification")).toBeOnTheScreen();
    expect(screen.getByText("3 documents")).toBeOnTheScreen();
    // A row for each of a document's files, named when there are several, and none for one the book doesn't have
    expect(screen.getByTestId("doc-purifying.pdf")).toBeOnTheScreen();
    expect(screen.getByText(/^purifying-es\.pdf · Washington State · \d+ KB$/)).toBeOnTheScreen();
    expect(screen.queryByText("Lost file")).toBeNull();

    // Every word typed, in the title, the description or the authors, in any case and with or without accents
    await act(async () =>
      mockOptions.headerSearchBarOptions?.onChangeText({ nativeEvent: { text: "MICHIGAN distillatión" } }),
    );
    expect(screen.getByText("1 of 3 documents")).toBeOnTheScreen();
    expect(screen.getByTestId("doc-distillation.pdf")).toBeOnTheScreen();
    expect(screen.queryByTestId("doc-purifying.pdf")).toBeNull();
    await act(async () => mockOptions.headerSearchBarOptions?.onChangeText({ nativeEvent: { text: "qwxzy" } }));
    expect(screen.getByText("No document has these words")).toBeOnTheScreen();
    await act(async () => mockOptions.headerSearchBarOptions?.onChangeText({ nativeEvent: { text: "" } }));

    // A tap copies it out of the book for iOS's Quick Look, or another app on Android, once its spinner is up
    await act(async () => {
      fireEvent.press(screen.getByTestId("doc-purifying-es.pdf"));
      await new Promise((done) => setTimeout(done, 100));
    });
    expect(mockPreview).toHaveBeenCalledWith(
      mockZim,
      "/library/zimgit-water_en.zim",
      "files/purifying-es.pdf",
      "application/pdf",
      "Purifying Water During an Emergency",
    );
  } finally {
    mockZim = undefined;
  }
});

test("a collection opened at one of its pages, as Ask does, shows that page", async () => {
  mockZim = new Zim(collection);
  try {
    await render(<Reader id="zimgit-water_en" page="/home" back="Ask" />);
    expect(screen.getByTestId("book-opening")).toBeOnTheScreen(); // the page view's cover, until the page is in
    expect(screen.queryByTestId("collection")).toBeNull();
  } finally {
    mockZim = undefined;
  }
});
