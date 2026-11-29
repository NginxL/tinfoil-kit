import {
  ActivityIndicator,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { Icon, type icons } from "@/components/icon";
import { page, radius, space, useColors, usePaper } from "@/theme";

// The main choice is filled orange, in the platform's own shape; a second choice beside it is tinted (orange on a faint
// orange), and the quieter one is orange words alone. One that can't be used yet is gray, and a tap on it can still
// say why. On the first slides it's the manual's: orange outlined in ink, with a hard shadow it presses into.
export function Button({
  title,
  subtitle,
  icon,
  onPress,
  plain,
  tinted,
  dim,
  busy,
  inked,
  testID,
  style,
}: {
  title: string;
  subtitle?: string; // a second line, smaller
  icon?: keyof typeof icons;
  onPress?: () => void;
  plain?: boolean; // a text button, for the quieter choice
  tinted?: boolean; // the choice beside the main one
  dim?: boolean; // not ready yet: gray
  busy?: boolean; // working on it: a spinner in place of the icon
  inked?: boolean; // the first slides' look
  testID?: string;
  style?: StyleProp<ViewStyle>;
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
  const color = dim ? c.mute : plain ? c.accent : tinted ? c.onTint : c.onAccent;
  const fill = plain ? undefined : dim ? c.fill : tinted ? c.tint : c.accent;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={subtitle ? `${title}, ${subtitle}` : title} // its words, not its icon's name too
      accessibilityState={{ disabled: !onPress, busy: !!busy }}
      disabled={!onPress}
      onPress={onPress}
      android_ripple={{ color: plain || tinted || dim ? c.pressed : "#FFFFFF33", foreground: true }}
      style={({ pressed }) => [
        styles.button,
        fill && { backgroundColor: fill },
        style,
        pressed && Platform.OS !== "android" && { opacity: fill === c.accent ? 0.8 : 0.5 },
      ]}
    >
      <View style={styles.inside}>
        {busy ? (
          <ActivityIndicator size="small" color={color} />
        ) : icon ? (
          <Icon name={icon} color={color} size={subtitle ? 20 : 18} />
        ) : null}
        <View style={icon || busy ? styles.words : styles.centered}>
          <Text style={[styles.text, { color }]}>{title}</Text>
          {subtitle ? <Text style={[styles.subtitle, { color }]}>{subtitle}</Text> : null}
        </View>
      </View>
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
  inside: { flexDirection: "row", alignItems: "center", gap: space.s },
  words: { flexShrink: 1 },
  centered: { flexShrink: 1, alignItems: "center" },
  text: Platform.select({
    android: { fontSize: 16, fontWeight: "500", letterSpacing: 0.1 },
    default: { fontSize: 17, fontWeight: "600" },
  }),
  subtitle: { fontSize: 13, opacity: 0.85, marginTop: 1 },
  inked: { paddingVertical: 14, paddingHorizontal: space.l, alignItems: "center", marginRight: 3 },
  inkedText: { fontSize: 17, fontWeight: "700" },
});
