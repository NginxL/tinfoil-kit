import { getDocumentAsync } from "expo-document-picker";
import { File, Paths } from "expo-file-system";
import { router } from "expo-router";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { DownloadBand, Group, NoInternet, PageEnd, Pill, Row, useOffline } from "@/components/group";
import { Hero, HeroBar, HeroButton, HeroNumbers, HeroText } from "@/components/hero";
import { Icon } from "@/components/icon";
import { addFile, describe, useAdding } from "@/kit/add";
import { MODEL } from "@/kit/catalog";
import { size } from "@/kit/format";
import { ESSENTIALS } from "@/kit/guide";
import { spaceLeft, tapper, useFakes } from "@/kit/qa";
import { useOverall } from "@/kit/status";
import { store, useKit, type State } from "@/kit/store";
import { wipeAll } from "@/kit/wipe";
import { column, space, useColors } from "@/theme";

// What a file in the app's own folder takes, or nothing when it isn't there
function bytes(...path: string[]): number {
  try {
    const f = new File(Paths.document, ...path);
    return f.exists ? (f.size ?? 0) : 0;
  } catch {
    return 0;
  }
}

// What the books, the map, its road data and the AI take on this phone
function taken(state: Pick<State, "items" | "map" | "roads">): { kit: number; ai: boolean } {
  let kit = 0;
  for (const it of Object.values(state.items)) if (it.status === "ready") kit += it.total;
  if (state.map) kit += bytes("maps", state.map.file);
  if (state.roads) kit += bytes("roads", state.roads.file);
  return { kit, ai: state.items[MODEL.id]?.status === "ready" };
}

function room(): { free: number; total: number } {
  try {
    return { free: spaceLeft() || 0, total: Paths.totalDiskSpace || 0 };
  } catch {
    return { free: 0, total: 0 };
  }
}

const openTesting = tapper(() => router.push("/settings/testing"));
const PHONE = Platform.OS === "ios" ? (Platform.isPad ? "On this iPad" : "On this iPhone") : "On this phone";

// At the top: whether the phone has what it needs for when the internet's down, what that takes and the room left,
// with the way to more. Seven taps in a row on its numbers open the testing menu; a tap shows nothing, as the menu is
// hidden. The room left changes outside React (downloads, other apps, the testing menu's full phone), so the card reads
// it again each time it draws, whenever the kit or the menu changes: the compiler would keep its first answer.
function PhoneCard() {
  "use no memo";
  const items = useKit((s) => s.items);
  const map = useKit((s) => s.map);
  const roads = useKit((s) => s.roads);
  useFakes();
  const going = useOverall();
  const { kit, ai } = taken({ items, map, roads });
  const { free, total } = room();
  const ready = ESSENTIALS.every((id) => items[id]?.status === "ready");
  const what = kit ? `${size(kit)} of ${ai ? "books, maps and the AI" : "books and maps"}` : "Nothing downloaded yet";
  const left = free ? `${size(free)} free` : ""; // nothing where the phone won't say
  const label = left ? `${what}, ${left}` : what;
  return (
    <Hero
      testID="phone-card"
      kicker={PHONE}
      icon="phone"
      title={ready ? "Ready for when the internet goes down" : going ? "Getting your phone ready" : "Not ready yet"}
      fit={!ready}
    >
      {ready || going ? null : <HeroText>Choose what to download while you have internet.</HeroText>}
      <Pressable testID="this-phone" accessibilityLabel={label} onPress={openTesting}>
        <HeroBar parts={total ? [kit / total, Math.max(0, total - free - kit) / total] : [0]} label={label} />
        <HeroNumbers left={what} right={left} />
      </Pressable>
      {ready || going ? (
        <HeroButton
          testID="add-more"
          title={ready ? "Add more" : "See downloads"}
          onPress={() => router.push("/downloads")}
        />
      ) : (
        <HeroButton testID="choose-downloads" title="Choose what to download" onPress={() => router.push("/guide")} />
      )}
    </Hero>
  );
}

const NEARBY = Platform.OS === "ios" ? "AirDrop" : "Quick Share";

function wipe() {
  Alert.alert(
    "Wipe all data?",
    "Every book, the map and every setting come off this phone, and the app starts over from the first slides.",
    [
      { text: "Cancel", style: "cancel" },
      { text: "Wipe", style: "destructive", onPress: wipeAll },
    ],
  );
}

// A book another phone sent, or one saved on this one, from the phone's own file picker
async function pick() {
  const got = await getDocumentAsync({ type: "*/*", copyToCacheDirectory: false }).catch(() => undefined);
  const file = got && !got.canceled ? got.assets[0] : undefined;
  const said = file && describe(await addFile(file.uri, file.name, file.size));
  if (said) Alert.alert(...said);
}

