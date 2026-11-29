import { afterEach, expect, jest, test } from "@jest/globals";

import { aiStream, dictate, followGPS, type PhoneFix } from "./index";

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

test("talk to type: words only while it listens, then all of them, or why it stopped by itself", async () => {
  type Heard = (e: { words: string; error?: string | null }) => void;
  const heard = new Set<Heard>();
  const say = (words: string, error: string | null = null) => heard.forEach((l) => l({ words, error }));
  Object.assign(mockNative, {
    addListener: (_event: string, listener: Heard) => {
      heard.add(listener);
      return { remove: () => heard.delete(listener) };
    },
    dictationStart: async () => {},
    dictationStop: async () => "The map is great.",
    dictationCancel: jest.fn(),
  });
  const words: string[] = [];
  const ends: string[][] = [];
  const talk = dictate(
    (w) => words.push(w),
    (w, code) => ends.push([w, code]),
  );
  await talk.started;
  say("The map");
  expect(await talk.stop()).toBe("The map is great.");
  say("Not heard"); // it's stopped
  expect(words).toEqual(["The map"]);
  expect(heard.size).toBe(0);

  const again = dictate(
    (w) => words.push(w),
    (w, code) => ends.push([w, code]),
  );
  await again.started;
  say("Half of it", "ERR_DICTATION_FAILED");
  expect(ends).toEqual([["Half of it", "ERR_DICTATION_FAILED"]]);
  expect(await again.stop()).toBe("");

  delete mockNative.dictationStart; // a build from before it
  await expect(dictate(jest.fn(), jest.fn()).started).rejects.toMatchObject({ code: "ERR_DICTATION_NONE" });
});

test("following along: the phone's fixes and End until stop, which stops its GPS once; none in builds before it", () => {
  expect(
    followGPS(
      "foot",
      "350 ft",
      "Turn left onto 2nd Avenue",
      () => {},
      () => {},
    ),
  ).toBeUndefined();
  const listening = new Map<string, Set<(e?: PhoneFix) => void>>();
  const send = (event: string, e?: PhoneFix) => listening.get(event)?.forEach((l) => l(e));
  const calls: unknown[][] = [];
  Object.assign(mockNative, {
    addListener: (event: string, listener: (e?: PhoneFix) => void) => {
      const these = listening.get(event) ?? new Set();
      listening.set(event, these.add(listener));
      return { remove: () => these.delete(listener) };
    },
    follow: async (...a: unknown[]) => (calls.push(["follow", ...a]), true),
    followNote: (...a: unknown[]) => calls.push(["note", ...a]),
    stopFollowing: async () => void calls.push(["stop"]),
  });
  const fixes: PhoneFix[] = [];
  const ended = jest.fn();
  const following = followGPS("foot", "350 ft", "Turn left onto 2nd Avenue", (f) => fixes.push(f), ended);
  const fix: PhoneFix = { lon: -86.6, lat: 34.7, accuracy: 5, heading: -1, speed: 1.2 };
  send("onFix", fix);
  send("onFollowEnd");
  following?.note("200 ft", "Turn right onto Oak Street");
  following?.stop();
  following?.stop();
  following?.note("Too late", "");
  send("onFix", fix);
  expect(fixes).toEqual([fix]);
  expect(ended).toHaveBeenCalledTimes(1);
  expect(calls).toEqual([
    ["follow", "foot", "350 ft", "Turn left onto 2nd Avenue"],
    ["note", "200 ft", "Turn right onto Oak Street"],
    ["stop"],
  ]);
});
