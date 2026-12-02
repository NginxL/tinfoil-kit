import { useEffect, useState, type ReactNode } from "react";
import {
  Animated,
  Easing,
  Image,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";

import { Icon, type icons } from "@/components/icon";
import { Progress } from "@/components/progress";
import { mono, radius, space, useColors, useLoop, useStill } from "@/theme";

// The orange card a screen leads with, as "Get your phone ready" has it: a picture at the top, a line in capitals, a
// title, words, and what goes under them: a bar, numbers, buttons
export function Hero({
  art,
  kicker,
  icon,
  title,
  fit,
  text,
  children,
  testID,
  style,
}: {
  art?: ReactNode;
  kicker?: string;
  icon?: keyof typeof icons; // before the kicker
  title: string;
  fit?: boolean; // the title on one line, a little smaller where it has to be
  text?: string;
  children?: ReactNode;
  testID?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const c = useColors();
  return (
    <View testID={testID} style={[styles.card, { backgroundColor: c.accent }, style]}>
      {art ? (
        <View style={styles.art} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          {art}
        </View>
      ) : null}
      <View style={[styles.words, !art && styles.wordsAlone]}>
        {kicker ? (
          <View style={styles.kick}>
            {icon ? <Icon name={icon} color={c.onAccent} size={14} /> : null}
            <Text style={[styles.kickText, { color: c.onAccent }]}>{kicker}</Text>
          </View>
        ) : null}
        <Text
          accessibilityRole="header"
          numberOfLines={fit ? 1 : undefined}
          adjustsFontSizeToFit={fit}
          minimumFontScale={0.7}
          style={[styles.title, { color: c.onAccent }]}
        >
          {title}
        </Text>
        {text ? <Text style={[styles.text, { color: c.onAccent }]}>{text}</Text> : null}
        {children}
      </View>
    </View>
  );
}

// A button on the card: white, with the words in orange, or quiet, the words alone
export function HeroButton({
  title,
  onPress,
  quiet,
  testID,
}: {
  title: string;
  onPress(): void;
  quiet?: boolean;
  testID?: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) =>
        quiet
          ? [styles.quiet, { opacity: pressed ? 0.6 : 1 }]
          : [styles.button, { backgroundColor: c.onAccent, opacity: pressed ? 0.85 : 1 }]
      }
    >
      <Text style={[styles.buttonText, { color: quiet ? c.onAccent : c.accent }]}>{title}</Text>
    </Pressable>
  );
}

// A bar in white on the card, in parts, each a share of the whole from 0 to 1: the first solid, the rest fainter
export function HeroBar({ parts, label }: { parts: number[]; label: string }) {
  const c = useColors();
  return (
    <View
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={label}
      accessibilityValue={{ min: 0, max: 100, now: Math.round(100 * parts[0]) }}
      style={[styles.bar, { backgroundColor: "rgba(255,255,255,0.3)" }]}
    >
      {parts.map((p, i) => (
        <View
          key={i}
          style={{ width: `${Math.max(0, Math.min(1, p)) * 100}%`, backgroundColor: c.onAccent, opacity: i ? 0.5 : 1 }}
        />
      ))}
    </View>
  );
}

// Words further down the card, under its bar
export function HeroText({ children }: { children: string }) {
  const c = useColors();
  return <Text style={[styles.text, styles.textMore, { color: c.onAccent }]}>{children}</Text>;
}

// Two numbers under the bar, at its ends
export function HeroNumbers({ left, right }: { left: string; right: string }) {
  const c = useColors();
  return (
    <View style={styles.numbers}>
      <Text style={[styles.number, styles.strong, { color: c.onAccent }]}>{left}</Text>
      <Text style={[styles.number, { color: c.onAccent }]}>{right}</Text>
    </View>
  );
}

export type ArtRow = { title: string; label: string; value: number; moving: boolean };

// The card's picture: a phone under the Wi-Fi, with downloads coming in, or what's given in their place, in the phone's
// own colors
export function PhoneArt({ rows, children }: { rows?: ArtRow[]; children?: ReactNode }) {
  const c = useColors();
  const still = useStill();
  const t = useLoop(1600, still);
  return (
    <>
      <Animated.View
        style={[styles.waves, { opacity: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1, 0.35, 1] }) }]}
      >
        <Icon name="wifi" color={c.onAccent} size={34} />
      </Animated.View>
      <View style={[styles.phone, { borderColor: c.onAccent, backgroundColor: c.background }]}>
        <View style={[styles.speaker, { backgroundColor: c.mute }]} />
        {rows?.map((d) => (
          <View key={d.title} style={[styles.row, { backgroundColor: c.cell }]}>
            <View style={styles.rowTop}>
              <Text numberOfLines={1} style={[styles.rowTitle, { color: c.ink }]}>
                {d.title}
              </Text>
              <Text numberOfLines={1} style={[styles.rowLabel, { color: d.value >= 100 ? c.accent : c.mute }]}>
                {d.label}
              </Text>
            </View>
            <Progress value={d.value} moving={d.moving} />
          </View>
        ))}
        {children}
      </View>
    </>
  );
}

