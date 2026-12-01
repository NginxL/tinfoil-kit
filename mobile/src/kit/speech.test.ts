import { afterEach, expect, jest, test } from "@jest/globals";
import { act, renderHook } from "@testing-library/react-native";
import { Platform } from "react-native";

import { answer } from "@/kit/permissions";
import { fake } from "@/kit/qa";
import { getSpeechModel, SAID, speechSupport, useDictation } from "@/kit/speech";

type Words = (words: string) => void;
type End = (words: string, code: string) => void;
const mockPhone = {
  state: "ready",
  allowed: true,
  heard: undefined as Words | undefined,
  ended: undefined as End | undefined,
  last: "",
  cancelled: false,
  downloads: 0,
};
jest.mock("../../modules/kit-files", () => ({
  dictationState: async () => mockPhone.state,
  dictationDownload: async () => void mockPhone.downloads++,
  micAccess: async () => mockPhone.allowed,
  dictate: (heard: Words, ended: End) => {
    Object.assign(mockPhone, { heard, ended });
    return {
      started: Promise.resolve(),
      stop: async () => mockPhone.last,
      cancel: () => void (mockPhone.cancelled = true),
    };
  },
}));

afterEach(() => {
  fake({ dictation: undefined });
  Object.assign(mockPhone, { state: "ready", allowed: true, last: "", cancelled: false, downloads: 0 });
  jest.useRealTimers();
});

const settle = () => act(async () => {});

test("the phone's own: words as they come, then all of them once stopped, for the screen to keep", async () => {
  const done = jest.fn();
  const { result } = await renderHook(() => useDictation(done));
  await settle();
  expect(result.current.state).toBe("idle");

  await act(async () => result.current.start());
  expect(result.current.state).toBe("listening");
  await act(async () => mockPhone.heard?.("The map"));
  await act(async () => mockPhone.heard?.("The map is great"));
  expect(result.current.text).toBe("The map is great");

  mockPhone.last = "The map is great.";
  await act(async () => result.current.stop());
  expect(result.current.state).toBe("idle");
  expect(done).toHaveBeenCalledWith("The map is great.");

  // Stopping by itself keeps what it heard, and says so
  await act(async () => result.current.start());
  await act(async () => mockPhone.ended?.("Half of it", "ERR_DICTATION_FAILED"));
  expect(result.current.state).toBe("error");
  expect(done).toHaveBeenLastCalledWith("Half of it");

  // Leaving the screen lets go of the microphone
  const { result: again, unmount } = await renderHook(() => useDictation(() => {}));
  await act(async () => again.current.start());
  await unmount();
  expect(mockPhone.cancelled).toBe(true);
});

test("no microphone, no model and no talking to type each say so", async () => {
  mockPhone.allowed = false;
  const { result } = await renderHook(() => useDictation(() => {}));
  await act(async () => result.current.start());
  expect(result.current.state).toBe("denied");

  mockPhone.state = "download";
  expect(await speechSupport()).toBe("needs-model");
  mockPhone.state = "none";
  expect(await speechSupport()).toBe("unsupported");
});

test("an iPhone gets Apple's speech model as the guide's downloads start; Android asks at the microphone", async () => {
  mockPhone.state = "download";
  await getSpeechModel();
  expect(mockPhone.downloads).toBe(1);
  mockPhone.state = "ready";
  await getSpeechModel();
  expect(mockPhone.downloads).toBe(1); // there already

  mockPhone.state = "download";
  const os = jest.replaceProperty(Platform, "OS", "android");
  await getSpeechModel();
  expect(mockPhone.downloads).toBe(1);
  os.restore();
});

test("a minute without a word stops it", async () => {
  jest.useFakeTimers();
  const done = jest.fn();
  const { result } = await renderHook(() => useDictation(done));
  await act(async () => result.current.start());
  await act(async () => mockPhone.heard?.("Hello"));
  mockPhone.last = "Hello";
  await act(async () => jest.advanceTimersByTimeAsync(59_000));
  expect(result.current.state).toBe("listening");
  await act(async () => jest.advanceTimersByTimeAsync(2000));
  expect(result.current.state).toBe("idle");
  expect(done).toHaveBeenCalledWith("Hello");
});

test("the testing menu pretends each state, with pretend words", async () => {
  jest.useFakeTimers();
  fake({ dictation: "ready" });
  const done = jest.fn();
  const { result } = await renderHook(() => useDictation(done));
  await act(async () => result.current.start());
  await act(async () => jest.advanceTimersByTimeAsync(1000));
  expect(result.current.state).toBe("listening");
  expect(SAID.startsWith(result.current.text)).toBe(true);
  await act(async () => result.current.stop());
  expect(done).toHaveBeenCalledWith(SAID);

  await act(async () => fake({ dictation: "failing" }));
  await act(async () => result.current.start());
  await act(async () => jest.advanceTimersByTimeAsync(2000));
  expect(result.current.state).toBe("error");
  expect(done).toHaveBeenLastCalledWith(SAID.split(" ").slice(0, 5).join(" "));

  await act(async () => fake({ dictation: "download" }));
  expect(result.current.state).toBe("needs-model");
  await act(async () => result.current.start()); // which downloads it
  expect(result.current.state).toBe("downloading");
  await act(async () => jest.advanceTimersByTimeAsync(3000));
  expect(result.current.state).toBe("idle");

  // as after a no the phone won't ask again: the pop-up says where to turn it on, then Not now
  await act(async () => fake({ dictation: "denied" }));
  await act(async () => result.current.start());
  await act(async () => answer(false));
  expect(result.current.state).toBe("denied");

  await act(async () => fake({ dictation: "none" }));
  expect(result.current.state).toBe("unsupported");
});
