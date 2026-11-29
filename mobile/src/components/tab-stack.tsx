import { Stack } from "expo-router";
import { Platform, Pressable, View } from "react-native";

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

// Each part of the app is a stack with iOS's large title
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

// Buttons at one side of a screen's header. On iOS they're the bar's own, which iOS 26 sets in glass that's light or
// dark with the phone, as its own apps have them; on Android, icon buttons in the top app bar's gray.
export type Header = {
  icon: keyof typeof icons;
  label: string;
  onPress(): void;
  testID?: string; // Android's: iOS's bar buttons take only a label
};

export function HeaderButtons({ side = "right", buttons }: { side?: "left" | "right"; buttons: Header[] }) {
  const c = useColors();
  if (Platform.OS === "ios")
    return (
      <Stack.Toolbar placement={side}>
        {buttons.map((b) => (
          <Stack.Toolbar.Button
            key={b.label}
            icon={icons[b.icon].ios}
            accessibilityLabel={b.label}
            onPress={b.onPress}
          />
        ))}
      </Stack.Toolbar>
    );
  const shown = () => (
    <View style={{ flexDirection: "row", gap: space.s }}>
      {buttons.map((b) => (
        <Pressable
          key={b.label}
          testID={b.testID}
          accessibilityRole="button"
          accessibilityLabel={b.label}
          hitSlop={space.s}
          onPress={b.onPress}
          style={{ padding: space.xs }}
        >
          <Icon name={b.icon} color={c.mute} size={24} />
        </Pressable>
      ))}
    </View>
  );
  return <Stack.Screen options={side === "left" ? { headerLeft: shown } : { headerRight: shown }} />;
}

// One button at the right of a screen's header
export function HeaderButton(b: Header) {
  return <HeaderButtons buttons={[b]} />;
}
