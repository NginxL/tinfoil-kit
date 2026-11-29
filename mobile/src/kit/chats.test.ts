import { expect, jest, test } from "@jest/globals";

import { createChats, titleOf, type Chat } from "./chats";

const memory = (text: string | null = null) => {
  const saved = { text };
  return { saved, storage: { read: async () => saved.text, write: async (t: string) => void (saved.text = t) } };
};

const chat = (id: string, question: string): Chat => ({
  id,
  title: titleOf(question),
  updated: 0,
  turns: [{ question, passages: [], answer: "", state: "searching" }],
});

test("chats are kept newest first, each answer as far as it got, and a chat can go", async () => {
  jest.useFakeTimers();
  const { saved, storage } = memory();
  const chats = createChats(storage);
  await chats.load();
  chats.put(chat("a", "How do I purify water?"));
  chats.put(chat("b", "How do I treat a burn?"));
  chats.turn("a", { state: "writing", answer: "1. Boil it" });
  expect(chats.all().map((c) => c.id)).toEqual(["b", "a"]); // an answer coming in doesn't move its chat
  expect(chats.get("a")?.turns[0]).toMatchObject({ state: "writing", answer: "1. Boil it" });
  chats.remove("b");
  expect(saved.text).toBeNull(); // written once the answer settles
  jest.advanceTimersByTime(500);
  expect(JSON.parse(saved.text!).map((c: Chat) => c.id)).toEqual(["a"]);

  // Opened again: an answer the app closed on is as far as it got
  const again = createChats(storage);
  await again.load();
  expect(again.get("a")?.turns[0]).toMatchObject({ state: "stopped", answer: "1. Boil it" });
});

test("a damaged file starts again, and a long first question names its chat shortly", async () => {
  const chats = createChats(memory("{not json").storage);
  await chats.load();
  expect(chats.all()).toEqual([]);
  expect(titleOf("  How do I   purify water?  ")).toBe("How do I purify water?");
  expect(titleOf("My neighbour fell off a ladder and his leg looks bent the wrong way, what do I do?")).toBe(
    "My neighbour fell off a ladder and his leg looks bent the…",
  );
});
