import { Stack, useSegments } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useEffect, useState } from "react";
import { AppState } from "react-native";

import { Frame } from "@/components/menu";
import { Splash } from "@/components/splash";
import { PermissionPopUp } from "@/components/permission";
import { FADED, faded, useHeader } from "@/components/tab-stack";
import { startAdding } from "@/kit/add";
import { startDownloads } from "@/kit/downloads";
import { startMaps } from "@/kit/maps";
import { startRoads } from "@/kit/roads";
import { onScreen, report, startSentry, watchStalls } from "@/kit/sentry";
import { keepBatch, keepPace, restartPaces } from "@/kit/status";
import { store, useKit, useLoaded } from "@/kit/store";
import { startTips } from "@/kit/tips";
import { useColors } from "@/theme";

SplashScreen.preventAutoHideAsync();
// Before the screens' own, so they show the time left and how far along all the downloads are, as worked out here
store.subscribe(() => {
  keepPace(store.get());
  keepBatch(store.get());
});
AppState.addEventListener("change", (now) => now === "active" && restartPaces());
store.load().then(() => {
  startSentry(); // first, to hear of anything that goes wrong in the others, which still start
  watchStalls(); // and of anything that holds the app up as they start
  for (const start of [startDownloads, startMaps, startRoads, startAdding, startTips])
    try {
      start();
    } catch (e) {
      report(e);
    }
});

export default function RootLayout() {
  const loaded = useLoaded();
  const welcomed = useKit((s) => s.welcomed);
  const c = useColors();
  const [opening, setOpening] = useState(true);
  const where = useSegments().join("/");
  useEffect(() => onScreen(where), [where]); // for a report of the app held up
  const header = { ...useHeader(), ...FADED, headerShown: true };

  return (
    <>
      <StatusBar style="auto" />
      {loaded ? (
        // The menu at the left, once the app's set up. Downloads and Settings are pages over the tabs, with Back
        <Frame on={welcomed}>
          <Stack
            screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background } }}
            screenLayout={faded}
          >
            <Stack.Protected guard={welcomed}>
              <Stack.Screen name="(tabs)" />
              <Stack.Screen name="downloads/index" options={{ ...header, title: "Downloads" }} />
              <Stack.Screen name="settings/index" options={{ ...header, title: "Settings" }} />
              {["feedback", "home", "share", "terms", "testing"].map((name) => (
                <Stack.Screen key={name} name={`settings/${name}`} options={header} />
              ))}
              <Stack.Screen name="book/[id]" options={header} />
              <Stack.Screen name="support" options={{ ...header, title: "Support Tinfoil Kit" }} />
              <Stack.Screen name="supporters" options={{ ...header, title: "Supporters" }} />
              <Stack.Screen name="backer" options={{ ...header, title: "Your spot" }} />
              <Stack.Screen name="intro" options={{ presentation: "fullScreenModal" }} />
              <Stack.Screen name="guide" options={{ presentation: "modal" }} />
              <Stack.Screen name="download/[id]" options={header} />
            </Stack.Protected>
            <Stack.Protected guard={!welcomed}>
              <Stack.Screen name="welcome" />
            </Stack.Protected>
          </Stack>
        </Frame>
      ) : null}
      {/* Before the phone asks for a permission: why. Here, as no screen that asks is a modal, so it shows over any */}
      <PermissionPopUp />
      {opening ? <Splash ready={loaded} onDone={() => setOpening(false)} /> : null}
    </>
  );
}
