// The AI built into the phone (modules/kit-files), or the testing menu's stand-in for it
import * as phone from "../../modules/kit-files";
import type { AIState } from "../../modules/kit-files";
import { FAILED, fake, faked } from "@/kit/qa";

export type { AIState };

// Steps citing a passage, as the phone's AI answers
export const PRETEND =
  "A pretend answer from the testing menu, in place of the phone's AI.\n" +
  "1. The phone's own AI writes its steps from your books, citing each like this [1].\n" +
  "2. Tap a source below to open its page.";

const later = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

export async function aiState(): Promise<AIState> {
  const f = faked().ai;
  if (!f) return phone.aiState();
  return f === "failing" ? "ready" : f;
}

export async function aiDownload(cellular: boolean): Promise<void> {
  if (!faked().ai) return phone.aiDownload(cellular);
  await later(3000);
  fake({ ai: "ready" });
}

// Its answer as it's written (aiStream in modules/kit-files). The testing menu's pretend AI writes PRETEND a few words at
// a time.
export function aiStream(
  instructions: string,
  prompt: string,
  onText: (text: string) => void,
): { done: Promise<string>; stop(): void } {
  const f = faked().ai;
  if (!f) return phone.aiStream(instructions, prompt, onText);
  let stopped = false;
  const done = (async () => {
    await later(1000);
    if (f === "failing") throw new Error(FAILED);
    const words = PRETEND.split(" ");
    for (let i = 1; i <= words.length; i++) {
      if (stopped) throw Object.assign(new Error("Stopped"), { code: "ERR_AI_STOPPED" });
      onText(words.slice(0, i).join(" "));
      await later(40);
    }
    return PRETEND;
  })();
  return {
    done,
    stop() {
      stopped = true;
    },
  };
}
