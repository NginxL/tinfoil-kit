import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent, waitFor } from "@testing-library/react-native";
import { Alert, Text, type AlertButton } from "react-native";

import { chats, openChat, useOpenChat, type Chat, type Turn } from "@/kit/chats";
import { store } from "@/kit/store";

import { closeMenu, Frame, grouped, Menu, openMenu, searched } from "./menu";

const mockNavigate = jest.fn();
const mockPush = jest.fn();
const mockDismissAll = jest.fn();
const mockDismissTo = jest.fn();
let mockPath = "/";
jest.mock("expo-router", () => ({
  router: {
    navigate: (to: unknown) => mockNavigate(to),
    push: (to: unknown) => mockPush(to),
    dismissAll: () => mockDismissAll(),
    dismissTo: (to: unknown) => mockDismissTo(to),
  },
  usePathname: () => mockPath,
  Stack: { Screen: () => null },
}));
let mockReachable = true;
jest.mock("expo-network", () => ({ useNetworkState: () => ({ isInternetReachable: mockReachable }) }));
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
  mockReachable = true;
  for (const m of [mockNavigate, mockPush, mockDismissAll, mockDismissTo]) m.mockClear();
  await act(async () => {
    await store.startOver(false);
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

test("the menu opens Settings over the tabs, a chat or a new one in Ask, each from a page over the tabs too", async () => {
  const user = userEvent.setup();
  await act(async () => {
    chats.put(chat("a", 1));
    chats.put(chat("b", 2));
  });
  const shown = () => (
    <>
      <Menu />
      <Open />
    </>
  );
  const { rerender } = await render(shown());
  expect(screen.queryByTestId("menu-downloads")).toBeNull(); // in Settings
  await user.press(screen.getByTestId("menu-settings"));
  expect(mockPush).toHaveBeenLastCalledWith("/settings");
  expect(mockDismissAll).not.toHaveBeenCalled(); // from a tab

  mockPath = "/settings/testing"; // a page inside Settings, as a wide screen's column is beside it
  await rerender(shown());
  await user.press(screen.getByTestId("menu-settings"));
  expect(mockDismissTo).toHaveBeenLastCalledWith("/settings"); // back to Settings' top

  mockPath = "/downloads"; // another page over the tabs, which goes first
  await rerender(shown());
  await user.press(screen.getByTestId("menu-settings"));
  expect(mockDismissAll).toHaveBeenCalledTimes(1);
  expect(mockPush).toHaveBeenLastCalledWith("/settings");

  await user.press(screen.getByText("Chat a"));
  expect(mockDismissAll).toHaveBeenCalledTimes(2);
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

test("Support Tinfoil Kit is over Settings and New chat while there's internet, until a tip goes through", async () => {
  const user = userEvent.setup();
  mockReachable = false;
  const { rerender } = await render(<Menu />);
  expect(screen.queryByTestId("menu-support")).toBeNull(); // the store can't be reached
  mockReachable = true;
  await rerender(<Menu />);
  await user.press(screen.getByTestId("menu-support"));
  expect(mockPush).toHaveBeenLastCalledWith("/support");
  await act(async () => store.tipped());
  expect(screen.queryByTestId("menu-support")).toBeNull();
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

test("on a phone the menu pushes the screen over when opened, and a tap beside it closes it; not before it's set up", async () => {
  const user = userEvent.setup();
  const { rerender } = await render(
    <Frame on={false}>
      <Text>The screen</Text>
    </Frame>,
  );
  await act(async () => openMenu());
  expect(screen.queryByTestId("menu-new")).toBeNull(); // the welcome screen has no menu
  await rerender(
    <Frame on>
      <Text>The screen</Text>
    </Frame>,
  );
  expect(screen.queryByTestId("menu-new")).toBeNull();
  await act(async () => openMenu());
  expect(screen.getByTestId("menu-new")).toBeOnTheScreen();
  expect(screen.getByText("Your chats show here. They stay on this phone.")).toBeOnTheScreen();
  expect(screen.getByText("The screen")).toBeOnTheScreen();
  await user.press(screen.getByRole("button", { name: "Close the menu" }));
  await waitFor(() => expect(screen.queryByTestId("menu-new")).toBeNull());
});
