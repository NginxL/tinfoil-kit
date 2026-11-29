import { router } from "expo-router";
import { useEffect, useState } from "react";
import { Alert, Animated, Easing, Image, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Group, NoInternet, Row, useOffline } from "@/components/group";
import { back, filling, findBacker, inCohort, mine, open, supporters } from "@/kit/backers";
import { useFakes } from "@/kit/qa";
import { store, useKit } from "@/kit/store";
import type { Supporter } from "@/kit/supporters";
import { give, prices, TIERS, useJar, type Given } from "@/kit/tips";
import { Spot } from "@/screens/supporters";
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

type Said = Given | "failed" | "backed";

const SAY: Record<Said, [string, string] | undefined> = {
  done: ["Thank you!", "Your tip keeps Tinfoil Kit free for everyone."],
  pending: ["Thank you!", "It goes through once it's approved."],
  backed: ["Thank you!", "You're a founding backer of Tinfoil Kit."],
  failed: ["Tinfoil Kit is free", "That didn't go through. Try again in a moment."],
  cancelled: undefined,
};

// What a spot would look like for whoever backs next: in the cohort still filling, on the day they back
function example(list: Supporter[]): Supporter {
  const cohort = filling(list);
  const n = cohort.from + inCohort(cohort, list).length;
  const today = new Date();
  const date = `${today.getFullYear()}-${today.getMonth() + 1}-${today.getDate()}`;
  return {
    n,
    name: "Your name",
    date,
    message: "A message of your own, for everyone who opens Tinfoil Kit.",
    avatar: require("../../assets/supporters/example.jpg"),
    key: "",
  };
}

// The founding backer's tier: what a spot gets, an example, the spots left and the store's price; once this phone has
// backed, where its spot stands
function Backing({ price, busy, onBack }: { price?: string; busy: boolean; onBack: () => void }) {
  const c = useColors();
  const { backer } = useKit();
  const list = supporters(useFakes());
  const spot = mine(list, backer?.key);
  if (backer)
    return (
      <View testID="backed" style={styles.backing}>
        <Text style={[styles.backingTitle, { color: c.ink }]}>
          {spot ? `You're backer No. ${spot.n}` : "You're a founding backer"}
        </Text>
        <Text style={[styles.backingText, { color: c.mute }]}>
          {spot
            ? "Your spot is on the Supporters page for good."
            : backer.sent
              ? "Your spot comes in a new version of the app, once a person has checked it."
              : "Tell us what to put on your spot: a name, an idea for your avatar and a message."}
        </Text>
        {spot ? <Spot s={spot} you /> : null}
        {backer.sent ? null : (
          <Button testID="your-spot" title="Finish your spot" onPress={() => router.push("/backer")} />
        )}
      </View>
    );
  const cohort = filling(list);
  const left = open(cohort, list);
  return (
    <View testID="backing" style={styles.backing}>
      <Text style={[styles.backingText, { color: c.mute }]}>
        Your name on the Supporters page, in the app for good, with an avatar made from your idea and a message of your
        own. The earlier you back, the bigger your spot.
      </Text>
      <Text style={[styles.example, { color: c.mute }]}>Example</Text>
      <View style={[styles.sample, { borderColor: c.line }]}>
        <Spot s={example(list)} testID="example-spot" />
      </View>
      <Text testID="spots-left" style={[styles.left, { color: c.ink }]}>
        {Number.isFinite(left)
          ? `${cohort.title}: ${left.toLocaleString()} ${left === 1 ? "spot" : "spots"} open`
          : "The first 1,000 spots are taken"}
      </Text>
      <Button
        testID="become-backer"
        title={price ? `Become a founding backer for ${price}` : "Become a founding backer"}
        busy={busy}
        dim={!price}
        onPress={price && !busy ? onBack : undefined}
      />
    </View>
  );
}

async function restore() {
  await findBacker(true);
  if (!store.get().backer)
    Alert.alert("Nothing to restore", "This Apple Account has no backer purchase for Tinfoil Kit.");
}

// Support Tinfoil Kit: two tips and the founding backer's tier, each through the store's own sheet
export function Support() {
  const c = useColors();
  const offline = useOffline();
  const { ids, backer } = useJar();
  const owned = useKit().backer;
  const [shown, setShown] = useState<string[] | null>(); // the prices; null: the store can't offer them
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<Said>();

  const wanted = [...ids, backer].join(" ");
  useEffect(() => {
    if (offline) return;
    let gone = false;
    prices(wanted.split(" ")).then(
      (p) => !gone && setShown(p ?? null),
      () => !gone && setShown(null),
    );
    findBacker(); // one someone approved since, or bought on another phone with the same account
    return () => {
      gone = true;
    };
  }, [wanted, offline]);

  async function buy(id: string) {
    setBusy(id);
    try {
      const got = id === backer ? await back(id) : await give(id);
      if (got === "done" && id === backer) {
        setSaid("backed");
        router.push("/backer");
      } else if (got !== "cancelled") setSaid(got);
    } catch {
      setSaid("failed");
    } finally {
      setBusy(undefined);
    }
  }

  const [title, lede] = (said && SAY[said]) || [
    "Tinfoil Kit is free",
    "No ads, no accounts, nothing to unlock. If it's helped you, a tip keeps it going.",
  ];

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      <NoInternet />
      <View style={styles.top}>
        <Mark tipped={said === "done" || said === "pending" || said === "backed"} />
        <Text testID="support-title" accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
          {title}
        </Text>
        <Text style={[styles.lede, { color: c.mute }]}>{lede}</Text>
      </View>
      <Group label="Leave a tip">
        {offline ? (
          <Row title="Tips need the internet." />
        ) : shown === null ? (
          <Row testID="tips-unavailable" title="Tips can't be reached right now. Try again later." />
        ) : (
          TIERS.map((t, i) => {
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
                onPress={() => buy(id)}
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
      <Group
        label="Become a founding backer"
        footer={`Tips and backing go through ${STORE}, which takes the payment, so Tinfoil Kit never sees your payment details. None of it unlocks anything: everything stays free for everyone.`}
      >
        {offline && !owned ? <Row title="Backing needs the internet." /> : null}
        {offline && !owned ? null : (
          <Backing price={shown?.[ids.length]} busy={busy === backer} onBack={() => buy(backer)} />
        )}
        <Row
          testID="see-supporters"
          icon="people"
          title="See the Supporters"
          go
          onPress={() => router.push("/supporters")}
        />
        {Platform.OS === "ios" && !owned && !offline ? (
          <Row testID="restore" title="Restore a backer purchase" onPress={restore} />
        ) : null}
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
  backing: { padding: space.l, gap: space.m },
  backingTitle: { fontSize: Platform.OS === "android" ? 18 : 17, fontWeight: "600" },
  backingText: { fontSize: Platform.OS === "android" ? 14 : 15, lineHeight: 20 },
  example: { fontSize: 13, fontWeight: "600", marginBottom: -space.s },
  sample: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  left: { fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
