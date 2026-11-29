// What the app asks the phone for, each the first time a feature needs it, after a pop-up that says why (Travis's rule,
// for every permission): the location (where you are on the map, and directions from there), the microphone (talk to
// type), the camera (a kit's or a phone's QR code), on an iPhone the local network (kits and phones on the Wi-Fi),
// which iOS asks about the first time the app looks there, and on Android notifications (the next turn with the screen
// off). The pop-up has one button, Continue, which brings up the phone's own question, as Apple asks: no Not now that
// skips it. After a no the phone won't ask again, it says where to turn it on, with Open Settings.
// components/permission.tsx draws it.
import { useSyncExternalStore } from "react";
import { Linking, PermissionsAndroid, Platform, type Permission } from "react-native";

import * as phone from "../../modules/kit-files";
import { store } from "@/kit/store";

export type Need = "location" | "microphone" | "camera" | "network" | "notifications";

// The pop-up on screen: which, and whether it's the one for after a no
export type Asking = { need: Need; off: boolean };

let asking: (Asking & { answer(go: boolean): void }) | undefined;
const listeners = new Set<() => void>();

function show(next: typeof asking) {
  asking = next;
  listeners.forEach((l) => l());
}

export function useAsking(): Asking | undefined {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => void listeners.delete(l);
    },
    () => asking,
  );
}

// Shows the pop-up until the person answers: true for Continue, or Open Settings after a no
export function popUp(need: Need, off = false): Promise<boolean> {
  asking?.answer(false); // one already up gives way
  return new Promise((done) => show({ need, off, answer: done }));
}

// The pop-up's answer: its button, or Not now, or Android's back
export function answer(go: boolean) {
  const now = asking;
  show(undefined);
  now?.answer(go);
}

// After a no the phone won't ask again: where to turn it on, and the phone's Settings if they'd like
export async function turnOn(need: Need) {
  if (await popUp(need, true)) void Linking.openSettings();
}

// Android's names for each, which the app asks for itself. An approximate location is enough. Looked up only on
// Android, as the web preview has none.
function android(need: Exclude<Need, "network">): Permission[] {
  const P = PermissionsAndroid.PERMISSIONS;
  return {
    location: [P.ACCESS_FINE_LOCATION, P.ACCESS_COARSE_LOCATION],
    microphone: [P.RECORD_AUDIO],
    camera: [P.CAMERA],
    notifications: [P.POST_NOTIFICATIONS],
  }[need];
}

// Android said it won't ask again, which it doesn't tell until it's asked
function setOff(need: Need, off: boolean) {
  const kept = store.get().permissions?.off ?? {};
  if (!!kept[need] !== off) store.setPermission({ off: { ...kept, [need]: off } });
}

// Whether the phone lets the app use it, without asking: "ask" when it would ask, "off" when the person said no and it
// won't ask again. An iPhone asks once, and says which (KitFilesModule.swift); iOS says nothing of the local network,
// so the pop-up comes once, before it asks, and asks nothing for directions with the screen off.
async function now(need: Need): Promise<"granted" | "ask" | "off"> {
  const kept = store.get().permissions;
  if (need === "network") return Platform.OS === "ios" && !kept?.network ? "ask" : "granted";
  if (Platform.OS === "android") {
    for (const p of android(need)) if (await PermissionsAndroid.check(p)) return "granted";
    return kept?.off?.[need] ? "off" : "ask";
  }
  if (need === "notifications") return "granted";
  // missing from the tests' stand-ins
  return phone.permission ? phone.permission(need) : "granted";
}

// Whether the app may use it, asking the person first when the phone would: the pop-up, then on Continue the phone's
// own question. On an iPhone `ask` asks it (and answers at once when it's been answered before); Android's the app asks
// itself. For the local network, the phone asks when the app first looks there, after this.
export async function allow(need: Need, ask: () => Promise<boolean> = async () => true): Promise<boolean> {
  const state = await now(need);
  if (state === "granted") {
    if (Platform.OS !== "android") return ask();
    setOff(need, false); // turned on in Settings, so if it's turned off there again, Android asks again
    return true;
  }
  if (state === "off") {
    await turnOn(need);
    return false;
  }
  if (!(await popUp(need))) return false; // put away with Android's back
  if (need === "network") store.setPermission({ network: true });
  if (Platform.OS !== "android" || need === "network") return ask();
  const got = Object.values(await PermissionsAndroid.requestMultiple(android(need)));
  if (got.includes(PermissionsAndroid.RESULTS.GRANTED)) return true;
  if (got.every((r) => r === PermissionsAndroid.RESULTS.NEVER_ASK_AGAIN)) setOff(need, true);
  return false;
}
