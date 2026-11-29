import { useState } from "react";
import { Animated, Modal, Platform, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { Icon, type icons } from "@/components/icon";
import { QR } from "@/components/qr";
import { answer, useAsking, type Asking, type Need } from "@/kit/permissions";
import { space, useColors, useLoop, useStill, type Colors } from "@/theme";

const device = Platform.OS === "ios" ? (Platform.isPad ? "iPad" : "iPhone") : "phone";

// Why the app asks, and after a no, where to turn it on. iOS alone asks about the local network, once, and Android alone
// about notifications.
const WORDS: Record<Need, { title: string; text: string; off: string; offText: string }> = {
  location: {
    title: "See where you are",
    text: "Your location puts you on the map and starts directions from where you stand. It stays on this phone.",
    off: "Location is off",
    offText: "To see where you are on the map, turn on Location for Tinfoil Kit in Settings.",
  },
  microphone: {
    title: "Talk instead of type",
    text:
      "The microphone hears what you say, and this phone turns it into text itself, with no internet. Your voice " +
      "stays on this phone.",
    off: "The microphone is off",
    offText: "To talk instead of type, turn on the Microphone for Tinfoil Kit in Settings.",
  },
  camera: {
    title: "Scan a QR code",
    text: "The camera reads the QR code on a kit or another phone to connect to it. What it sees stays on this phone.",
    off: "The camera is off",
    offText: "To scan a QR code, turn on the Camera for Tinfoil Kit in Settings, or type the address instead.",
  },
  network: {
    title: "Find kits on your Wi-Fi",
    text:
      `Your ${device} asks before Tinfoil Kit looks for kits and phones on your Wi-Fi to copy books and maps from, ` +
      "or shares its own. It all stays on your Wi-Fi.",
    off: "",
    offText: "",
  },
  notifications: {
    title: "See turns with the screen off",
    text:
      "While you follow directions, a notification shows the next turn with the screen off or another app open, " +
      "and End to stop. Directions keep talking either way.",
    off: "Notifications are off",
    offText: "To see the next turn with the screen off, turn on Notifications for Tinfoil Kit in Settings.",
  },
};

// The pop-up before the phone asks for a permission (src/kit/permissions.ts): a small moving scene of what it's for,
// why, and Continue, which brings up the phone's own question. After a refusal: Open Settings, or Not now. It sits at
// the bottom of a phone, and in the middle of an iPad.
export function PermissionPopUp() {
  const c = useColors();
  const now = useAsking();
  const [last, setLast] = useState<Asking>(); // kept while the pop-up fades away
  if (now && now !== last) setLast(now);
  const insets = useSafeAreaInsets();
  const wide = useWindowDimensions().width >= 600;
  const shown = now ?? last;
  if (!shown) return null;
  const words = WORDS[shown.need];
  return (
    <Modal
      visible={!!now}
      transparent
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={() => answer(false)}
    >
      <View style={[styles.backdrop, wide ? styles.middle : { paddingBottom: insets.bottom + space.s }]}>
        <View
          testID="permission"
          accessibilityViewIsModal
          style={[styles.card, wide && styles.wide, { backgroundColor: c.cell }]}
        >
          <Scene need={shown.need} />
          <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
            {shown.off ? words.off : words.title}
          </Text>
          <Text style={[styles.text, { color: c.mute }]}>{shown.off ? words.offText : words.text}</Text>
          <View style={styles.buttons}>
            {shown.off ? (
              <>
                <Button title="Open Settings" testID="permission-settings" onPress={() => answer(true)} />
                <Button title="Not now" plain testID="permission-later" onPress={() => answer(false)} />
              </>
            ) : (
              <Button title="Continue" testID="permission-continue" onPress={() => answer(true)} />
            )}
          </View>
        </View>
      </View>
    </Modal>
  );
}

// What it's for, moving: a dot pulsing where you are on a map, sound rising at the microphone, a frame closing on a QR
// code, books going from one phone to another over the Wi-Fi, and the next turn on a phone's locked screen. Held still
// for people who ask for less motion.
function Scene({ need }: { need: Need }) {
  const c = useColors();
  const still = useStill();
  const Drawing = { location: Here, microphone: Voice, camera: Code, network: Wifi, notifications: Turns }[need];
  return (
    <View
      style={[styles.stage, { backgroundColor: c.background }]}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      <Drawing c={c} still={still} />
    </View>
  );
}

type Drawn = { c: Colors; still: boolean };

// The loop, `by` of the way on
const later = (t: Animated.Value, by: number) => Animated.modulo(Animated.add(t, by), 1);

function Here({ c, still }: Drawn) {
  const t = useLoop(2400, still, 0.3);
  const ring = (by: number) => {
    const p = later(t, by);
    return {
      opacity: p.interpolate({ inputRange: [0, 1], outputRange: [0.4, 0] }),
      transform: [{ scale: p.interpolate({ inputRange: [0, 1], outputRange: [1, 6] }) }],
    };
  };
  return (
    <>
      <View style={[styles.road, styles.across, { backgroundColor: c.line }]} />
      <View style={[styles.road, styles.down, { backgroundColor: c.line }]} />
      <View style={[styles.road, styles.lane, { backgroundColor: c.line }]} />
      <View style={[styles.park, { backgroundColor: c.fill }]} />
      <Animated.View style={[styles.ring, { backgroundColor: c.accent }, ring(0)]} />
      <Animated.View style={[styles.ring, { backgroundColor: c.accent }, ring(0.5)]} />
      <View style={[styles.dot, { backgroundColor: c.accent, borderColor: c.cell }]} />
    </>
  );
}

const BARS = [16, 28, 44, 30, 30, 44, 28, 16]; // each bar's height at its loudest, four each side of the microphone

function Voice({ c, still }: Drawn) {
  const t = useLoop(1200, still, 0.6);
  const bar = (i: number) => ({
    height: BARS[i],
    transform: [
      { scaleY: later(t, (i * 0.37) % 1).interpolate({ inputRange: [0, 0.5, 1], outputRange: [0.3, 1, 0.3] }) },
    ],
  });
  const bars = (from: number) =>
    [0, 1, 2, 3].map((i) => (
      <Animated.View key={from + i} style={[styles.bar, { backgroundColor: c.accent }, bar(from + i)]} />
    ));
  return (
    <View style={styles.row}>
      {bars(0)}
      <View style={[styles.mic, { backgroundColor: c.accent }]}>
        <Icon name="mic" color={c.onAccent} size={28} />
      </View>
      {bars(4)}
    </View>
  );
}

function Code({ c, still }: Drawn) {
  const t = useLoop(2400, still, 0.5);
  const close = { transform: [{ scale: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [1.14, 1, 1.14] }) }] };
  const sweep = {
    transform: [{ translateY: t.interpolate({ inputRange: [0, 0.5, 1], outputRange: [-46, 46, -46] }) }],
  };
  const corner = (at: object) => <View style={[styles.corner, { borderColor: c.accent }, at]} />;
  return (
    <View style={styles.code}>
      <QR text="https://tinfoilkit.com" size={110} />
      <Animated.View style={[styles.frame, close]}>
        {corner(styles.topLeft)}
        {corner(styles.topRight)}
        {corner(styles.bottomLeft)}
        {corner(styles.bottomRight)}
      </Animated.View>
      <Animated.View style={[styles.sweep, { backgroundColor: c.accent }, sweep]} />
    </View>
  );
}

