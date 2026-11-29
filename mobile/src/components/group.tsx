import { useNetworkState } from "expo-network";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import { Platform, Pressable, StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";

import { Icon, type icons } from "@/components/icon";
import { useFakes } from "@/kit/qa";
import { radius, space, useColors } from "@/theme";

// Each platform's own lists: iOS's grouped sections, one rounded card with lines between its rows, and Android's
// (Material 3), each row a card of its own, close to the next. The web preview takes iOS's.
const android = Platform.OS === "android";

// No internet, as the phone says, or as the testing menu pretends. Not known yet counts as online.
export function useOffline(): boolean {
  const reachable = useNetworkState().isInternetReachable;
  return useFakes().offline === true || reachable === false;
}

// At the top of each tab while there's no internet: what's changed, and what still works
export function NoInternet({ style }: { style?: StyleProp<ViewStyle> }) {
  const c = useColors();
  const offline = useOffline();
  if (!offline) return null;
  return (
    <View testID="no-internet" style={[styles.band, { backgroundColor: c.cell }, style]}>
      <Icon name="offline" color={c.accent} size={20} />
      <View style={styles.text}>
        <Text style={[styles.bandTitle, { color: c.ink }]}>No internet</Text>
        <Text style={[styles.bandText, { color: c.mute }]}>Everything on this phone still works.</Text>
      </View>
    </View>
  );
}

// A section's heading, above its rows
export function Label({ text }: { text: string }) {
  const c = useColors();
  return (
    <Text accessibilityRole="header" style={[styles.label, { color: android ? c.accent : c.mute }]}>
      {text}
    </Text>
  );
}

// Something to do while there's internet, such as getting the try-it kit: a card with what it is and its buttons
export function Prep({
  title,
  text,
  children,
  testID,
  style,
}: {
  title: string;
  text?: string;
  children?: ReactNode; // buttons, or a note
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View testID={testID} style={[styles.prep, { backgroundColor: c.cell }, style]}>
      <Text accessibilityRole="header" style={[styles.prepTitle, { color: c.ink }]}>
        {title}
      </Text>
      {text ? <Text style={[styles.prepText, { color: c.mute }]}>{text}</Text> : null}
      {children ? <View style={styles.prepMore}>{children}</View> : null}
    </View>
  );
}

// What Ask found, a row of its section: where it's from above it, then the passage
export function Found({
  source,
  icon = "book",
  children,
  onPress,
  testID,
}: {
  source?: string;
  icon?: keyof typeof icons;
  children: ReactNode;
  onPress?(): void;
  testID?: string;
}) {
  const c = useColors();
  const inside = (
    <View style={styles.found}>
      {source ? (
        <View style={styles.source}>
          <Icon name={icon} color={c.accent} size={13} />
          <Text style={[styles.sourceText, { color: c.mute }]}>{source}</Text>
        </View>
      ) : null}
      {children}
    </View>
  );
  if (!onPress) return <View testID={testID}>{inside}</View>;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      android_ripple={{ color: c.pressed }}
      style={({ pressed }) => (pressed && !android ? { backgroundColor: c.pressed } : null)}
    >
      {inside}
    </Pressable>
  );
}

// A download's state above its name: orange while it goes, gray while it waits for the internet, red once it stopped
export function Kicker({ text, tone }: { text: string; tone?: "paused" | "stopped" }) {
  const c = useColors();
  const color = tone === "paused" ? c.mute : tone === "stopped" ? c.danger : c.accent;
  return <Text style={[styles.kicker, { color }]}>{text}</Text>;
}

// Rows in a section, with a heading above and a note below, in the manner of the phone's own settings
export function Group({ label, footer, children }: { label?: string; footer?: string; children: ReactNode }) {
  const c = useColors();
  const rows = Children.toArray(children).filter(Boolean);
  const corner = (i: number, top: boolean) => ((top ? i === 0 : i === rows.length - 1) ? radius.group : radius.between);
  return (
    <View style={styles.group}>
      {label ? <Label text={label} /> : null}
      {android ? (
        <View style={styles.cards}>
          {rows.map((row, i) => (
            <View
              key={i}
              style={{
                backgroundColor: c.cell,
                overflow: "hidden", // a touch's ripple stays inside the corners
                borderTopLeftRadius: corner(i, true),
                borderTopRightRadius: corner(i, true),
                borderBottomLeftRadius: corner(i, false),
                borderBottomRightRadius: corner(i, false),
              }}
            >
              {row}
            </View>
          ))}
        </View>
      ) : (
        <View style={[styles.section, { backgroundColor: c.cell }]}>
          {rows.map((row, i) => (
            <Fragment key={i}>
              {i > 0 ? (
                <View style={[styles.line, { backgroundColor: c.line, marginLeft: indent(rows[i - 1]) }]} />
              ) : null}
              {row}
            </Fragment>
          ))}
        </View>
      )}
      {footer ? <Text style={[styles.footer, { color: c.mute }]}>{footer}</Text> : null}
    </View>
  );
}

