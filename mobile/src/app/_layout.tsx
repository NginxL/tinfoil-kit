import { Stack } from "expo-router";
import * as SplashScreen from "expo-splash-screen";
import { StatusBar } from "expo-status-bar";
import { useState } from "react";

import { Splash } from "@/components/splash";
import { startAdding } from "@/kit/add";
import { startDownloads } from "@/kit/downloads";
import { startMaps } from "@/kit/maps";
import { keepPace } from "@/kit/status";
import { store, useKit, useLoaded } from "@/kit/store";
import { startTips } from "@/kit/tips";
import { useColors } from "@/theme";

SplashScreen.preventAutoHideAsync();
store.subscribe(() => keepPace(store.get())); // before the screens' own, so they show the time left it works out
store.load().then(() => {
  for (const start of [startDownloads, startMaps, startAdding, startTips])
    try {
      start();
    } catch (e) {
      console.error(e); // in the phone's log, and the others still start
    }
});

export default function RootLayout() {
  const loaded = useLoaded();
  const { welcomed } = useKit();
  const c = useColors();
  const [opening, setOpening] = useState(true);
  const header = {
    headerShown: true,
    headerShadowVisible: false,
    headerStyle: { backgroundColor: c.background },
    headerTitleStyle: { color: c.ink },
    headerTintColor: c.accent,
  };

  return (
    <>
      <StatusBar style="auto" />
      {loaded ? (
        <Stack screenOptions={{ headerShown: false, contentStyle: { backgroundColor: c.background } }}>
          <Stack.Protected guard={welcomed}>
            <Stack.Screen name="(tabs)" />
            <Stack.Screen name="book/[id]" options={header} />
            <Stack.Screen name="support" options={{ ...header, title: "Support Tinfoil Kit" }} />
          </Stack.Protected>
          <Stack.Protected guard={!welcomed}>
            <Stack.Screen name="welcome" />
          </Stack.Protected>
        </Stack>
      ) : null}
      {opening ? <Splash ready={loaded} onDone={() => setOpening(false)} /> : null}
    </>
  );
}