// Settings comes in two parts, each under a heading of its own: getting ready while there's internet, and what works
// when it's down, as on the first slides. With no internet, that part comes first.
function Chapter({ online, title, lede, testID }: { online: boolean; title: string; lede: string; testID: string }) {
  const c = useColors();
  return (
    <View testID={testID} style={styles.chapter}>
      <View style={styles.kick}>
        <Icon name={online ? "wifi" : "offline"} color={c.accent} size={13} />
        <Text style={[styles.kickText, { color: c.accent }]}>
          {online ? "Needs the internet" : "Works without the internet"}
        </Text>
      </View>
      <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
        {title}
      </Text>
      <Text style={[styles.lede, { color: c.mute }]}>{lede}</Text>
    </View>
  );
}

export function Settings() {
  const cellular = useKit((s) => s.cellular);
  const home = useKit((s) => s.home);
  const crashReports = useKit((s) => s.crashReports);
  const adding = useAdding();
  const offline = useOffline();
  const c = useColors();

  const prepare = (
    <>
      <Chapter
        online
        testID="chapter-online"
        title="While you have internet"
        lede={
          offline
            ? "There's no internet right now. Books you pick download once it's back."
            : "Big downloads wait for Wi-Fi unless you allow mobile data."
        }
      />
      <Group>
        <Row
          testID="settings-downloads"
          icon="download"
          title="Downloads"
          detail="Everything this phone can download"
          go
          onPress={() => router.push("/downloads")}
        />
      </Group>
      <Group footer="Mobile data can cost money.">
        <Row
          icon="cellular"
          title="Use mobile data"
          right={
            <Switch
              testID="cellular"
              value={cellular}
              onValueChange={(on) => store.setCellular(on)}
              trackColor={{ true: c.accent }}
            />
          }
        />
      </Group>
    </>
  );

  const down = (
    <>
      <Chapter
        online={false}
        testID="chapter-offline"
        title="When it's down"
        lede={`Copy books and the map from a Tinfoil Kit or a phone nearby, over the Wi-Fi or with ${NEARBY}, or share this phone's.`}
      />
      <Group>
        <Row
          testID="kit-at-home"
          icon={home?.phone ? "phone" : "drive"}
          title={home ? home.name : "Copy from a kit or phone"}
          detail={home ? (home.phone ? "Copy its books and map" : "Copy its books and map, or open it") : undefined}
          go
          onPress={() => router.push("/settings/home")}
        />
        <Row
          testID="share-phone"
          icon="wifi"
          title="Share with a phone"
          detail="Let another phone copy this one's books and map"
          go
          onPress={() => router.push("/settings/share")}
        />
        <Row
          testID="add-file"
          icon="file"
          title={adding ? "Adding a book" : "Add a book from a file"}
          detail={
            adding?.name ??
            (Platform.OS === "ios"
              ? "One sent with AirDrop, or saved in Files"
              : "One sent with Quick Share, or saved in Downloads")
          }
          right={adding ? <Pill text={`${adding.percent}%`} /> : undefined}
          go={!adding}
          onPress={adding ? undefined : pick}
        />
      </Group>
    </>
  );

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      <NoInternet />
      <DownloadBand />
      <PhoneCard />
      <Group>
        {offline ? null : (
          <Row
            testID="support"
            icon="heart"
            title="Support Tinfoil Kit"
            detail="Leave a tip if it's helped you"
            go
            onPress={() => router.push("/support")}
          />
        )}
        <Row
          testID="supporters"
          icon="people"
          title="Supporters"
          detail="Everyone who backed Tinfoil Kit early"
          go
          onPress={() => router.push("/supporters")}
        />
        <Row
          testID="feedback"
          icon="feedback"
          title="Send feedback"
          detail="Say what works and what doesn't"
          go
          onPress={() => router.push("/settings/feedback")}
        />
      </Group>
      {offline ? down : prepare}
      {offline ? prepare : down}
      <Group>
        <Row
          testID="terms"
          icon="document"
          title="Terms and privacy"
          detail="Not medical advice, and what the app sends"
          go
          onPress={() => router.push("/settings/terms")}
        />
      </Group>
      <Group footer="When something goes wrong, the app sends what happened, its version and the phone's model and system: nothing that says who you are or where.">
        <Row
          icon="bug"
          title="Send crash reports"
          right={
            <Switch
              testID="crash-reports"
              value={crashReports !== false}
              onValueChange={(on) => store.setCrashReports(on)}
              trackColor={{ true: c.accent }}
            />
          }
        />
      </Group>
      <Group footer="Takes every book, the map and your settings off this phone.">
        <Row testID="wipe-all" title="Wipe all data" danger onPress={wipe} />
      </Group>
      <PageEnd />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.s, paddingBottom: space.xl },
  chapter: { marginHorizontal: space.l * 2, marginTop: space.s, marginBottom: space.m },
  kick: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: space.xs },
  kickText: { fontSize: 13, fontWeight: "600" },
  title: Platform.select({ android: { fontSize: 22 }, default: { fontSize: 22, fontWeight: "700" } }),
  lede: { fontSize: 15, lineHeight: 20, marginTop: space.xs },
});
