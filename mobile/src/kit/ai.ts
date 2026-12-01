// The phone's AI: the one built into it (Apple Intelligence), or on a phone without one that can run it, Google's open
// Gemma, which the app downloads once, as it does a book (MODEL in catalog.ts), and runs on the phone
// (modules/kit-files). Or the testing menu's stand-in for either.
import { useEffect, useState } from "react";
import { AppState, Platform } from "react-native";

import * as phone from "../../modules/kit-files";
import type { AIState } from "../../modules/kit-files";
import { MODEL } from "@/kit/catalog";
import { libraryPath } from "@/kit/downloads";
import { FAILED, fake, faked, useFakes } from "@/kit/qa";
import { store, useKit, type Item } from "@/kit/store";

export type { AIState };

// What it can do. `downloads`: the phone takes the AI the app downloads, having none of its own, and answers come from
// it once it's in; `model` is its download, once asked for. Never "old": a phone too old for its own AI takes the
// downloaded one, or has none it can run.
export type AI = { state: Exclude<AIState, "old">; downloads: boolean; model?: Item };

// Steps citing a passage, as the phone's AI answers
export const PRETEND =
  "A pretend answer from the testing menu, in place of the phone's AI.\n" +
  "1. The phone's own AI writes its steps from your books, citing each like this [1].\n" +
  "2. Tap a source below to open its page.";

const later = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// The built-in AI's state, and the downloaded one's in its place on a phone with none (or too old a one) that can run
// it: to get until it's asked for, or after its download failed. A phone without the memory for it has none it can run:
// every phone with Apple Intelligence has more.
export function aiFor(builtIn: AIState, fits: boolean, model?: Item): AI {
  if (builtIn !== "none" && builtIn !== "old") return { state: builtIn, downloads: false };
  if (!fits) return { state: "none", downloads: false };
  const state =
    !model || model.status === "failed" ? "downloadable" : model.status === "ready" ? "ready" : "downloading";
  return { state, downloads: true, ...(model && { model }) };
}

// What the phone's AI can do, as it changes: the built-in one asked again when the app comes back (from the phone's
// Settings, say) and every few seconds while it downloads. Undefined till it's known.
export function useAI(): AI | undefined {
  const fakes = useFakes();
  const model = useKit((s) => s.items[MODEL.id]);
  const [builtIn, setBuiltIn] = useState<AIState>();
  const [fits] = useState(phone.aiFits);
  useEffect(() => {
    let on = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      clearTimeout(timer);
      void phone.aiState().then((s) => {
        if (!on) return;
        setBuiltIn(s);
        if (s === "downloading") timer = setTimeout(check, 5000);
      });
    };
    check();
    const back = AppState.addEventListener("change", (s) => s === "active" && check());
    return () => {
      on = false;
      clearTimeout(timer);
      back.remove();
    };
  }, []);
  const f = fakes.ai;
  if (f) {
    const state = f === "failing" ? "ready" : f === "getting" ? "downloading" : f;
    return { state, downloads: Platform.OS === "android" || f === "getting" || f === "downloadable", model };
  }
  return builtIn && aiFor(builtIn, fits, model);
}

// Gets the AI the app downloads, as a book is got (downloads.ts): it waits for Wi-Fi unless mobile data is allowed. The
// testing menu's pretend one takes a few seconds.
export function aiDownload() {
  if (faked().ai) {
    fake({ ai: "getting" });
    setTimeout(() => faked().ai === "getting" && fake({ ai: "ready" }), 3000);
  } else if (store.get().items[MODEL.id]?.status === "failed") store.retry(MODEL.id);
  else store.queue(MODEL.id);
}

// Its answer as it's written (aiStream in modules/kit-files), from the AI built in, or the downloaded one's file. The
// testing menu's pretend AI writes PRETEND a few words at a time.
export function aiStream(
  instructions: string,
  prompt: string,
  onText: (text: string) => void,
  downloaded = false,
): { done: Promise<string>; stop(): void } {
  const f = faked().ai;
  if (!f)
    return phone.aiStream(instructions, prompt, onText, downloaded ? `${libraryPath()}/${MODEL.file}` : undefined);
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
