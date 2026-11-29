import { Stack } from "expo-router";
import { Platform, Pressable } from "react-native";

import { Icon, icons } from "@/components/icon";
import { space, useColors } from "@/theme";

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

// A button at the right of a screen's header. On iOS it's the bar's own, which iOS 26 sets in glass that's light or
// dark with the phone, as its own apps have it; on Android, an icon button in the top app bar's gray.
export function HeaderButton({
  icon,
  label,
  onPress,
  testID,
}: {
  icon: keyof typeof icons;
  label: string;
  onPress(): void;
  testID?: string; // Android's: iOS's bar buttons take only a label
}) {
  const c = useColors();
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement="right">
        <Stack.Toolbar.Button icon={icons[icon].ios} accessibilityLabel={label} onPress={onPress} />
      </Stack.Toolbar>
    );
  return (
    <Stack.Screen
      options={{
        headerRight: () => (
          <Pressable
            testID={testID}
            accessibilityRole="button"
            accessibilityLabel={label}
            hitSlop={space.s}
            onPress={onPress}
            style={{ padding: space.xs }}
          >
            <Icon name={icon} color={c.mute} size={24} />
          </Pressable>
        ),
      }}
    />
  );
}
