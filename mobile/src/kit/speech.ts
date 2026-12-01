// Talk to type (dictate in modules/kit-files), for any screen with a microphone: Send feedback, and the question in
// Ask. The phone turns what's said into text itself, sending nothing anywhere, or the screen offers typing alone. The
// testing menu can pretend each state, with pretend words.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppState, Platform } from "react-native";

import * as phone from "../../modules/kit-files";
import { allow, turnOn } from "@/kit/permissions";
import { faked, fake, useFakes } from "@/kit/qa";

// checking: for a moment, until the phone says; unsupported: no talking to type on this phone, so typing alone;
// needs-model: the phone's speech model waits to be asked for, which start() does; downloading: it's coming; idle:
// ready to listen; asking: for the microphone (after the pop-up that says why, permissions.ts), or starting; listening;
// denied: the microphone isn't allowed, which the phone's Settings can change; error: listening stopped by itself,
// keeping the words so far.
export type Dictation =
  "checking" | "unsupported" | "needs-model" | "downloading" | "idle" | "asking" | "listening" | "denied" | "error";

export const SAID =
  "Pretend words from the testing menu, in place of what the phone hears, to show how talking to type looks.";

const FROM: Record<phone.DictationState, Dictation> = {
  ready: "idle",
  download: "needs-model",
  downloading: "downloading",
  none: "unsupported",
};

const later = (ms: number) => new Promise<void>((done) => setTimeout(done, ms));

// What's said, after what's in the box already
export const joined = (before: string, words: string) =>
  before.trim() && words ? `${before.trimEnd()} ${words}` : before + words;

let known: Dictation | undefined; // the last answer, so the next screen starts with it
let refused = false; // it said none once it tried, though it said ready before (Android 12 can't tell ahead)

// What the phone can do: unsupported, needs-model, downloading or idle
export async function speechSupport(): Promise<Dictation> {
  const f = faked().dictation;
  const said = FROM[f === "download" || f === "none" ? f : f ? "ready" : await phone.dictationState()];
  known = refused && said === "idle" ? "unsupported" : said;
  return known;
}

// Apple's speech model, asked for as the guide's downloads start, so talking to type works the first time it's tried.
// Android may ask the person to approve its download, so there the microphone button asks for it.
export async function getSpeechModel() {
  if (Platform.OS !== "ios" || faked().dictation) return;
  try {
    if ((await phone.dictationState()) === "download") await phone.dictationDownload();
  } catch {
    // the microphone button asks for it again
  }
}

type Session = { started: Promise<void>; stop(): Promise<string>; cancel(): void };

// The testing menu's stand-in: SAID a few words at a time, all of it once stopped, or failing part way
function pretend(onWords: (words: string) => void, onEnd: (words: string, code: string) => void): Session {
  const words = SAID.split(" ");
  let n = 0;
  const timer = setInterval(() => {
    n = Math.min(n + 1, words.length);
    if (faked().dictation === "failing" && n === 5) {
      clearInterval(timer);
      onEnd(words.slice(0, n).join(" "), "ERR_DICTATION_FAILED");
    } else onWords(words.slice(0, n).join(" "));
  }, 200);
  return {
    started: later(300),
    stop: async () => {
      clearInterval(timer);
      return SAID;
    },
    cancel: () => clearInterval(timer),
  };
}

// Talk to type for one screen. onDone gets all the words once listening ends, however it ends: stop(), on its own
// (state error), the app leaving the screen, or a minute without a word, as the phone's own dictation stops. text has
// the words while listening, those it's sure of and its guess at the rest.
export function useDictation(onDone: (words: string) => void): {
  state: Dictation;
  text: string;
  start(): void;
  stop(): void;
  cancel(): void;
} {
  const fakes = useFakes();
  const [state, setState] = useState<Dictation>(known ?? "checking");
  const [text, setText] = useState("");
  const session = useRef<Session | null>(null);
  const done = useRef(onDone);
  useLayoutEffect(() => {
    done.current = onDone; // the latest, without starting over
  });
  const quiet = useRef<ReturnType<typeof setTimeout>>(undefined);
  const alive = useRef(true);

  async function check() {
    const s = await speechSupport();
    if (!alive.current) return;
    // Not while it listens, nor while Android starts the download it asked for
    setState((now) =>
      now === "asking" || now === "listening" || (now === "downloading" && s === "needs-model") ? now : s,
    );
  }

  // Again whenever the app comes back: the person may have downloaded the model, or allowed the microphone
  useEffect(() => {
    alive.current = true;
    void check();
    const watching = AppState.addEventListener("change", (now) => {
      if (now === "active") void check();
      else if (now === "background") void stop(); // the phone stops the microphone there
    });
    return () => {
      alive.current = false;
      watching.remove();
      clearTimeout(quiet.current);
      session.current?.cancel();
      session.current = null;
    };
  }, [fakes.dictation]);

  function heard(words: string) {
    setText(words);
    clearTimeout(quiet.current);
    quiet.current = setTimeout(() => void stop(), 60_000);
  }

  function ended(words: string, code: string) {
    session.current = null;
    clearTimeout(quiet.current);
    if (!alive.current) return;
    setText(words);
    if (code === "ERR_DICTATION_NONE") refused = true;
    setState(code === "ERR_DICTATION_DENIED" ? "denied" : code === "ERR_DICTATION_NONE" ? "unsupported" : "error");
    if (words) done.current(words);
  }

  async function download() {
    setState("downloading");
    const asked = Date.now();
    const f = faked().dictation;
    try {
      if (f) {
        await later(3000);
        fake({ dictation: "ready" });
        return;
      }
      await phone.dictationDownload();
    } catch {
      if (alive.current) setState("needs-model");
      return;
    }
    // Android downloads it by itself, and takes a moment to say it's begun
    for (;;) {
      const s = await speechSupport();
      if (!alive.current) return;
      if (s !== "downloading" && (s !== "needs-model" || Date.now() - asked > 15_000)) return setState(s);
      await later(5000);
    }
  }

  async function start() {
    if (session.current) return;
    if (state === "needs-model") return void download();
    if (state !== "idle" && state !== "denied" && state !== "error") return;
    setState("asking");
    setText("");
    const f = faked().dictation;
    if (f === "denied") await turnOn("microphone"); // pretended: as the phone says after a no
    const allowed = f ? f !== "denied" : await allow("microphone", phone.micAccess);
    if (!alive.current) return;
    if (!allowed) return setState("denied");
    const s = f ? pretend(heard, ended) : phone.dictate(heard, ended);
    session.current = s;
    try {
      await s.started;
      if (session.current === s && alive.current) {
        setState("listening");
        heard("");
      }
    } catch (e) {
      if (session.current === s) ended("", (e as { code?: string }).code ?? "ERR_DICTATION_FAILED");
    }
  }

  async function stop() {
    const s = session.current;
    if (!s) return;
    session.current = null;
    clearTimeout(quiet.current);
    setState("idle");
    const words = await s.stop();
    if (!alive.current) return;
    if (!session.current) setText(words); // unless it's listening again
    if (words) done.current(words);
  }

  function cancel() {
    session.current?.cancel();
    session.current = null;
    clearTimeout(quiet.current);
    setText("");
    if (state === "asking" || state === "listening") setState("idle");
  }

  return { state, text, start: () => void start(), stop: () => void stop(), cancel };
}
