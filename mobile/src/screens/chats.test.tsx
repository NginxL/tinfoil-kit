import { beforeEach, expect, jest, test } from "@jest/globals";
import { act, render, screen, userEvent } from "@testing-library/react-native";
import { Alert, type AlertButton } from "react-native";

import { chats, openChat, type Chat, type Turn } from "@/kit/chats";

import { ChatList, gist, grouped, when } from "./chats";

const mockBack = jest.fn();
jest.mock("expo-router", () => ({ router: { back: () => mockBack() }, Stack: { Screen: () => null } }));

const HOUR = 3600 * 1000;
const now = new Date(2026, 10, 29, 16, 0).getTime(); // a Sunday afternoon
const turn = (answer: string, more: Partial<Turn> = {}): Turn => ({
  question: "q",
  passages: [],
  answer,
  state: "done",
  ...more,
});
const chat = (id: string, hoursAgo: number, answer = "1. Boil it [1]."): Chat => ({
  id,
  title: `Chat ${id}`,
  updated: now - hoursAgo * HOUR,
  turns: [turn(answer)],
});

beforeEach(async () => {
  await act(async () => {
    chats.clear();
    openChat(undefined);
  });
});

test("chats are grouped by when they were last asked in, and say when as the phone's own lists do", () => {
  const all = [chat("a", 1), chat("b", 20), chat("c", 24 * 3), chat("d", 24 * 30)];
  expect(grouped(all, now).map((g) => [g.label, g.chats.map((c) => c.id)])).toEqual([
    ["Today", ["a"]],
    ["Yesterday", ["b"]],
    ["Previous 7 days", ["c"]],
    ["Earlier", ["d"]],
  ]);
  const as = (t: number, o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(t);
  const time = { hour: "numeric", minute: "2-digit" } as const;
  expect(when(all[0].updated, now)).toBe(as(all[0].updated, time));
  expect(when(all[1].updated, now)).toBe(as(all[1].updated, time)); // under Yesterday
  expect(when(all[2].updated, now)).toBe(as(all[2].updated, { weekday: "short" }));
  expect(when(all[3].updated, now)).toBe(as(all[3].updated, { month: "short", day: "numeric" }));
});

test("each chat's line is its answer's first step, without the numbers citing the books", () => {
  expect(gist(chat("a", 1, "Get help now if: it spurts.\n1. Press hard [1].\n2. Wait."))).toBe("Press hard.");
  expect(gist({ ...chat("b", 1), turns: [turn("", { state: "writing" })] })).toBe("Answering…");
  const passage = { book: "b", bookTitle: "B", title: "T", page: "/T", text: "t" };
  expect(gist({ ...chat("c", 1), turns: [turn("", { state: "failed", passages: [passage] })] })).toBe(
    "Passages from your books",
  );
});

test("a chat opens where Ask is, and one can go after asking first", async () => {
  const user = userEvent.setup();
  await act(async () => {
    chats.put(chat("a", 1));
    chats.put(chat("b", 2));
  });
  await render(<ChatList />);
  await user.press(screen.getByText("Chat a"));
  expect(mockBack).toHaveBeenCalled();

  const alert = jest.spyOn(Alert, "alert").mockImplementation(() => {});
  await user.longPress(screen.getByText("Chat b"));
  expect(alert.mock.calls[0][0]).toBe('Delete "Chat b"?');
  await act(async () => (alert.mock.calls[0][2] as AlertButton[]).find((b) => b.text === "Delete")!.onPress?.());
  expect(screen.queryByText("Chat b")).toBeNull();
  expect(chats.all().map((c) => c.id)).toEqual(["a"]);
});
