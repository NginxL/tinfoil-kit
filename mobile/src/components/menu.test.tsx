import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { Alert, Text, type AlertButton } from "react-native";

import { chats, openChat, useOpenChat, type Chat, type Turn } from "@/kit/chats";

import { closeMenu, grouped, Menu, openMenu, searched, SideMenu } from "./menu";

const mockNavigate = jest.fn();
const mockDismissAll = jest.fn();
let mockPath = "/";
jest.mock("expo-router", () => ({
  router: { navigate: (to: unknown) => mockNavigate(to), dismissAll: () => mockDismissAll() },
  usePathname: () => mockPath,
  Stack: { Screen: () => null },
}));
jest.mock(
  "react-native-safe-area-context",
  () => jest.requireActual<{ default: object }>("react-native-safe-area-context/jest/mock").default,
);

const HOUR = 3600 * 1000;
const now = new Date(2026, 10, 29, 16, 0).getTime(); // a Sunday afternoon
const turn = (question: string, answer: string): Turn => ({ question, passages: [], answer, state: "done" });
const chat = (id: string, hoursAgo: number, t = turn("How do I boil water?", "1. Boil it [1].")): Chat => ({
  id,
  title: `Chat ${id}`,
  updated: now - hoursAgo * HOUR,
  turns: [t],
});

beforeEach(async () => {
  mockPath = "/";
  mockNavigate.mockClear();
  mockDismissAll.mockClear();
  await act(async () => {
    chats.clear();
    openChat(undefined);
    closeMenu();
  });
});

test("chats are grouped by when they were last asked in", () => {
  const all = [chat("a", 1), chat("b", 20), chat("c", 24 * 3), chat("d", 24 * 30)];
  expect(grouped(all, now).map((g) => [g.label, g.chats.map((c) => c.id)])).toEqual([
    ["Today", ["a"]],
    ["Yesterday", ["b"]],
    ["Previous 7 days", ["c"]],
    ["Earlier", ["d"]],
  ]);
});

test("searching finds chats by the words in their questions and answers", () => {
  const all = [chat("a", 1), chat("b", 2, turn("A deep cut", "1. Press hard on it [1]."))];
  expect(searched(all, "  ").map((c) => c.id)).toEqual(["a", "b"]);
  expect(searched(all, "PRESS hard").map((c) => c.id)).toEqual(["b"]);
  expect(searched(all, "boil").map((c) => c.id)).toEqual(["a"]);
  expect(searched(all, "chat b").map((c) => c.id)).toEqual(["b"]); // the title too
});

// What the menu leaves open, as Ask sees it
function Open() {
  return <Text>{useOpenChat() ?? "none"}</Text>;
}

test("the menu goes to the top of each part of the app, opens a chat or a new one, and one can go after asking first", async () => {
  const user = userEvent.setup();
  await act(async () => {
    chats.put(chat("a", 1));
    chats.put(chat("b", 2));
  });
  mockPath = "/settings/testing"; // a screen inside Settings, as a wide screen's column is beside
  await render(
    <>
      <Menu />
      <Open />
    </>,
  );
  await user.press(screen.getByTestId("menu-map"));
  expect(mockNavigate).toHaveBeenLastCalledWith("/map");
  await user.press(screen.getByTestId("menu-reading"));
  expect(mockNavigate).toHaveBeenLastCalledWith("/reading");
  await user.press(screen.getByTestId("menu-settings"));
  expect(mockDismissAll).toHaveBeenCalledTimes(1); // back to Settings' top
  expect(mockNavigate).toHaveBeenCalledTimes(2);

  await user.press(screen.getByText("Chat a"));
  expect(mockNavigate).toHaveBeenLastCalledWith("/");
  expect(screen.getByText("a")).toBeOnTheScreen();
  await user.press(screen.getByTestId("menu-new"));
  expect(screen.getByText("none")).toBeOnTheScreen();

  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await user.longPress(screen.getByText("Chat b"));
  expect(alert.mock.calls[0][0]).toBe('Delete "Chat b"?');
  await act(async () => (alert.mock.calls[0][2] as AlertButton[]).find((b) => b.text === "Delete")!.onPress?.());
  expect(screen.queryByText("Chat b")).toBeNull();
  expect(chats.all().map((c) => c.title)).toEqual(["Chat a"]);
});

test("the part on screen is marked, and the chat open in Ask; searching narrows the chats", async () => {
  const user = userEvent.setup();
  await act(async () => {
    chats.put(chat("a", 1));
    chats.put(chat("b", 2, turn("A deep cut", "1. Press hard.")));
    openChat("a");
  });
  mockPath = "/settings/testing";
  const { rerender } = await render(<Menu />);
  expect(screen.getByTestId("menu-settings")).toBeSelected();
  expect(screen.getByTestId("chat-a")).not.toBeSelected(); // Ask isn't on screen
  mockPath = "/";
  await rerender(<Menu />);
  expect(screen.getByTestId("chat-a")).toBeSelected();

  await user.type(screen.getByPlaceholderText("Search chats"), "press");
  expect(screen.queryByText("Chat a")).toBeNull();
  expect(screen.getByText("Chat b")).toBeOnTheScreen();
  await user.clear(screen.getByPlaceholderText("Search chats"));
  await user.type(screen.getByPlaceholderText("Search chats"), "nothing like it");
  expect(screen.getByText("No chats with those words.")).toBeOnTheScreen();
});

test("on a phone the menu slides over the screen when opened, and a tap beside it closes it", async () => {
  const user = userEvent.setup();
  await render(<SideMenu />);
  expect(screen.queryByTestId("menu-new")).toBeNull();
  await act(async () => openMenu());
  expect(screen.getByTestId("menu-new")).toBeOnTheScreen();
  expect(screen.getByText("Your chats show here. They stay on this phone.")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Close the menu" }));
  await waitFor(() => expect(screen.queryByTestId("menu-new")).toBeNull());
});
