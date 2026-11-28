import { useNetworkState } from "expo-network";
import { Children, Fragment, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { Icon, type icons } from "@/components/icon";
import { useFakes } from "@/kit/qa";
import { mono, page, radius, space, useColors } from "@/theme";

// No internet, as the phone says, or as the testing menu pretends. Not known yet counts as online.
export function useOffline(): boolean {
  const reachable = useNetworkState().isInternetReachable;
  return useFakes().offline === true || reachable === false;
}

// At the top of each tab while there's no internet: ink, as on the last of the first slides, so the change is plain,
// and what still works
export function NoInternet({ style }: { style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const offline = useOffline();
  if (!offline) return null;
  return (
    <View testID="no-internet" style={[styles.band, { backgroundColor: c.night }, style]}>
      <Icon name="offline" color={c.onNight} size={20} />
      <View style={styles.text}>
        <Text style={[styles.bandTitle, { color: c.onNight }]}>No internet</Text>
        <Text style={[styles.bandText, { color: c.nightMute }]}>Everything on this phone still works.</Text>
      </View>
    </View>
  );
}

// A small label above a card, in the website's monospace manner
export function Label({ text }: { text: string }) {
  const c = useColors();
  return <Text style={[styles.label, { color: c.mute }]}>{text}</Text>;
}

// A page of the manual: paper outlined in ink, with a hard shadow
export function Card({
  children,
  testID,
  onPress,
  onLongPress,
}: {
  children: ReactNode;
  testID?: string;
  onPress?(): void;
  onLongPress?(): void;
}) {
  const c = useColors();
  if (!onPress && !onLongPress)
    return (
      <View testID={testID} style={[styles.card, page(c), { backgroundColor: c.cell }]}>
        {children}
      </View>
    );
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      onLongPress={onLongPress}
      style={({ pressed }) => [
        styles.card,
        page(c),
        { backgroundColor: pressed ? c.line : c.cell },
        pressed && { transform: [{ translateX: 2 }, { translateY: 2 }], boxShadow: `1px 1px 0px ${c.shadow}` },
      ]}
    >
      {children}
    </Pressable>
  );
}

// An orange tag for what's happening now: Downloading, Stopped. In ink for what waits for the internet: Paused.
export function Kicker({ text, night }: { text: string; night?: boolean }) {
  const c = useColors();
  return (
    <View style={[styles.kicker, { backgroundColor: night ? c.night : c.accent }]}>
      <Text style={[styles.kickerText, { color: night ? c.onNight : c.onAccent }]}>{text}</Text>
    </View>
  );
}

// Rows on one card, with a label above and a note below, in the manner of a phone's settings
export function Group({ label, footer, children }: { label?: string; footer?: string; children: ReactNode }) {
  const c = useColors();
  const rows = Children.toArray(children).filter(Boolean);
  return (
    <View style={styles.group}>
      {label ? <Label text={label} /> : null}
      <View style={[page(c), { backgroundColor: c.cell }]}>
        <View style={styles.inside}>
          {rows.map((row, i) => (
            <Fragment key={i}>
              {i > 0 ? <View style={[styles.line, { backgroundColor: c.line }]} /> : null}
              {row}
            </Fragment>
          ))}
        </View>
      </View>
      {footer ? <Text style={[styles.footer, { color: c.mute }]}>{footer}</Text> : null}
    </View>
  );
}

type RowProps = {
  title: string;
  detail?: string;
  icon?: keyof typeof icons;
  accent?: boolean; // an orange tile, for what's happening now
  right?: ReactNode;
  below?: ReactNode; // under the words, such as a progress bar
  onPress?: () => void;
  onLongPress?: () => void;
  testID?: string;
};

export function Row({ title, detail, icon, accent, right, below, onPress, onLongPress, testID }: RowProps) {
  const c = useColors();
  const body = (
    <View style={styles.row}>
      {icon ? (
        <View style={[styles.tile, { backgroundColor: accent ? c.accent : c.icon }]}>
          <Icon name={icon} color={accent ? c.onAccent : c.background} size={16} />
        </View>
      ) : null}
      <View style={styles.text}>
        <Text style={[styles.title, { color: c.ink }]}>{title}</Text>
        {detail ? <Text style={[styles.detail, { color: c.mute }]}>{detail}</Text> : null}
        {below}
      </View>
      {right}
    </View>
  );
  if (!onPress && !onLongPress) return <View testID={testID}>{body}</View>;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      onLongPress={onLongPress}
      android_ripple={{ color: c.line }}
      style={({ pressed }) => (pressed && Platform.OS === "ios" ? { backgroundColor: c.line } : null)}
    >
      {body}
    </Pressable>
  );
}

export function Pill({ text }: { text: string }) {
  const c = useColors();
  return (
    <View style={[styles.pill, { backgroundColor: c.accent }]}>
      <Text style={[styles.pillText, { color: c.onAccent }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginLeft: space.l, marginRight: space.l + 3, marginBottom: space.xl },
  label: { fontFamily: mono, fontSize: 13, letterSpacing: 0.5, marginHorizontal: space.xs, marginBottom: space.s },
  footer: { fontSize: 13, marginHorizontal: space.xs, marginTop: space.m, lineHeight: 18 },
  inside: { borderRadius: radius.cell - 1.5, overflow: "hidden" },
  card: { padding: space.m + 2, marginBottom: space.m + 2, marginRight: 3 },
  kicker: {
    alignSelf: "flex-start",
    borderRadius: radius.pill,
    paddingHorizontal: 7,
    paddingVertical: 2,
    marginBottom: 6,
  },
  kickerText: { fontSize: 12, fontWeight: "700" },
  line: { height: StyleSheet.hairlineWidth, marginLeft: space.l },
  row: { flexDirection: "row", alignItems: "center", gap: space.m, paddingHorizontal: space.l, paddingVertical: 11 },
  tile: { width: 28, height: 28, borderRadius: radius.pill, alignItems: "center", justifyContent: "center" },
  text: { flex: 1 },
  title: { fontSize: 16 },
  detail: { fontSize: 13, marginTop: 2 },
  pill: { borderRadius: radius.pill, paddingHorizontal: 8, paddingVertical: 3 },
  pillText: { fontSize: 12, fontWeight: "700", fontVariant: ["tabular-nums"] },
  band: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    borderRadius: radius.cell,
    paddingHorizontal: 14,
    paddingVertical: space.m,
    marginBottom: space.l,
    marginRight: 3,
  },
  bandTitle: { fontSize: 16, fontWeight: "700" },
  bandText: { fontSize: 14, marginTop: 2 },
});
