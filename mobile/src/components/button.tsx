import { Pressable, StyleSheet, Text } from "react-native";

import { page, space, useColors } from "@/theme";

// The main choice is orange, outlined in ink with a hard shadow that it presses into; the quieter one is words alone.
export function Button({
  title,
  onPress,
  plain,
  testID,
}: {
  title: string;
  onPress: () => void;
  plain?: boolean; // a text button, for the quieter choice
  testID?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        styles.button,
        !plain && [page(c), { backgroundColor: c.accent }],
        !plain &&
          pressed && { transform: [{ translateX: 2 }, { translateY: 2 }], boxShadow: `1px 1px 0px ${c.shadow}` },
        plain && pressed && { opacity: 0.6 },
      ]}
    >
      <Text style={[styles.text, { color: plain ? c.accentText : c.onAccent }]}>{title}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { paddingVertical: 14, paddingHorizontal: space.l, alignItems: "center", marginRight: 3 },
  text: { fontSize: 17, fontWeight: "700" },
});
