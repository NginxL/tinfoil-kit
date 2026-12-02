import { NetworkStateType, useNetworkState } from "expo-network";
import { router } from "expo-router";
import { Children, Fragment, isValidElement, type ReactNode } from "react";
import {
  Alert,
  Image,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { useMetered } from "../../modules/kit-files";
import { Icon, type icons } from "@/components/icon";
import { useFakes } from "@/kit/qa";
import { usePreparing } from "@/kit/roads";
import { useOverall } from "@/kit/status";
import { useKit } from "@/kit/store";
import { ios26, radius, space, useColors } from "@/theme";

// Each platform's own lists: iOS's grouped sections, one rounded card with lines between its rows, and Android's
// (Material 3), each row a card of its own, close to the next. The web preview takes iOS's.
const android = Platform.OS === "android";
const PICTURE = 40;

// No internet, as the phone says, or as the testing menu pretends. Not known yet counts as online.
export function useOffline(): boolean {
  const reachable = useNetworkState().isInternetReachable;
  return useFakes().offline === true || reachable === false;
}

// Online for sure, as the phone says: not known yet doesn't count
export function useOnline(): boolean {
  const reachable = useNetworkState().isInternetReachable;
  return useFakes().offline !== true && reachable === true;
}

// On Wi-Fi, which big downloads wait for unless mobile data is allowed: a phone's hotspot counts as mobile data
export function useOnWifi(): boolean {
  const net = useNetworkState().type;
  const metered = useMetered();
  return !metered && (net === NetworkStateType.WIFI || net === NetworkStateType.ETHERNET);
}

// At the top of each part of the app while there's no internet: what's changed, and what still works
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

// At the top of Settings, and of a chat in Ask, while anything downloads: how many, how far along all together, and
// what it's waiting for, if anything, or that directions are being prepared once all's in. A tap opens Downloads. Ask's
// leaves out the map and its directions (map false), which it doesn't wait for; the Map tab has its own band for them.
export function DownloadBand({ map = true, style }: { map?: boolean; style?: StyleProp<ViewStyle> }) {
  const going = useOverall(map);
  const offline = useOffline();
  const onWifi = useOnWifi();
  const cellular = useKit((s) => s.cellular);
  const done = usePreparing(!!going?.preparing); // how far, 0 to 1, as the Map tab shows it
  if (!going) return null;
  const title = going.preparing
    ? "Preparing directions"
    : offline
      ? "Waiting for the internet"
      : !onWifi && !cellular
        ? "Waiting for Wi-Fi"
        : going.count > 1
          ? `Downloading ${Math.min(going.count, going.done + 1)} of ${going.count}`
          : "Downloading";
  return (
    <Band
      testID="download-band"
      title={title}
      value={
        going.preparing
          ? Math.floor(100 * (done ?? 0))
          : going.total
            ? Math.floor((100 * going.received) / going.total)
            : 0
      }
      hint="Opens Downloads"
      onPress={() => router.push("/downloads")}
      style={style}
    />
  );
}

// A download's pill: what it's doing, how far along, and a bar along the bottom, clipped to the pill's round ends
// inside, with the shadow outside
export function Band({
  title,
  value,
  hint,
  onPress,
  testID,
  style,
}: {
  title: string;
  value?: number; // 0 to 100, when it can be told
  hint: string;
  onPress(): void;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View style={[styles.going, style]}>
      <Pressable
        testID={testID}
        accessibilityRole="button"
        accessibilityLabel={value === undefined ? title : `${title}, ${value}%`}
        accessibilityHint={hint}
        onPress={onPress}
        style={({ pressed }) => [styles.goingPill, { backgroundColor: pressed ? c.pressed : c.cell }]}
      >
        <Icon name="download" color={c.accent} size={26} />
        <Text numberOfLines={1} style={[styles.goingTitle, { color: c.ink }]}>
          {title}
        </Text>
        {value === undefined ? null : <Text style={[styles.goingNumber, { color: c.ink }]}>{value}%</Text>}
        <Icon name="forward" color={c.mute} size={14} />
        <View style={[styles.goingBar, { width: `${value ?? 0}%`, backgroundColor: c.accent }]} />
      </Pressable>
    </View>
  );
}

// A section's heading, above its rows: small and gray, as in the phone's settings, or `big` for what a screen is about
export function Label({ text, big }: { text: string; big?: boolean }) {
  const c = useColors();
  return (
    <Text
      accessibilityRole="header"
      style={big ? [styles.big, { color: c.ink }] : [styles.label, { color: android ? c.accent : c.mute }]}
    >
      {text}
    </Text>
  );
}

// Something to do while there's internet, such as choosing what to download: a card with what it is and its buttons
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

// A download's state above its name: orange while it goes, gray while it waits for the internet, red once it stopped
export function Kicker({ text, tone }: { text: string; tone?: "paused" | "stopped" }) {
  const c = useColors();
  const color = tone === "paused" ? c.mute : tone === "stopped" ? c.danger : c.accent;
  return <Text style={[styles.kicker, { color }]}>{text}</Text>;
}

// Rows in a section, with a heading above and a note below, in the manner of the phone's own settings
export function Group({
  label,
  big,
  footer,
  children,
}: {
  label?: string;
  big?: boolean; // the heading, big
  footer?: ReactNode; // words, which can hold links
  children: ReactNode;
}) {
  const c = useColors();
  const rows = Children.toArray(children).filter(Boolean);
  const corner = (i: number, top: boolean) => ((top ? i === 0 : i === rows.length - 1) ? radius.group : radius.between);
  return (
    <View style={styles.group}>
      {label ? <Label text={label} big={big} /> : null}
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
  picture?: string | null; // a bigger picture before the words, such as a book's own, or null for its icon that big
  accent?: boolean; // in orange, for what's happening now
  danger?: boolean; // in red, for what can't be undone
  warn?: boolean; // its detail in orange, for something to look at
  above?: ReactNode; // over the words, such as a download's state
  go?: boolean; // opens another screen: iOS shows a chevron
  lines?: number; // at most so many lines of title, and one of detail
  chosen?: boolean; // picked, in a list beside what it shows
  right?: ReactNode;
  below?: ReactNode; // under the words, such as a progress bar
  onPress?: () => void;
  onLongPress?: () => void;
  testID?: string;
};

export function Row(props: RowProps) {
  const {
    title,
    detail,
    icon,
    picture,
    accent,
    danger,
    warn,
    above,
    go,
    lines,
    chosen,
    right,
    below,
    onPress,
    onLongPress,
    testID,
  } = props;
  const c = useColors();
  const body = (
    <View style={styles.row}>
      {picture ? (
        // on white, as a book's picture is drawn to be seen: some are see-through, and dark
        <Image source={{ uri: picture }} style={styles.picture} accessibilityIgnoresInvertColors />
      ) : picture === null ? (
        <View style={[styles.picture, { backgroundColor: c.tint }]}>
          <Icon name={icon ?? "book"} color={c.onTint} size={20} />
        </View>
      ) : icon ? (
        android ? (
          <Icon name={icon} color={accent ? c.accent : c.mute} size={24} />
        ) : (
          // iOS's settings: a symbol on a rounded tile, faint orange, or filled for what's happening now
          <View style={[styles.tile, { backgroundColor: accent ? c.accent : c.tint }]}>
            <Icon name={icon} color={accent ? c.onAccent : c.onTint} size={16} />
          </View>
        )
      ) : null}
      <View style={styles.text}>
        {above}
        <Text style={[styles.title, { color: danger ? c.danger : c.ink }]} numberOfLines={lines}>
          {title}
        </Text>
        {detail ? (
          <Text style={[styles.detail, { color: warn ? c.accent : c.mute }]} numberOfLines={lines && 1}>
            {detail}
          </Text>
        ) : null}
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
      style={({ pressed }) =>
        pressed && !android ? { backgroundColor: c.pressed } : chosen ? { backgroundColor: c.tint } : null
      }
    >
      {body}
    </Pressable>
  );
}

// A line under a row starts where its words do, past its tile or picture
const indent = (row: ReactNode) =>
  !isValidElement<{ icon?: unknown; picture?: unknown }>(row)
    ? space.l
    : row.props.picture !== undefined
      ? space.l + PICTURE + space.m
      : row.props.icon
        ? space.l + 29 + space.m
        : space.l;

// A segmented control, each phone's own: iOS's, the choice raised on a gray track, and Android's segmented buttons,
// outlined, with the choice tinted
export function Segments<T extends string>({
  items,
  value,
  onChange,
  style,
}: {
  items: { value: T; label: string; icon?: keyof typeof icons; testID?: string }[];
  value: T;
  onChange: (value: T) => void;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View style={[styles.segments, android ? { borderColor: c.faint } : { backgroundColor: c.fill }, style]}>
      {items.map((item) => {
        const on = item.value === value;
        const ink = on ? (android ? c.onTint : c.ink) : c.mute;
        return (
          <Pressable
            key={item.value}
            testID={item.testID}
            accessibilityRole="button"
            accessibilityLabel={item.label}
            accessibilityState={{ selected: on }}
            onPress={() => onChange(item.value)}
            style={[
              styles.segment,
              on && (android ? { backgroundColor: c.tint } : [styles.chosen, { backgroundColor: c.thumb }]),
            ]}
          >
            {item.icon ? <Icon name={item.icon} color={ink} size={15} /> : null}
            <Text style={[styles.segmentText, { color: ink }]}>{item.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

// A field that narrows the list under it as you type, rounded as each phone's own are
export function SearchField({
  value,
  onChangeText,
  placeholder,
  testID,
  style,
}: {
  value: string;
  onChangeText(text: string): void;
  placeholder: string;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View style={[styles.search, { backgroundColor: c.fill }, style]}>
      <Icon name="search" color={c.mute} size={16} />
      <TextInput
        testID={testID}
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={c.mute}
        returnKeyType="search"
        clearButtonMode="while-editing"
        autoCorrect={false}
        style={[styles.searchText, { color: c.ink }]}
      />
    </View>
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
  search: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.m,
    minHeight: 40,
    borderRadius: radius.button,
    borderCurve: "continuous",
  },
  searchText: { flex: 1, fontSize: 17, paddingVertical: space.s },
  group: { marginHorizontal: space.l, marginBottom: space.xl },
  label: Platform.select({
    android: { fontSize: 14, fontWeight: "500", letterSpacing: 0.1, marginHorizontal: space.l, marginBottom: space.s },
    default: { fontSize: 13, marginHorizontal: space.l, marginBottom: 6 },
  }),
  big: Platform.select({
    android: { fontSize: 22, marginHorizontal: space.xs, marginBottom: space.m },
    default: { fontSize: 22, fontWeight: "700", marginHorizontal: space.xs, marginBottom: space.s + 2 },
  }),
  footer: { fontSize: 13, lineHeight: 18, marginHorizontal: space.l, marginTop: space.s },
  segments: {
    flexDirection: "row",
    borderRadius: android || ios26 ? 999 : 9,
    borderWidth: android ? 1 : 0,
    padding: android ? 0 : 2,
    overflow: "hidden",
  },
  segment: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: android ? 40 : 32,
    borderRadius: android ? 0 : ios26 ? 999 : 7,
  },
  chosen: { boxShadow: "0px 1px 3px rgba(0, 0, 0, 0.16)" },
  segmentText: { fontSize: 14, fontWeight: "600" },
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
  picture: {
    width: PICTURE,
    height: PICTURE,
    borderRadius: 8,
    borderCurve: "continuous",
    backgroundColor: "#FFFFFF",
    alignItems: "center",
    justifyContent: "center",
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
  going: {
    borderRadius: 24,
    marginHorizontal: space.l,
    marginBottom: space.l,
    boxShadow: "0px 2px 10px rgba(0, 0, 0, 0.12)",
  },
  goingPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    minHeight: 48,
    borderRadius: 24,
    borderCurve: "continuous",
    overflow: "hidden",
    paddingLeft: space.m,
    paddingRight: space.l,
  },
  goingTitle: { flex: 1, fontSize: android ? 16 : 17 },
  goingNumber: { fontSize: android ? 16 : 17, fontWeight: "700", fontVariant: ["tabular-nums"] },
  goingBar: { position: "absolute", left: 0, bottom: 0, height: 3 },
});

// Hands a link to the phone. When nothing takes it, as a tablet takes no call and a phone with no email app no email,
// it says how to get there another way: iOS asks apps to try a link and handle the failure, not to check first.
export function openLink(url: string) {
  Linking.openURL(url).catch(() => {
    if (url.startsWith("tel:")) Alert.alert(`Dial ${url.slice(4)} from a phone`, "This device can't make calls.");
    else if (url.startsWith("mailto:"))
      Alert.alert("No email app opened", `Write to ${url.slice(7)} from any email app.`);
    else Alert.alert("The page didn't open", `It's at ${url.replace(/^https?:\/\//, "")}.`);
  });
}

// A link in a line of words, opened as openLink does
export function TextLink({ url, children }: { url: string; children: ReactNode }) {
  const c = useColors();
  return (
    <Text accessibilityRole="link" style={{ color: c.accent }} onPress={() => openLink(url)}>
      {children}
    </Text>
  );
}

// The end of a page, clear of Android's navigation bar, which the page runs under. iOS's scroll views keep clear of the
// home indicator themselves.
export function PageEnd() {
  return android ? <SafeAreaView edges={["bottom"]} /> : null;
}