// A map of streets and a park, with a pin where you live, for the phone in the card's picture
export function MapArt() {
  const c = useColors();
  return (
    <View style={[styles.map, { backgroundColor: "#EDE8DF" }]}>
      {[22, 52, 80].map((x) => (
        <View key={`x${x}`} style={[styles.street, { left: `${x}%`, top: 0, bottom: 0, width: 6 }]} />
      ))}
      {[30, 70].map((y) => (
        <View key={`y${y}`} style={[styles.street, { top: `${y}%`, left: 0, right: 0, height: 6 }]} />
      ))}
      <View style={styles.park} />
      <View style={styles.pin}>
        <Icon name="place" color={c.accent} size={34} />
      </View>
    </View>
  );
}

// The globe in its tinfoil hat, as in the opening: the hat tips once as `tipped` turns true, as a thank-you, and now
// and then while `busy`, as the phone works
const BRIM = "50.5% 48.1%"; // the middle of the hat's brim (splash.tsx)
export function Mark({ size, tipped, busy }: { size: number; tipped?: boolean; busy?: boolean }) {
  const still = useStill();
  const [tip] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if ((!tipped && !busy) || still) return;
    const once = Animated.sequence([
      Animated.timing(tip, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.delay(busy ? 120 : 160),
      Animated.spring(tip, { toValue: 0, stiffness: 360, damping: 16, useNativeDriver: true }),
    ]);
    const run = busy ? Animated.loop(Animated.sequence([once, Animated.delay(500)])) : once;
    run.start();
    return () => run.stop();
  }, [tipped, busy, still, tip]);
  const layer = { position: "absolute" as const, width: size, height: size };
  return (
    <View
      style={{ width: size, height: size }}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Image source={require("../../assets/splash-globe.png")} style={layer} />
      <Animated.Image
        source={require("../../assets/splash-hat.png")}
        style={[
          layer,
          {
            transformOrigin: BRIM,
            transform: [
              { translateY: tip.interpolate({ inputRange: [0, 1], outputRange: [0, -size / 8] }) },
              { rotate: tip.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-16deg"] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    marginHorizontal: space.l,
    marginBottom: space.xl,
    borderRadius: radius.group,
    borderCurve: "continuous",
    overflow: "hidden",
  },
  art: { height: 176, overflow: "hidden", alignItems: "center", paddingTop: 30 },
  words: { paddingHorizontal: space.l + 4, paddingTop: space.l, paddingBottom: space.l },
  wordsAlone: { paddingTop: space.l + 4 },
  kick: { flexDirection: "row", alignItems: "center", gap: space.s },
  kickText: { fontFamily: mono, fontSize: 13, letterSpacing: 0.6, textTransform: "uppercase" },
  title: { fontSize: 28, lineHeight: 32, fontWeight: "800", letterSpacing: -0.4, marginTop: space.s },
  text: { fontSize: 15, lineHeight: 21, marginTop: space.s },
  textMore: { marginTop: space.m },
  button: { borderRadius: radius.button, paddingVertical: 14, alignItems: "center", marginTop: space.l },
  quiet: { paddingVertical: 12, alignItems: "center", marginTop: space.xs },
  buttonText: { fontSize: 17, fontWeight: "600" },
  bar: { flexDirection: "row", height: 8, borderRadius: 4, overflow: "hidden", marginTop: space.l },
  numbers: { flexDirection: "row", justifyContent: "space-between", gap: space.s, marginTop: space.s },
  number: { flexShrink: 1, fontSize: 15, fontVariant: ["tabular-nums"] },
  strong: { fontWeight: "700" },
  waves: { position: "absolute", top: 40, left: "50%", marginLeft: 130 },
  phone: {
    width: 232,
    height: 220,
    borderWidth: 3,
    borderRadius: 28,
    paddingTop: 10,
    paddingHorizontal: 10,
    gap: 6,
    overflow: "hidden",
  },
  speaker: { alignSelf: "center", width: 44, height: 5, borderRadius: 3, marginBottom: 4 },
  row: { paddingHorizontal: 8, paddingTop: 6, paddingBottom: 7, borderRadius: 6 },
  rowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "baseline", gap: 6 },
  rowTitle: { flexShrink: 1, fontSize: 12, fontWeight: "700" },
  rowLabel: { flexShrink: 0, fontFamily: mono, fontSize: 9, textTransform: "uppercase" },
  map: { flex: 1, borderRadius: 8, overflow: "hidden" },
  street: { position: "absolute", backgroundColor: "#FFFFFF" },
  park: {
    position: "absolute",
    left: "58%",
    top: "12%",
    width: "32%",
    height: "52%",
    borderRadius: 6,
    backgroundColor: "#D3E5C5",
  },
  pin: { position: "absolute", left: "40%", top: "34%" },
});