function Wifi({ c, still }: Drawn) {
  const t = useLoop(1800, still, 0.5);
  const bead = (i: number) => {
    const p = later(t, i / 3);
    return {
      opacity: p.interpolate({ inputRange: [0, 0.2, 0.8, 1], outputRange: [0, 1, 1, 0] }),
      transform: [{ translateX: p.interpolate({ inputRange: [0, 1], outputRange: [-40, 40] }) }],
    };
  };
  return (
    <View style={styles.row}>
      <Phone c={c} icon="book" />
      <View style={styles.between}>
        <Icon name="wifi" color={c.mute} size={22} />
        <View style={styles.beads}>
          {[0, 1, 2].map((i) => (
            <Animated.View key={i} style={[styles.bead, { backgroundColor: c.accent }, bead(i)]} />
          ))}
        </View>
      </View>
      <Phone c={c} icon="download" />
    </View>
  );
}

function Turns({ c, still }: Drawn) {
  const t = useLoop(3000, still, 0.5);
  const shown = t.interpolate({ inputRange: [0, 0.15, 0.85, 1], outputRange: [0, 1, 1, 0] });
  const rise = {
    opacity: shown,
    transform: [{ translateY: shown.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) }],
  };
  return (
    <View style={[styles.locked, { borderColor: c.mute }]}>
      <Text style={styles.clock}>9:41</Text>
      <Animated.View style={[styles.note, { backgroundColor: c.cell }, rise]}>
        <View style={[styles.turn, { backgroundColor: c.accent }]}>
          <Icon name="right" color={c.onAccent} size={16} />
        </View>
        <View style={styles.lines}>
          <View style={[styles.line, { width: 44, backgroundColor: c.ink }]} />
          <View style={[styles.line, { width: 56, backgroundColor: c.line }]} />
        </View>
      </Animated.View>
    </View>
  );
}

