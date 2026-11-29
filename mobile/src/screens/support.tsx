import { router } from "expo-router";
import { useEffect, useRef, useState } from "react";
import {
  Alert,
  Animated,
  Easing,
  Image,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type ScrollViewInstance,
} from "react-native";

import { Button } from "@/components/button";
import { Group, NoInternet, Row, Segments, useOffline } from "@/components/group";
import { Icon } from "@/components/icon";
import { back, filling, findBacker, inCohort, mine, open, supporters } from "@/kit/backers";
import { useFakes } from "@/kit/qa";
import { store, useKit } from "@/kit/store";
import type { Supporter } from "@/kit/supporters";
import { amountOf, give, prices, TIERS, useJar, yearlyTip, type Given, type Yearly } from "@/kit/tips";
import { Spot } from "@/screens/supporters";
import { column, space, useColors, useStill, type Colors } from "@/theme";

const STORE = Platform.OS === "ios" ? "Apple" : "Google Play";
const SHOP = Platform.OS === "ios" ? "the App Store" : "Google Play";
// Where a yearly tip is cancelled
const CANCEL =
  Platform.OS === "ios"
    ? "Settings, under your name, then Subscriptions"
    : "Google Play, under Payments and subscriptions";
// Apple's standard licence, which the App Store's yearly tips go by, and the app's privacy policy: Apple asks for links
// to both where a subscription is offered
const TERMS = "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/";
const PRIVACY = "https://tinfoilkit.com/privacy";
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

// As the stores show a price: orange on a gray capsule, tinted with a check for the yearly tip given now
const capsule = (c: Colors, mine?: boolean) => [styles.price, { backgroundColor: mine ? c.tint : c.fill }];

function Price({ text, mine, c }: { text: string; mine?: boolean; c: Colors }) {
  return (
    <>
      {mine ? <Icon name="ready" color={c.accent} size={14} /> : null}
      <Text style={[styles.priceText, { color: c.accent }]}>{text}</Text>
    </>
  );
}

// What a yearly tip is, as the stores ask it be said where it's offered
function YearlyTerms() {
  const c = useColors();
  const link = (title: string, url: string) => (
    <Text accessibilityRole="link" style={{ color: c.accent }} onPress={() => Linking.openURL(url).catch(() => {})}>
      {title}
    </Text>
  );
  return (
    <>
      {`Each amount renews every year at the same price until you cancel it, any time, in ${CANCEL}. `}
      {Platform.OS === "ios" ? (
        <>
          {link("Terms of use", TERMS)}
          {" · "}
        </>
      ) : null}
      {link("Privacy policy", PRIVACY)}
    </>
  );
}

// The store's own page for the yearly tip, where it's cancelled
function manage(id: string) {
  const url =
    Platform.OS === "ios"
      ? "https://apps.apple.com/account/subscriptions"
      : `https://play.google.com/store/account/subscriptions?sku=${id}&package=com.tinfoilkit.app`;
  Linking.openURL(url).catch(() => {});
}

type Said = Given | "failed" | "backed" | "yearly";

