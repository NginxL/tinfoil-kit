import { useNavigation, usePathname } from "expo-router";
import { NativeTabs } from "expo-router/native-tabs";
import { useEffect } from "react";
import { Platform } from "react-native";

import { useColors } from "@/theme";

const NAMES: Record<string, string> = { "": "Ask", map: "Map", reading: "Reading" };

// Ask, the map and Reading, as tabs at the bottom in each phone's own style: Ask first, as the app opens on it ("/").
// The menu (Frame, in the layout around them) has the rest. Android's bar is Material 3's, every tab named and the
// chosen one on a pale orange; iOS draws its own.
export default function TabsLayout() {
  const c = useColors();
  const android = Platform.OS === "android";
  // The tab's name on the back button of a page over the tabs, such as Settings, where iOS would otherwise name the
  // route group, "(tabs)". A page's own path leaves it as it was.
  const navigation = useNavigation();
  const path = usePathname();
  useEffect(() => {
    const name = NAMES[path.split("/")[1]];
    if (name) navigation.setOptions({ title: name });
  }, [navigation, path]);
  return (
    <NativeTabs
      labelVisibilityMode="labeled"
      tintColor={c.accent}
      backgroundColor={android ? c.background : undefined}
      indicatorColor={c.indicator}
      iconColor={android ? { default: c.mute, selected: c.accent } : undefined}
      labelStyle={android ? { default: { color: c.mute }, selected: { color: c.ink } } : undefined}
    >
      <NativeTabs.Trigger name="(ask)" testID="tab-ask">
        <NativeTabs.Trigger.Icon
          sf={{ default: "bubble.left.and.text.bubble.right", selected: "bubble.left.and.text.bubble.right.fill" }}
          md="question_answer"
        />
        <NativeTabs.Trigger.Label>Ask</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="map" testID="tab-map">
        <NativeTabs.Trigger.Icon sf={{ default: "map", selected: "map.fill" }} md="map" />
        <NativeTabs.Trigger.Label>Map</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="reading" testID="tab-reading">
        <NativeTabs.Trigger.Icon
          sf={{ default: "books.vertical", selected: "books.vertical.fill" }}
          md="library_books"
        />
        <NativeTabs.Trigger.Label>Reading</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
