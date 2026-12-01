// The chats with the phone's AI, kept on the phone only, in one JSON file in the app's documents: the newest first,
// each a question at a time with the passages found for it and the AI's answer as far as it got.
import { File, Paths } from "expo-file-system";
import { useEffect, useSyncExternalStore } from "react";

import type { Storage } from "./store";
import type { Passage } from "./search";

export type Turn = {
  question: string;
  passages: Passage[];
  answer: string; // as much as the AI has written
  state: "searching" | "writing" | "done" | "stopped" | "failed";
  why?: string; // why it failed: the AI's error code, e.g. ERR_AI_REFUSED
  seconds?: number; // how long it took, once it's done
  coming?: string[]; // the books still downloading when it was asked: the answer comes from the rest
};

export type Chat = { id: string; title: string; updated: number; turns: Turn[] };

const KEEP = 200; // the newest chats; older ones go

export function createChats(storage: Storage) {
  let chats: Chat[] = [];
  let loaded = false;
  const listeners = new Set<() => void>();

  let later: ReturnType<typeof setTimeout> | undefined;
  function set(next: Chat[]) {
    chats = next.slice(0, KEEP);
    listeners.forEach((l) => l());
    // An answer coming in changes it many times a second, so it's written once that settles
    clearTimeout(later);
    later = setTimeout(() => storage.write(JSON.stringify(chats)).catch(() => {}), 500); // the next change writes it again
  }

  return {
    async load() {
      if (loaded) return;
      loaded = true;
      try {
        const text = await storage.read();
        if (text) chats = (JSON.parse(text) as Chat[]).filter((c) => c.id && Array.isArray(c.turns));
        // A question the app closed on mid-answer stays as far as it got
        chats = chats.map((c) => ({
          ...c,
          turns: c.turns.map((t) =>
            t.state === "searching" || t.state === "writing" ? { ...t, state: "stopped" } : t,
          ),
        }));
      } catch {} // a damaged file: start again
      listeners.forEach((l) => l());
    },
    all: () => chats,
    get: (id?: string) => chats.find((c) => c.id === id),
    // A chat, new or changed, goes to the top
    put(chat: Chat) {
      set([{ ...chat, updated: Date.now() }, ...chats.filter((c) => c.id !== chat.id)]);
    },
    // A change to a chat's last question, as its answer comes in, which keeps the chat where it is
    turn(id: string, change: Partial<Turn>) {
      set(
        chats.map((c) =>
          c.id === id ? { ...c, turns: [...c.turns.slice(0, -1), { ...c.turns.at(-1)!, ...change }] } : c,
        ),
      );
    },
    remove(id: string) {
      set(chats.filter((c) => c.id !== id));
    },
    clear() {
      set([]);
    },
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
  };
}

function fileStorage(): Storage {
  const file = () => new File(Paths.document, "chats.json");
  return {
    read: async () => (file().exists ? file().text() : null),
    write: async (text) => file().write(text),
  };
}

export const chats = createChats(fileStorage());

export function useChats(): Chat[] {
  useEffect(() => void chats.load(), []);
  return useSyncExternalStore(chats.subscribe, chats.all);
}

// The chat on screen: a new one each time the app opens, until a question starts it or another is picked
let open: string | undefined;
const opens = new Set<() => void>();

export function openChat(id?: string) {
  open = id;
  opens.forEach((l) => l());
}

export function useOpenChat(): string | undefined {
  return useSyncExternalStore(
    (l) => {
      opens.add(l);
      return () => void opens.delete(l);
    },
    () => open,
  );
}

// A new chat's name: its first question, as short as a list shows it
export function titleOf(question: string): string {
  const q = question.trim().replace(/\s+/g, " ");
  return q.length > 60 ? `${q.slice(0, 61).replace(/\s+\S*$/, "")}…` : q;
}

export const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