type RowProps = {
  title: string;
  detail?: string;
  icon?: keyof typeof icons;
  accent?: boolean; // in orange, for what's happening now
  danger?: boolean; // in red, for what can't be undone
  warn?: boolean; // its detail in orange, for something to look at
  above?: ReactNode; // over the words, such as a download's state
  go?: boolean; // opens another screen: iOS shows a chevron
  right?: ReactNode;
  below?: ReactNode; // under the words, such as a progress bar
  onPress?: () => void;
  onLongPress?: () => void;
  testID?: string;
};

export function Row(props: RowProps) {
  const { title, detail, icon, accent, danger, warn, above, go, right, below, onPress, onLongPress, testID } = props;
  const c = useColors();
  const body = (
    <View style={styles.row}>
      {icon ? (
        android ? (
          <Icon name={icon} color={accent ? c.accent : c.mute} size={24} />
        ) : (
          // iOS's settings: a symbol on a rounded tile, gray, or orange for what's happening now
          <View style={[styles.tile, { backgroundColor: accent ? c.accent : TILE }]}>
            <Icon name={icon} color="#FFFFFF" size={16} />
          </View>
        )
      ) : null}
      <View style={styles.text}>
        {above}
        <Text style={[styles.title, { color: danger ? c.danger : c.ink }]}>{title}</Text>
        {detail ? <Text style={[styles.detail, { color: warn ? c.accent : c.mute }]}>{detail}</Text> : null}
        {below}
      </View>
      {right}
      {go && !android ? <Icon name="forward" color={c.faint} size={14} /> : null}
    </View>
  );
  if (!onPress && !onLongPress) return <View testID={testID}>{body}</View>;
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      onLongPress={onLongPress}
      android_ripple={{ color: c.pressed }}
      style={({ pressed }) => (pressed && !android ? { backgroundColor: c.pressed } : null)}
    >
      {body}
    </Pressable>
  );
}

const TILE = "#8E8E93"; // iOS's system gray, in light and dark

// A line under a row starts where its words do, past its tile
const indent = (row: ReactNode) =>
  isValidElement<{ icon?: unknown }>(row) && row.props.icon ? space.l + 29 + space.m : space.l;

export function Pill({ text }: { text: string }) {
  const c = useColors();
  return (
    <View style={[styles.pill, { backgroundColor: c.accent }]}>
      <Text style={[styles.pillText, { color: c.onAccent }]}>{text}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  group: { marginHorizontal: space.l, marginBottom: space.xl },
  label: Platform.select({
    android: { fontSize: 14, fontWeight: "500", letterSpacing: 0.1, marginHorizontal: space.l, marginBottom: space.s },
    default: { fontSize: 13, marginHorizontal: space.l, marginBottom: 6 },
  }),
  footer: { fontSize: 13, lineHeight: 18, marginHorizontal: space.l, marginTop: space.s },
  section: { borderRadius: radius.group, borderCurve: "continuous", overflow: "hidden" },
  cards: { gap: 2 },
  line: { height: StyleSheet.hairlineWidth },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    minHeight: android ? 56 : 44,
    paddingHorizontal: space.l,
    paddingVertical: android ? space.m : 11,
  },
  tile: {
    width: 29,
    height: 29,
    borderRadius: 7,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  text: { flex: 1 },
  title: { fontSize: android ? 16 : 17 },
  detail: { fontSize: android ? 14 : 15, lineHeight: android ? 20 : 20, marginTop: 2 },
  prep: {
    borderRadius: radius.group,
    borderCurve: "continuous",
    padding: space.l + 4,
    marginHorizontal: space.l,
    marginBottom: space.xl,
  },
  prepTitle: { fontSize: android ? 22 : 20, fontWeight: android ? "400" : "700" },
  prepText: { fontSize: 15, lineHeight: 21, marginTop: space.s },
  prepMore: { marginTop: space.l + 4, gap: space.xs },
  found: { paddingHorizontal: space.l, paddingVertical: 14 },
  source: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  sourceText: { flexShrink: 1, fontSize: 13 },
  kicker: { fontSize: 13, fontWeight: "600", marginBottom: 2 },
  pill: { borderRadius: 999, paddingHorizontal: space.s, paddingVertical: 3 },
  pillText: { fontSize: 13, fontWeight: "600", fontVariant: ["tabular-nums"] },
  band: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    borderRadius: radius.group,
    borderCurve: "continuous",
    paddingHorizontal: space.l,
    paddingVertical: space.m,
    marginHorizontal: space.l,
    marginBottom: space.l,
  },
  bandTitle: { fontSize: android ? 16 : 17, fontWeight: "600" },
  bandText: { fontSize: android ? 14 : 15, marginTop: 2 },
});
