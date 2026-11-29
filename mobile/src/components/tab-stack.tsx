import { Stack } from "expo-router";
import { Platform } from "react-native";

import { useColors } from "@/theme";

// iOS 26 doesn't draw a large title on a bar with a color of its own, so there the bar stays clear over the page's
// paper, and the phone frosts it once the page scrolls under it
const clear = Platform.OS === "ios" && parseInt(String(Platform.Version), 10) >= 26;

// Each tab is a stack with iOS's large title on paper; Android keeps its own top app bar.
export function TabStack({ title }: { title: string }) {
  const c = useColors();
  const paper = clear ? undefined : { backgroundColor: c.background };
  return (
    <Stack
      screenOptions={{
        headerLargeTitle: true, // the old name, which the screens that turn it off use too
        headerLargeTitleShadowVisible: false,
        headerShadowVisible: false,
        headerStyle: paper,
        headerLargeStyle: paper,
        headerTitleStyle: { color: c.ink },
        headerLargeTitleStyle: { color: c.ink, fontWeight: "800" },
        headerTintColor: c.accent,
        contentStyle: { backgroundColor: c.background },
      }}
    >
      <Stack.Screen name="index" options={{ title }} />
    </Stack>
  );
}
