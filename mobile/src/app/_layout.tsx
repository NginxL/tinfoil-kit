import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";

import { Splash } from "@/components/splash";
import { PermissionPopUp } from "@/components/permission";
import { useHeader } from "@/components/tab-stack";
import { startAdding } from "@/kit/add";
import { startDownloads } from "@/kit/downloads";
import { startMaps } from "@/kit/maps";
import { startRoads } from "@/kit/roads";
import { report, startSentry } from "@/kit/sentry";
import { keepPace } from "@/kit/status";
import { store, useKit, useLoaded } from "@/kit/store";
import { startTips } from "@/kit/tips";
import { useColors } from "@/theme";

SplashScreen.preventAutoHideAsync();
store.subscribe(() => keepPace(store.get())); // before the screens' own, so they show the time left it works out
store.load().then(() => {
  startSentry(); // first, to hear of anything that goes wrong in the others, which still start
  for (const start of [startDownloads, startMaps, startRoads, startAdding, startTips])
    try {
      start();
    } catch (e) {
      report(e);
    }
});

export default function RootLayout() {
  const loaded = useLoaded();
  const { welcomed } = useKit();
  const c = useColors();
  const [opening, setOpening] = useState(true);
  const header = { ...useHeader(), headerShown: true };

  return (
    <>
      <StatusBar style="auto" />
      {loaded ? (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background } }}>
          <Stack.Protected guard={welcomed}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="book/[id]" options={header} />
            <Stack.Screen name="support" options={{ ...header, title: "Support Tinfoil Kit" }} />
            <Stack.Screen name="supporters" options={{ ...header, title: "Supporters" }} />
            <Stack.Screen name="backer" options={{ ...header, title: "Your spot" }} />
            <Stack.Screen name="intro" options={{ presentation: "fullScreenModal" }} />
            <Stack.Screen name="guide" options={{ presentation: "modal" }} />
            <Stack.Screen
              name="downloads"
              options={{ ...header, title: "Downloads", headerBackButtonDisplayMode: "minimal" }}
            />
            <Stack.Screen name="download/[id]" options={header} />
          </Stack.Protected>
          <Stack.Protected guard={!welcomed}>
            <Stack.Screen name="welcome" />
          </Stack.Protected>
        </Stack>
      ) : null}
      {/* Before the phone asks for a permission: why. Here, as no screen that asks is a modal, so it shows over any */}
      <PermissionPopUp />
      {opening ? <Splash ready={loaded} onDone={() => setOpening(false)} /> : null}
    </>
  );
}
