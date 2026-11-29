import { useEffect, useState } from "react";
import { Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Group, NoInternet, Row, useOffline } from "@/components/group";
import { give, prices, useJar, type Given } from "@/kit/tips";
import { column, space, useColors, useStill, type Colors } from "@/theme";

const STORE = Platform.OS === "ios" ? "Apple" : "Google Play";
const SIZE = 88;
const BRIM = "50.5% 48.1%"; // the middle of the hat's brim, as in the opening (splash.tsx)

// The globe from the opening, which tips its tinfoil hat when a tip goes through
function Mark({ tipped }: { tipped: boolean }) {
  const still = useStill();
  const [tip] = useState(() => new Animated.Value(0));
  useEffect(() => {
    if (!tipped || still) return;
    const run = Animated.sequence([
      Animated.timing(tip, { toValue: 1, duration: 260, easing: Easing.out(Easing.cubic), useNativeDriver: true }),
      Animated.delay(160),
      Animated.spring(tip, { toValue: 0, stiffness: 360, damping: 16, useNativeDriver: true }),
    ]);
    run.start();
    return () => run.stop();
  }, [tipped, still, tip]);
  return (
    <View style={styles.mark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={require("../../assets/splash-globe.png")} style={styles.layer} />
      <Animated.Image
        source={require("../../assets/splash-hat.png")}
        style={[
          styles.layer,
          {
            transformOrigin: BRIM,
            transform: [
              { translateY: tip.interpolate({ inputRange: [0, 1], outputRange: [0, -11] }) },
              { rotate: tip.interpolate({ inputRange: [0, 1], outputRange: ["0deg", "-16deg"] }) },
            ],
          },
        ]}
      />
    </View>
  );
}

// As the stores show a price: orange on a gray capsule
function Price({ text, c }: { text: string; c: Colors }) {
  return (
    <View style={[styles.price, { backgroundColor: c.fill }]}>
      <Text style={[styles.priceText, { color: c.accent }]}>{text}</Text>
    </View>
  );
}

const SAY: Record<Given | "failed", [string, string] | undefined> = {
  done: ["Thank you!", "Your tip keeps Tinfoil Kit free for everyone."],
  pending: ["Thank you!", "Your tip goes through once it's approved."],
  failed: ["Tinfoil Kit is free", "That tip didn't go through. Try again in a moment."],
  cancelled: undefined,
};

// Support Tinfoil Kit: three tips, in the words of this phone's version, each through the store's own sheet
export function Support() {
  const c = useColors();
  const offline = useOffline();
  const { ids, tiers } = useJar();
  const [shown, setShown] = useState<string[] | null>(); // the prices; null: the store can't offer them
  const [busy, setBusy] = useState<string>();
  const [given, setGiven] = useState<Given | "failed">();

  const wanted = ids.join(" ");
  useEffect(() => {
    if (offline) return;
    let gone = false;
    prices(wanted.split(" ")).then(
      (p) => !gone && setShown(p ?? null),
      () => !gone && setShown(null),
    );
    return () => {
      gone = true;
    };
  }, [wanted, offline]);

  async function tip(id: string) {
    setBusy(id);
    try {
      const got = await give(id);
      if (got !== "cancelled") setGiven(got);
    } catch {
      setGiven("failed");
    } finally {
      setBusy(undefined);
    }
  }

  const [title, lede] = (given && SAY[given]) || [
    "Tinfoil Kit is free",
    "No ads, no accounts, nothing to unlock. If it's helped you, a tip keeps it going.",
  ];

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      <NoInternet />
      <View style={styles.top}>
        <Mark tipped={given === "done" || given === "pending"} />
        <Text testID="support-title" accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
          {title}
        </Text>
        <Text style={[styles.lede, { color: c.mute }]}>{lede}</Text>
      </View>
      <Group
        label="Leave a tip"
        footer={`Tips go through ${STORE}, which takes the payment, so Tinfoil Kit never sees your name or card. They unlock nothing: everything stays free for everyone.`}
      >
        {offline ? (
          <Row title="Tips need the internet." />
        ) : shown === null ? (
          <Row testID="tips-unavailable" title="Tips can't be reached right now. Try again later." />
        ) : (
          tiers.map((t, i) => {
            const id = ids[i];
            const price = shown?.[i];
            return (
              <Pressable
                key={id}
                testID={`tip-${i + 1}`}
                accessibilityRole="button"
                accessibilityLabel={`${t.title}, ${price ?? "loading"}. ${t.line}`}
                accessibilityState={{ disabled: !price || !!busy, busy: busy === id }}
                disabled={!price || !!busy}
                onPress={() => tip(id)}
                android_ripple={{ color: c.pressed }}
                style={({ pressed }) => [
                  styles.tier,
                  pressed && Platform.OS !== "android" && { backgroundColor: c.pressed },
                ]}
              >
                <View style={styles.words}>
                  <Text style={[styles.tierTitle, { color: c.ink }]}>{t.title}</Text>
                  <Text style={[styles.tierLine, { color: c.mute }]}>{t.line}</Text>
                </View>
                <Price text={busy === id ? "…" : (price ?? "…")} c={c} />
              </Pressable>
            );
          })
        )}
      </Group>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.s, paddingBottom: space.xl },
  top: { alignItems: "center", marginHorizontal: space.xl, marginBottom: space.xl },
  mark: { width: SIZE, height: SIZE, marginTop: space.s, marginBottom: space.m },
  layer: { position: "absolute", width: SIZE, height: SIZE },
  title: { fontSize: 26, fontWeight: Platform.OS === "android" ? "400" : "700", textAlign: "center" },
  lede: { fontSize: 16, lineHeight: 22, marginTop: space.s, textAlign: "center" },
  tier: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    paddingHorizontal: space.l,
    paddingVertical: space.m,
  },
  words: { flex: 1 },
  tierTitle: { fontSize: Platform.OS === "android" ? 16 : 17, fontWeight: "600" },
  tierLine: { fontSize: Platform.OS === "android" ? 14 : 15, lineHeight: 20, marginTop: 2 },
  price: { borderRadius: 999, paddingHorizontal: space.l, paddingVertical: 6, minWidth: 72 },
  priceText: { fontSize: 15, fontWeight: "700", textAlign: "center", fontVariant: ["tabular-nums"] },
});
