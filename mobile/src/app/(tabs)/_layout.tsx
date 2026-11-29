import { NativeTabs } from "expo-router/native-tabs";
import { Platform } from "react-native";

import { useColors } from "@/theme";

// Ask first: the app opens on it ("/"), as answering a question is what it's for
export default function TabsLayout() {
  const c = useColors();
  return (
    // Android's bar is Material 3's: every tab named, the chosen one on a pale orange. iOS draws its own
    <NativeTabs
      labelVisibilityMode="labeled"
      tintColor={c.accent}
      backgroundColor={Platform.OS === "android" ? c.bar : undefined}
      indicatorColor={c.indicator}
      iconColor={Platform.OS === "android" ? { default: c.mute, selected: c.accent } : undefined}
      labelStyle={Platform.OS === "android" ? { default: { color: c.mute }, selected: { color: c.ink } } : undefined}
    >
      <NativeTabs.Trigger name="(ask)">
        <NativeTabs.Trigger.Icon
          sf={{ default: "bubble.left.and.text.bubble.right", selected: "bubble.left.and.text.bubble.right.fill" }}
          md="question_answer"
        />
        <NativeTabs.Trigger.Label>Ask</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="library">
        <NativeTabs.Trigger.Icon
          sf={{ default: "books.vertical", selected: "books.vertical.fill" }}
          md="library_books"
        />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="map">
        <NativeTabs.Trigger.Icon sf={{ default: "map", selected: "map.fill" }} md="map" />
        <NativeTabs.Trigger.Label>Map</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="settings">
        <NativeTabs.Trigger.Icon sf={{ default: "gearshape", selected: "gearshape.fill" }} md="settings" />
        <NativeTabs.Trigger.Label>Settings</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
