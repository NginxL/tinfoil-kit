import { afterEach, expect, jest, test } from "@jest/globals";

import { PRETEND, aiDownload, aiFor, aiStream } from "@/kit/ai";
import { MODEL } from "@/kit/catalog";
import { FAILED, fake, faked } from "@/kit/qa";
import { store, type Item } from "@/kit/store";

const mockStream = jest.fn((_i: string, _p: string, onText: (text: string) => void, _model?: string) => {
  onText("the phone's");
  onText("the phone's own answer");
  return { done: Promise.resolve("the phone's own answer"), stop() {} };
});
jest.mock("../../modules/kit-files", () => ({
  aiState: async () => "none",
  aiFits: () => true,
  aiStream: (i: string, p: string, onText: (text: string) => void, model?: string) => mockStream(i, p, onText, model),
}));
jest.mock("@/kit/downloads", () => ({ libraryPath: () => "/library" }));

afterEach(() => {
  fake({ ai: undefined });
  store.startOver(false);
  jest.useRealTimers();
});

const item = (status: Item["status"]): Item => ({ status, received: 0, total: MODEL.bytes });

test("a phone with an AI built in uses it; one without that can run Gemma gets it, and answers once it's in", () => {
  expect(aiFor("ready", true)).toEqual({ state: "ready", downloads: false });
  expect(aiFor("off", true)).toEqual({ state: "off", downloads: false });
  expect(aiFor("none", false)).toEqual({ state: "none", downloads: false }); // not enough memory for it
  expect(aiFor("none", true)).toEqual({ state: "downloadable", downloads: true });
  expect(aiFor("old", true).state).toBe("downloadable");
  expect(aiFor("old", false)).toEqual({ state: "none", downloads: false }); // too little memory for either
  expect(aiFor("none", true, item("queued")).state).toBe("downloading");
  expect(aiFor("none", true, item("checking")).state).toBe("downloading");
  expect(aiFor("none", true, item("failed")).state).toBe("downloadable"); // to try again
  expect(aiFor("none", true, item("ready"))).toEqual({ state: "ready", downloads: true, model: item("ready") });
});

test("Get it downloads Gemma as a book is downloaded, and tries again after it failed", () => {
  aiDownload();
  expect(store.get().items[MODEL.id]).toEqual({ status: "queued", received: 0, total: 0 });
  store.update(MODEL.id, { status: "failed", error: "The download stopped" });
  aiDownload();
  expect(store.get().items[MODEL.id]?.status).toBe("queued");
});

test("an answer as it's written: all of it so far, each time, from the phone's AI, Gemma or the pretend one", async () => {
  const seen: string[] = [];
  expect(await aiStream("Answer from the passages.", "Question", (t) => seen.push(t)).done).toBe(
    "the phone's own answer",
  );
  expect(seen).toEqual(["the phone's", "the phone's own answer"]);
  expect(mockStream.mock.calls.at(-1)![3]).toBeUndefined(); // the AI built in
  await aiStream("Answer from the passages.", "Question", () => {}, true).done;
  expect(mockStream.mock.calls.at(-1)![3]).toBe(`/library/${MODEL.file}`);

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

test("the testing menu's pretend AI downloads in a few seconds, with nothing downloaded", async () => {
  jest.useFakeTimers();
  fake({ ai: "downloadable" });
  aiDownload();
  expect(faked().ai).toBe("getting");
  await jest.advanceTimersByTimeAsync(3000);
  expect(faked().ai).toBe("ready");
  expect(store.get().items).toEqual({});
});
