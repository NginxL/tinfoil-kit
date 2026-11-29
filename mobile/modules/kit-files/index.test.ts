import { afterEach, expect, jest, test } from "@jest/globals";

import { aiStream } from "./index";

type Listener = (e: { id: string; text: string }) => void;
const mockListeners = new Set<Listener>();
const mockNative: Record<string, unknown> = {};
// The native module as each test sets it up: read when called, since it's made before this file's lines run
jest.mock("expo", () => ({
  requireOptionalNativeModule: () => new Proxy({}, { get: (_, key: string) => mockNative?.[key] }),
  requireNativeView: () => () => null,
}));

afterEach(() => {
  for (const key of Object.keys(mockNative)) delete mockNative[key];
  mockListeners.clear();
});

test("an answer as it's written: only its own parts, then the whole, and stop() names it", async () => {
  const aiStop = jest.fn();
  Object.assign(mockNative, {
    aiStop,
    addListener: (_event: string, listener: Listener) => {
      mockListeners.add(listener);
      return { remove: () => mockListeners.delete(listener) };
    },
    aiStream: async (id: string) => {
      mockListeners.forEach((l) => l({ id: "another answer", text: "Not this one" }));
      mockListeners.forEach((l) => l({ id, text: "Boil" }));
      mockListeners.forEach((l) => l({ id, text: "Boil it" }));
      return "Boil it for a minute.";
    },
  });
  const seen: string[] = [];
  const writing = aiStream("Answer from the passages.", "Question", (t) => seen.push(t));
  expect(await writing.done).toBe("Boil it for a minute.");
  expect(seen).toEqual(["Boil", "Boil it", "Boil it for a minute."]);
  expect(mockListeners.size).toBe(0);

  writing.stop();
  const id = aiStop.mock.calls[0][0] as string;
  expect(id).toMatch(/^\d+-\w+$/);
});

test("a build from before streaming answers all at once", async () => {
  mockNative.aiAnswer = async () => "Boil it for a minute.";
  const seen: string[] = [];
  expect(await aiStream("Answer from the passages.", "Question", (t) => seen.push(t)).done).toBe(
    "Boil it for a minute.",
  );
  expect(seen).toEqual(["Boil it for a minute."]);
});
