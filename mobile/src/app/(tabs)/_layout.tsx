import { router, Tabs } from "expo-router";
import { useEffect } from "react";
import { View } from "react-native";

import { MenuColumn, SideMenu, useWide } from "@/components/menu";
import { store } from "@/kit/store";

// The app's parts, each a stack that's back at its top when left: Ask first, as the app opens on it ("/"), then the
// map, the books on the phone and Settings. The menu goes between them, with no tab bar: over the screen on a phone,
// and a column at the left on a wide screen.
export default function TabsLayout() {
  const wide = useWide();
  // Past the first slides, the download guide opens over the chat, and again each time the app opens till it's done
  // or put off
  useEffect(() => {
    if (store.get().guide === "open") router.push("/guide");
  }, []);
  return (
    <View style={{ flex: 1 }}>
      <Tabs
        screenOptions={{ headerShown: false, popToTopOnBlur: true, tabBarPosition: wide ? "left" : "bottom" }}
        tabBar={() => (wide ? <MenuColumn /> : null)}
      >
        <Tabs.Screen name="(ask)" />
        <Tabs.Screen name="map" />
        <Tabs.Screen name="reading" />
        <Tabs.Screen name="settings" />
      </Tabs>
      <SideMenu />
    </View>
  );
}
