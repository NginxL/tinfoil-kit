import { afterEach, expect, jest, test } from "@jest/globals";

import { PRETEND, aiAnswer, aiDownload, aiState, aiStream } from "@/kit/ai";
import { FAILED, fake } from "@/kit/qa";

jest.mock("../../modules/kit-files", () => ({
  aiState: async () => "none",
  aiDownload: async () => {
    throw new Error("This phone can't get an AI");
  },
  aiAnswer: async () => "the phone's own answer",
  aiStream: (_i: string, _p: string, onText: (text: string) => void) => {
    onText("the phone's");
    onText("the phone's own answer");
    return { done: Promise.resolve("the phone's own answer"), stop() {} };
  },
}));

afterEach(() => {
  fake({ ai: undefined });
  jest.useRealTimers();
});

test("with nothing pretend, it's the phone's own AI", async () => {
  expect(await aiState()).toBe("none");
  expect(await aiAnswer("Answer from the passages.", "Question")).toBe("the phone's own answer");
  await expect(aiDownload(false)).rejects.toThrow("can't get an AI");
});

test("an answer as it's written: all of it so far, each time, from the phone's AI or the pretend one", async () => {
  const seen: string[] = [];
  expect(await aiStream("Answer from the passages.", "Question", (t) => seen.push(t)).done).toBe(
    "the phone's own answer",
  );
  expect(seen).toEqual(["the phone's", "the phone's own answer"]);

  jest.useFakeTimers();
  fake({ ai: "ready" });
  const parts: string[] = [];
  const writing = aiStream("Answer from the passages.", "Question", (t) => parts.push(t));
  await jest.advanceTimersByTimeAsync(10000);
  expect(await writing.done).toBe(PRETEND);
  expect(parts[0]).toBe(PRETEND.split(" ")[0]);
  expect(parts.at(-1)).toBe(PRETEND);
  expect(parts.every((p, i) => i === 0 || p.startsWith(parts[i - 1]))).toBe(true);

  const stopping = aiStream("Answer from the passages.", "Question", () => {});
  const stopped = expect(stopping.done).rejects.toMatchObject({ code: "ERR_AI_STOPPED" });
  await jest.advanceTimersByTimeAsync(1100);
  stopping.stop();
  await jest.advanceTimersByTimeAsync(100);
  await stopped;

  fake({ ai: "failing" });
  const failing = expect(aiStream("Answer from the passages.", "Question", () => {}).done).rejects.toThrow(FAILED);
  await jest.advanceTimersByTimeAsync(1000);
  await failing;
});

test("the testing menu's pretend AI answers, fails, or downloads, after a moment", async () => {
  jest.useFakeTimers();
  fake({ ai: "ready" });
  expect(await aiState()).toBe("ready");
  const answer = aiAnswer("Answer from the passages.", "Question");
  await jest.advanceTimersByTimeAsync(2000);
  expect(await answer).toBe(PRETEND);

  fake({ ai: "failing" });
  expect(await aiState()).toBe("ready");
  const failed = expect(aiAnswer("Answer from the passages.", "Question")).rejects.toThrow(FAILED);
  await jest.advanceTimersByTimeAsync(2000);
  await failed;

  fake({ ai: "downloadable" });
  expect(await aiState()).toBe("downloadable");
  const got = aiDownload(false);
  await jest.advanceTimersByTimeAsync(3000);
  await got;
  expect(await aiState()).toBe("ready");
});
