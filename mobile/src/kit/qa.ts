// The testing menu's switches. Every build has the menu, hidden (Travis's pick): App Review's notes say where it is,
// as Apple's rules bar hidden features it isn't told about. Each fake stands in for something a tester can't easily
// make happen on a real phone, and lasts until the app closes.
import { Paths } from "expo-file-system";
import { useSyncExternalStore } from "react";

import type { AIState } from "../../modules/kit-files";

export const COMMIT = process.env.EXPO_PUBLIC_COMMIT ?? "";

export type Fakes = {
  // the phone's AI, as it says it is: "failing" is ready, but every answer fails, and "getting" the AI the app
  // downloads, downloading
  ai?: Exclude<AIState, "old"> | "failing" | "getting";
  full?: boolean; // the phone has hardly any room left
  failing?: boolean; // every download fails as it starts
  offline?: boolean; // the app looks as it does with no internet, though downloads go on
  tips?: "work" | "fail"; // a pretend store, whose tips and backing go through, or fail
  tipCard?: boolean; // Reading's tip card, on or off, whatever the website says
  tipVersion?: "a" | "b"; // a test's version, whichever this phone is in
  supporters?: boolean; // the Supporters page partly full of made-up backers
  locked?: boolean; // a kit at home takes no access code, as after 100 wrong ones; phones it let in still copy
  differs?: boolean; // each copy of a book, checked against Kiwix's, isn't the same, as a changed one wouldn't be
  dictation?: "ready" | "download" | "none" | "denied" | "failing"; // talk to type, with pretend words (speech.ts)
};

export const FULL = 2e8; // the room a full phone has left, in bytes
export const FAILED = "Failed on purpose, from the testing menu";

let fakes: Fakes = {};
const listeners = new Set<() => void>();

// None unless the menu pretends
export function faked(): Fakes {
  return fakes;
}

export function fake(more: Fakes) {
  fakes = { ...fakes, ...more };
  listeners.forEach((l) => l());
}

// Every pretend setting off at once, as the app starts
export function unfake() {
  fakes = {};
  listeners.forEach((l) => l());
}

// How many pretend settings are on
export const faking = (f: Fakes) => Object.values(f).filter((v) => v !== undefined && v !== false).length;

// The room left on the phone, in bytes
export function spaceLeft(): number {
  return fakes.full ? FULL : Paths.availableDiskSpace;
}

export function useFakes(): Fakes {
  return useSyncExternalStore((l) => {
    listeners.add(l);
    return () => listeners.delete(l);
  }, faked);
}

// The testing menu's controls, shown on the screens they change too, in a color the app never uses
let panels = false;

export function showPanels(on: boolean) {
  panels = on;
  listeners.forEach((l) => l());
}

export function usePanels(): boolean {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => panels,
  );
}

// Seven taps in a row on the numbers on the card atop Settings open the menu. A slow simulator taps about once every
// second and a half (CI's iPad), so each tap may come up to three seconds after the last.
export function tapper(open: () => void, taps = 7, within = 3000) {
  let count = 0;
  let last = 0;
  return () => {
    const now = Date.now();
    count = now - last <= within ? count + 1 : 1;
    last = now;
    if (count >= taps) {
      count = 0;
      open();
    }
  };
}