const SAY: Record<Said, [string, string] | undefined> = {
  done: ["Thank you!", "Your tip keeps Tinfoil Kit free for everyone."],
  yearly: ["Thank you!", "Every year, your tip keeps Tinfoil Kit free for everyone."],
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

type Again = { price: string; busy: boolean; onPress: () => void };

// The founding backer's tier: what a spot gets, an example, the spots left and the store's price; once this phone has
// backed, where its spot stands, and the same amount to give again, as a tip
function Backing({ price, busy, onBack, again }: { price?: string; busy: boolean; onBack: () => void; again?: Again }) {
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
        {again ? (
          <Button
            testID="give-again"
            tinted
            title={`Give ${again.price} again`}
            busy={again.busy}
            onPress={again.busy ? undefined : again.onPress}
          />
        ) : null}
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

// Support Tinfoil Kit: seven amounts, given once or every year, and the founding backer's tier, each through the
// store's own sheet
export function Support() {
  const c = useColors();
  const offline = useOffline();
  const { ids, yearly, backer } = useJar();
  const owned = useKit().backer;
  const [shown, setShown] = useState<string[] | null>(); // the prices once, then the backer's; null: none to offer
  const [shownYearly, setShownYearly] = useState<string[] | null>(); // null: the store has no yearly tips
  const [often, setOften] = useState<"once" | "yearly">("once");
  const [given, setGiven] = useState<Yearly>(); // the yearly tip given now
  const [busy, setBusy] = useState<string>();
  const [said, setSaid] = useState<Said>();
  const still = useStill();
  const page = useRef<ScrollViewInstance>(null);

  const wanted = [...ids, backer].join(" ");
  const wantedYearly = yearly.join(" ");
  useEffect(() => {
    if (offline) return;
    let gone = false;
    prices(wanted.split(" ")).then(
      (p) => !gone && setShown(p ?? null),
      () => !gone && setShown(null),
    );
    prices(wantedYearly.split(" ")).then(
      (p) => !gone && setShownYearly(p ?? null),
      () => !gone && setShownYearly(null),
    );
    yearlyTip().then((y) => !gone && setGiven(y));
    findBacker(); // one someone approved since, or bought on another phone with the same account
    return () => {
      gone = true;
    };
  }, [wanted, wantedYearly, offline]);

  async function buy(id: string) {
    setBusy(id);
    try {
      const got = id === backer ? await back(id) : await give(id);
      if (got === "cancelled") return;
      if (got === "done" && id === backer) {
        setSaid("backed");
        router.push("/backer");
      } else if (got === "done" && yearly.includes(id)) {
        setSaid("yearly");
        setGiven(await yearlyTip());
      } else setSaid(got);
    } catch {
      setSaid("failed");
    } finally {
      setBusy(undefined);
    }
    // What happened takes the title's place at the top, out of view after a tap further down
    page.current?.scrollTo({ y: 0, animated: !still });
  }

  // Restore purchases, on iPhone: the App Store is asked first, which can ask the person to sign in, and then the
  // backer's purchase and the yearly tip are read again. A tip given once unlocks nothing, so it isn't kept.
  async function restore() {
    const had = { backer: !!store.get().backer, yearly: !!given };
    setBusy("restore");
    try {
      await findBacker(true);
      const found = await yearlyTip();
      setGiven(found);
      if (found && !had.yearly) setOften("yearly");
      const backed = !!store.get().backer;
      if ((backed && !had.backer) || (found && !had.yearly)) return;
      const none = [!found && "yearly tip", !backed && "founding backer purchase"].filter(Boolean).join(" or ");
      Alert.alert("Nothing to restore", `This Apple Account has no ${none} for Tinfoil Kit.`);
    } finally {
      setBusy(undefined);
    }
  }

  const ready = !offline && shown !== null;
  const each = often === "yearly" && shownYearly ? "yearly" : "once";
  const list = each === "yearly" ? yearly : ids;
  const amounts = each === "yearly" ? shownYearly : shown?.slice(0, ids.length);
  const per = each === "yearly" ? " a year" : "";
  const now = each === "yearly" && given ? amountOf(given.id) : -1; // the amount given every year now
  // The backer's own amount again, as a tip, for a phone that backed in this version
  const backerPrice = shown?.[ids.length];
  const at = backerPrice && owned?.product === backer ? (shown?.slice(0, ids.length).indexOf(backerPrice) ?? -1) : -1;
  const again = at >= 0 ? { price: backerPrice!, busy: busy === ids[at], onPress: () => buy(ids[at]) } : undefined;

  // An amount, once or every year: off while the store's price is on its way, while anything is being bought, and for
  // the yearly tip given now
  const amount = (i: number) => {
    const id = list[i];
    const price = amounts?.[i];
    const mine = now === i;
    return {
      id,
      mine,
      label: `${price ? price + per : "loading"}${mine ? ", what you give now" : ""}`,
      text: busy === id ? "…" : price ? price + per : "…",
      off: !price || !!busy || mine,
    };
  };

  const [title, lede] = (said && SAY[said]) || [
    "Tinfoil Kit is free",
    "No ads, no accounts, nothing to unlock. If it's helped you, a tip keeps it going.",
  ];

  return (
    <ScrollView ref={page} contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      <NoInternet />
      <View style={styles.top}>
        <Mark tipped={said === "done" || said === "yearly" || said === "pending" || said === "backed"} />
        <Text testID="support-title" accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
          {title}
        </Text>
        <Text style={[styles.lede, { color: c.mute }]}>{lede}</Text>
      </View>
      <Group
        label="Leave a tip"
        footer={!ready ? undefined : each === "yearly" ? <YearlyTerms /> : "Give any amount as often as you like."}
      >
        {offline ? <Row title="Tips need the internet." /> : null}
        {!offline && shown === null ? (
          <Row testID="tips-unavailable" title="Tips can't be reached right now. Try again later." />
        ) : null}
        {ready && shownYearly ? (
          <View style={styles.often}>
            <Segments
              items={[
                { value: "once", label: "One time", testID: "give-once" },
                { value: "yearly", label: "Every year", testID: "give-yearly" },
              ]}
              value={each}
              onChange={setOften}
            />
          </View>
        ) : null}
        {ready && each === "yearly" && given ? (
          <Row
            testID="yearly-tip"
            title={`You give ${shownYearly?.[amountOf(given.id)] ?? "a tip"} a year`}
            detail={given.renews ? "Thank you! Pick another amount to change it." : "It won't renew."}
          />
        ) : null}
        {ready && each === "yearly" && given ? (
          <Row testID="manage-yearly" title={`Manage it in ${SHOP}`} go onPress={() => manage(given.id)} />
        ) : null}
        {ready
          ? TIERS.map((t, i) => {
              const a = amount(i);
              return (
                <Pressable
                  key={a.id}
                  testID={`tip-${i + 1}`}
                  accessibilityRole="button"
                  accessibilityLabel={`${t.title}, ${a.label}. ${t.line}`}
                  accessibilityState={{ disabled: a.off, busy: busy === a.id }}
                  disabled={a.off}
                  onPress={() => buy(a.id)}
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
                  <View style={capsule(c, a.mine)}>
                    <Price text={a.text} mine={a.mine} c={c} />
                  </View>
                </Pressable>
              );
            })
          : null}
        {ready ? (
          <View style={styles.tier}>
            <View style={styles.words}>
              <Text style={[styles.tierTitle, { color: c.ink }]}>Another amount</Text>
              <View style={styles.amounts}>
                {list.slice(TIERS.length).map((id, j) => {
                  const a = amount(TIERS.length + j);
                  return (
                    <Pressable
                      key={id}
                      testID={`tip-${TIERS.length + j + 1}`}
                      accessibilityRole="button"
                      accessibilityLabel={a.label}
                      accessibilityState={{ disabled: a.off, busy: busy === id }}
                      disabled={a.off}
                      onPress={() => buy(id)}
                      android_ripple={{ color: c.pressed }}
                      style={({ pressed }) => [
                        capsule(c, a.mine),
                        pressed && Platform.OS !== "android" && { backgroundColor: c.pressed },
                      ]}
                    >
                      <Price text={a.text} mine={a.mine} c={c} />
                    </Pressable>
                  );
                })}
              </View>
            </View>
          </View>
        ) : null}
      </Group>
      <Group
        label="Become a founding backer"
        footer={`Tips and backing go through ${STORE}, which takes the payment, so Tinfoil Kit never sees your payment details. None of it unlocks anything: everything stays free for everyone.`}
      >
        {offline && !owned ? <Row title="Backing needs the internet." /> : null}
        {offline && !owned ? null : (
          <Backing price={backerPrice} busy={busy === backer} onBack={() => buy(backer)} again={again} />
        )}
        <Row
          testID="see-supporters"
          icon="people"
          title="See the Supporters"
          go
          onPress={() => router.push("/supporters")}
        />
      </Group>
      {Platform.OS === "ios" && !offline && !(owned && given) ? (
        <Group>
          <Row testID="restore" title="Restore purchases" onPress={busy ? undefined : restore} />
        </Group>
      ) : null}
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
  price: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    borderRadius: 999,
    paddingHorizontal: space.l,
    paddingVertical: 6,
    minWidth: 72,
    overflow: "hidden", // a touch's ripple stays inside
  },
  amounts: { flexDirection: "row", flexWrap: "wrap", gap: space.s, marginTop: space.s },
  often: { paddingHorizontal: space.l, paddingVertical: space.m },
  priceText: { fontSize: 15, fontWeight: "700", textAlign: "center", fontVariant: ["tabular-nums"] },
  backing: { padding: space.l, gap: space.m },
  backingTitle: { fontSize: Platform.OS === "android" ? 18 : 17, fontWeight: "600" },
  backingText: { fontSize: Platform.OS === "android" ? 14 : 15, lineHeight: 20 },
  example: { fontSize: 13, fontWeight: "600", marginBottom: -space.s },
  sample: { borderRadius: 14, borderWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  left: { fontSize: 15, fontWeight: "600", fontVariant: ["tabular-nums"] },
});