function Phone({ c, icon }: { c: Colors; icon: keyof typeof icons }) {
  return (
    <View style={[styles.phone, { borderColor: c.mute, backgroundColor: c.cell }]}>
      <View style={[styles.speaker, { backgroundColor: c.mute }]} />
      <Icon name={icon} color={c.accent} size={22} />
    </View>
  );
}

const CARD = Platform.OS === "android" ? 28 : 32;

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: "flex-end", paddingHorizontal: space.s, backgroundColor: "#00000066" },
  middle: { justifyContent: "center", alignItems: "center" },
  card: { borderRadius: CARD, borderCurve: "continuous", padding: space.xl },
  wide: { width: "100%", maxWidth: 420 },
  title: { fontSize: 22, fontWeight: "700", textAlign: "center", marginTop: space.l },
  text: { fontSize: 16, lineHeight: 22, textAlign: "center", marginTop: space.s },
  buttons: { marginTop: space.xl, gap: space.s },
  stage: {
    height: 168,
    borderRadius: CARD - space.m,
    borderCurve: "continuous",
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
  },
  road: { position: "absolute", borderRadius: 6 },
  across: { width: 520, height: 12, top: 62, transform: [{ rotate: "-10deg" }] },
  down: { width: 12, height: 260, left: "60%", transform: [{ rotate: "16deg" }] },
  lane: { width: 520, height: 6, top: 118, transform: [{ rotate: "24deg" }] },
  park: { position: "absolute", width: 64, height: 40, borderRadius: 10, left: "14%", top: 18 },
  ring: { position: "absolute", width: 22, height: 22, borderRadius: 11 },
  dot: { width: 22, height: 22, borderRadius: 11, borderWidth: 3 },
  row: { flexDirection: "row", alignItems: "center", gap: 7 },
  bar: { width: 6, borderRadius: 3 },
  mic: {
    width: 64,
    height: 64,
    borderRadius: 32,
    alignItems: "center",
    justifyContent: "center",
    marginHorizontal: space.s,
  },
  code: { width: 132, height: 132, alignItems: "center", justifyContent: "center" },
  frame: { ...StyleSheet.absoluteFill },
  corner: { position: "absolute", width: 28, height: 28 },
  topLeft: { top: 0, left: 0, borderTopWidth: 4, borderLeftWidth: 4, borderTopLeftRadius: 10 },
  topRight: { top: 0, right: 0, borderTopWidth: 4, borderRightWidth: 4, borderTopRightRadius: 10 },
  bottomLeft: { bottom: 0, left: 0, borderBottomWidth: 4, borderLeftWidth: 4, borderBottomLeftRadius: 10 },
  bottomRight: { bottom: 0, right: 0, borderBottomWidth: 4, borderRightWidth: 4, borderBottomRightRadius: 10 },
  sweep: { position: "absolute", width: 112, height: 3, borderRadius: 2, opacity: 0.85 },
  between: { width: 96, alignItems: "center", gap: space.s },
  beads: { width: 96, height: 10, alignItems: "center", justifyContent: "center" },
  bead: { position: "absolute", width: 10, height: 10, borderRadius: 5 },
  phone: {
    width: 54,
    height: 94,
    borderRadius: 14,
    borderCurve: "continuous",
    borderWidth: 3,
    alignItems: "center",
    justifyContent: "center",
  },
  speaker: { position: "absolute", top: 7, width: 14, height: 3, borderRadius: 2 },
  // a phone's locked screen, its foot below the stage: black in light and dark alike, as a screen that's off is
  locked: {
    position: "absolute",
    top: 20,
    width: 124,
    height: 210,
    borderRadius: 22,
    borderCurve: "continuous",
    borderWidth: 3,
    alignItems: "center",
    backgroundColor: "#000000",
  },
  clock: { color: "#FFFFFF", fontSize: 28, fontWeight: "300", marginTop: 12 },
  note: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    width: 106,
    padding: space.s,
    marginTop: space.m,
    borderRadius: 12,
    borderCurve: "continuous",
  },
  turn: { width: 26, height: 26, borderRadius: 13, alignItems: "center", justifyContent: "center" },
  lines: { gap: 6 },
  line: { height: 6, borderRadius: 3 },
});
