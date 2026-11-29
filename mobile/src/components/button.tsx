import { Platform, Pressable, StyleSheet, Text } from "react-native";

import { page, radius, space, useColors, usePaper } from "@/theme";

// The main choice is filled orange, in the platform's own shape; the quieter one is orange words alone. On the first
// slides it's the manual's: orange outlined in ink, with a hard shadow it presses into.
export function Button({
  title,
  onPress,
  plain,
  inked,
  testID,
}: {
  title: string;
  onPress: () => void;
  plain?: boolean; // a text button, for the quieter choice
  inked?: boolean; // the first slides' look
  testID?: string;
}) {
  const c = useColors();
  const p = usePaper();
  if (inked)
    return (
      <Pressable
        testID={testID}
        accessibilityRole="button"
        onPress={onPress}
        style={({ pressed }) => [
          styles.inked,
          page(p),
          { backgroundColor: p.accent },
          pressed && { transform: [{ translateX: 2 }, { translateY: 2 }], boxShadow: `1px 1px 0px ${p.shadow}` },
        ]}
      >
        <Text style={[styles.inkedText, { color: p.onAccent }]}>{title}</Text>
      </Pressable>
    );
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      android_ripple={{ color: plain ? c.pressed : "#FFFFFF33", foreground: true }}
      style={({ pressed }) => [
        styles.button,
        !plain && { backgroundColor: c.accent },
        pressed && Platform.OS !== "android" && { opacity: plain ? 0.5 : 0.8 },
      ]}
    >
      <Text style={[styles.text, { color: plain ? c.accent : c.onAccent }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 50,
    justifyContent: "center",
    alignItems: "center",
    paddingVertical: space.m,
    paddingHorizontal: space.l,
    borderRadius: radius.button,
    borderCurve: "continuous",
    overflow: "hidden", // Android's ripple, inside the corners
  },
  text: Platform.select({
    android: { fontSize: 16, fontWeight: "500", letterSpacing: 0.1 },
    default: { fontSize: 17, fontWeight: "600" },
  }),
  inked: { paddingVertical: 14, paddingHorizontal: space.l, alignItems: "center", marginRight: 3 },
  inkedText: { fontSize: 17, fontWeight: "700" },
});
