import { Stack } from "expo-router";
import { Platform } from "react-native";

import { useColors } from "@/theme";

// iOS 26 doesn't draw a large title on a bar with a color of its own, so there the bar stays clear over the page, and
// the phone frosts it once the page scrolls under it
const clear = Platform.OS === "ios" && parseInt(String(Platform.Version), 10) >= 26;

// The headers every stack shares: the phone's own, over the page's color, with the accent on iOS's buttons. Android
// keeps its own top app bar, its title and back arrow in the ink.
export function useHeader() {
  const c = useColors();
  const bar = clear ? undefined : { backgroundColor: c.background };
  return {
    headerShadowVisible: false,
    headerStyle: bar,
    headerTitleStyle: { color: c.ink },
    headerTintColor: Platform.OS === "android" ? c.ink : c.accent,
    contentStyle: { backgroundColor: c.background },
  };
}

// Each tab is a stack with iOS's large title
export function TabStack({ title }: { title: string }) {
  const c = useColors();
  const header = useHeader();
  return (
    <Stack
      screenOptions={{
        ...header,
        headerLargeTitle: true, // the old name, which the screens that turn it off use too
        headerLargeTitleShadowVisible: false,
        headerLargeStyle: header.headerStyle,
        headerLargeTitleStyle: { color: c.ink },
      }}
    >
      <Stack.Screen name="index" options={{ title }} />
    </Stack>
  );
}
