import { expect, jest, test } from "@jest/globals";
import { act, render, screen } from "@testing-library/react-native";

import type { Page } from "../../modules/kit-files";

import { Reader } from "./reader";

// The page view is native: a stand-in that lets the test say what the page is doing
let mockSay: ((page: Page) => void) | undefined;
jest.mock("../../modules/kit-files", () => {
  const { createElement } = jest.requireActual<typeof import("react")>("react");
  const { View } = jest.requireActual<typeof import("react-native")>("react-native");
  function Pages({ onPage }: { onPage(e: { nativeEvent: Page }): void }) {
    mockSay = (page) => onPage({ nativeEvent: page });
    return createElement(View, { testID: "book-pages" });
  }
  return { bookView: () => Pages };
});
jest.mock("@/kit/books", () => ({
  openBook: () => ({ mainPage: () => undefined, titles: () => [] }),
  origin: (id: string) => `zim://${id}`,
  address: () => "/",
}));
jest.mock("@/kit/fulltext", () => ({ Fulltext: { of: () => undefined } }));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/library" }));
jest.mock("@/kit/store", () => ({
  useKit: () => ({ items: { "zimgit-medicine_en": { status: "ready", file: "zimgit-medicine_en.zim" } } }),
}));
jest.mock("expo-router", () => ({
  Stack: { Screen: () => null, Toolbar: Object.assign(() => null, { Button: () => null }) },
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
  await render(<Reader id="zimgit-medicine_en" back="Library" />);
  expect(screen.getByTestId("book-opening")).toBeOnTheScreen();
  expect(screen.getByTestId("book-home")).toBeOnTheScreen(); // the toolbar stays usable

  await act(async () => mockSay?.(page({ title: "zim://zimgit-medicine_en/" }))); // Android's title until the page's
  expect(screen.getByTestId("book-opening")).toBeOnTheScreen();

  await act(async () => mockSay?.(page({ title: "Field medicine" })));
  expect(screen.queryByTestId("book-opening")).toBeNull();
  expect(screen.getByTestId("book-loading")).toBeOnTheScreen();

  await act(async () => mockSay?.(page({ title: "Field medicine", loading: false })));
  expect(screen.queryByTestId("book-loading")).toBeNull();

  // Another page of the book: the bar again, never the cover
  await act(async () => mockSay?.(page({ url: "zim://zimgit-medicine_en/fever", title: "Field medicine" })));
  expect(screen.getByTestId("book-loading")).toBeOnTheScreen();
  expect(screen.queryByTestId("book-opening")).toBeNull();
});

test("a page that never says it has loaded still shows after a while", async () => {
  jest.useFakeTimers();
  await render(<Reader id="zimgit-medicine_en" back="Library" />);
  expect(screen.getByTestId("book-opening")).toBeOnTheScreen();
  await act(async () => jest.advanceTimersByTime(10000));
  expect(screen.queryByTestId("book-opening")).toBeNull();
  jest.useRealTimers();
});
