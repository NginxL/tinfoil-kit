import { getDocumentAsync } from "expo-document-picker";
import { Paths } from "expo-file-system";
import { router } from "expo-router";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Switch, Text, View } from "react-native";

import { Group, NoInternet, Pill, Row, useOffline } from "@/components/group";
import { Icon } from "@/components/icon";
import { addFile, describe, useAdding } from "@/kit/add";
import { catalog, groups } from "@/kit/catalog";
import { size } from "@/kit/format";
import { spaceLeft, tapper, useFakes } from "@/kit/qa";
import { store, useKit } from "@/kit/store";
import { wipeAll } from "@/kit/wipe";
import { mono, page, space, useColors } from "@/theme";

function freeSpace(): string {
  try {
    return `${size(spaceLeft())} free of ${size(Paths.totalDiskSpace)}`;
  } catch {
    return "";
  }
}

// The room left changes outside React (downloads, other apps, the testing menu's full phone), so this row reads it
// again each time it draws, whenever the kit or the menu changes. The compiler would keep its first answer.
function ThisPhone() {
  "use no memo";
  useKit();
  useFakes();
  return <Row icon="phone" title="This phone" detail={freeSpace()} />;
}

const openTesting = tapper(() => router.push("/settings/testing"));

const NEARBY = Platform.OS === "ios" ? "AirDrop" : "Quick Share";

// A book another phone sent, or one saved on this one, from the phone's own file picker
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

async function pick() {
  const got = await getDocumentAsync({ type: "*/*", copyToCacheDirectory: false }).catch(() => undefined);
  const file = got && !got.canceled ? got.assets[0] : undefined;
  const said = file && describe(await addFile(file.uri, file.name, file.size));
  if (said) Alert.alert(...said);
}

// Settings comes in two parts, each headed like a chapter of the manual: getting ready while there's internet, in
// orange, and what works when it's down, in ink, as on the first slides. With no internet, that part comes first.
function Chapter({ online, title, lede, testID }: { online: boolean; title: string; lede: string; testID: string }) {
  const c = useColors();
  const on = online ? c.onAccent : c.onNight;
  return (
    <View testID={testID} style={[styles.chapter, page(c), { backgroundColor: online ? c.accent : c.night }]}>
      <View style={styles.kick}>
        <Icon name={online ? "wifi" : "offline"} color={on} size={14} />
        <Text style={[styles.kickText, { color: on }]}>
          {online ? "Needs the internet" : "Works without the internet"}
        </Text>
      </View>
      <Text style={[styles.title, { color: on }]}>{title}</Text>
      <Text style={[styles.lede, { color: online ? c.onAccent : c.nightMute }]}>{lede}</Text>
    </View>
  );
}

export function Settings() {
  const { items, cellular, home } = useKit();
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
            : "Get books for this phone. Big ones wait for Wi-Fi unless you allow mobile data."
        }
      />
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
      {groups.map((g) => (
        <Group key={g} label={g}>
          {catalog
            .filter((b) => b.group === g)
            .map((b) => {
              const have = items[b.id];
              return (
                <Row
                  key={b.id}
                  testID={`book-${b.id}`}
                  title={b.title}
                  detail={b.bytes ? `${b.why} ${size(b.bytes)}.` : b.why}
                  right={
                    have ? (
                      <Icon name={have.status === "ready" ? "ready" : "download"} color={c.mute} size={22} />
                    ) : (
                      <Pressable
                        testID={`get-${b.id}`}
                        accessibilityRole="button"
                        accessibilityLabel={`Get ${b.title}`}
                        hitSlop={12}
                        onPress={() => store.queue(b.id)}
                        style={styles.add}
                      >
                        <Icon name="add" color={c.accent} size={24} />
                      </Pressable>
                    )
                  }
                />
              );
            })}
        </Group>
      ))}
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
          right={<Icon name="forward" color={c.mute} />}
          onPress={() => router.push("/settings/home")}
        />
        <Row
          testID="share-phone"
          icon="wifi"
          title="Share with a phone"
          detail="Let another phone copy this one's books and map"
          right={<Icon name="forward" color={c.mute} />}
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
          right={adding ? <Pill text={`${adding.percent}%`} /> : <Icon name="forward" color={c.mute} />}
          onPress={adding ? undefined : pick}
        />
      </Group>
    </>
  );

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic">
      <View style={styles.band}>
        <NoInternet />
      </View>
      <Group>
        {/* Seven taps in a row open the testing menu. A tap shows nothing, as the menu is hidden. */}
        <Pressable testID="this-phone" onPress={openTesting}>
          <ThisPhone />
        </Pressable>
      </Group>
      {offline ? down : prepare}
      {offline ? prepare : down}
      {offline ? null : (
        <Group>
          <Row
            testID="support"
            icon="heart"
            title="Support Tinfoil Kit"
            detail="Leave a tip if it's helped you"
            right={<Icon name="forward" color={c.mute} />}
            onPress={() => router.push("/support")}
          />
        </Group>
      )}
      <Group footer="Takes every book, the map and your settings off this phone.">
        <Row testID="wipe-all" title="Wipe all data" danger onPress={wipe} />
      </Group>
      <View style={styles.end} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  add: { padding: 2 },
  end: { height: 24 },
  band: { paddingHorizontal: space.l },
  chapter: { marginLeft: space.l, marginRight: space.l + 3, marginBottom: space.l, padding: space.l },
  kick: { flexDirection: "row", alignItems: "center", gap: space.s, marginBottom: space.s },
  kickText: { fontFamily: mono, fontSize: 12, letterSpacing: 0.5 },
  title: { fontSize: 22, fontWeight: "800", letterSpacing: -0.3 },
  lede: { fontSize: 15, lineHeight: 21, fontWeight: "500", marginTop: space.xs },
});
