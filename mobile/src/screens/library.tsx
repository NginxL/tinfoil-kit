import { NetworkStateType, useNetworkState } from "expo-network";
import { router } from "expo-router";
import { shareAsync } from "expo-sharing";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View, type AlertButton } from "react-native";

import { useMetered } from "../../modules/kit-files";
import { Button } from "@/components/button";
import { Card, Kicker, Label, NoInternet, useOffline } from "@/components/group";
import { Icon } from "@/components/icon";
import { Progress } from "@/components/progress";
import { bytesOf, catalog, starter } from "@/kit/catalog";
import { libraryPath, removeBook } from "@/kit/downloads";
import { size } from "@/kit/format";
import { percent, statusLine, timeLeft } from "@/kit/status";
import { store, useKit, type Item } from "@/kit/store";
import { mono, page, radius, space, useColors } from "@/theme";

const byId = new Map(catalog.map((b) => [b.id, b]));

const SEND = Platform.OS === "ios" ? "Send with AirDrop" : "Send with Quick Share";

// The book's file, to another phone nearby, which adds it in Settings
function send(title: string, file: string) {
  shareAsync(encodeURI(`file://${libraryPath()}/${file}`), {
    dialogTitle: `Send ${title}`,
    ...(Platform.OS === "android" && { mimeType: "application/octet-stream" }),
  }).catch(() => Alert.alert(`${title} couldn't be sent`, "Share this phone's books over the Wi-Fi in Settings."));
}

function remove(id: string, title: string, it: Item) {
  Alert.alert(
    `Remove ${title}?`,
    `It comes off this phone, freeing ${size(it.total)}. You can get it again in Settings.`,
    [
      { text: "Cancel", style: "cancel" },
      { text: "Remove", style: "destructive", onPress: () => removeBook(id) },
    ],
  );
}

// Touch and hold: a book goes to another phone or comes off this one, or stops downloading
function offer(id: string, it: Item) {
  const title = byId.get(id)!.title;
  if (it.status === "ready" && it.file) {
    const file = it.file;
    const buttons: AlertButton[] = [
      { text: SEND, onPress: () => send(title, file) },
      { text: "Remove from this phone", style: "destructive", onPress: () => remove(id, title, it) },
      { text: "Cancel", style: "cancel" },
    ];
    // On Android the last of three buttons is the main one, at the right, and the first sits apart at the left
    Alert.alert(title, `${size(it.total)} on this phone.`, Platform.OS === "android" ? buttons.reverse() : buttons);
  } else if (it.status === "ready") remove(id, title, it);
  else
    Alert.alert(`Stop downloading ${title}?`, "What has downloaded so far is deleted.", [
      { text: "Keep downloading", style: "cancel" },
      { text: "Stop", style: "destructive", onPress: () => removeBook(id) },
    ]);
}

// After the first slides, while there are no books: a small kit to start with. Orange, as on the slide about getting
// ready while there's internet.
function TryIt() {
  const c = useColors();
  const titles = starter.map((b) => b.title);
  return (
    <View testID="try-it" style={[styles.tryIt, page(c), { backgroundColor: c.cell }]}>
      <View style={[styles.tryItTop, { backgroundColor: c.accent, borderBottomColor: c.edge }]}>
        <Icon name="wifi" color={c.onAccent} size={14} />
        <Text style={[styles.tryItKick, { color: c.onAccent }]}>While you have internet</Text>
      </View>
      <View style={styles.tryItBody}>
        <Text style={[styles.tryItTitle, { color: c.ink }]}>Start with the try-it kit</Text>
        <Text style={[styles.tryItText, { color: c.mute }]}>
          {`${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}: ${size(bytesOf(starter))}, over Wi-Fi. `}
          Choose more in Settings whenever you like.
        </Text>
        <View style={styles.tryItActions}>
          <Button
            testID="get-try-it"
            title="Get the try-it kit"
            onPress={() => starter.forEach((b) => store.queue(b.id))}
          />
          <Button testID="not-now" plain title="Not now" onPress={() => store.skipTryIt()} />
        </View>
      </View>
    </View>
  );
}

// The books on this phone and the ones on their way, each a page of the manual
export function Library() {
  const { items, cellular, noTryIt } = useKit();
  const c = useColors();
  const offline = useOffline();
  const net = useNetworkState().type;
  const metered = useMetered(); // a phone's hotspot, which books wait out like mobile data
  const onWifi = !metered && (net === NetworkStateType.WIFI || net === NetworkStateType.ETHERNET);
  const mine = Object.entries(items).filter(([id]) => byId.has(id));
  const getting = mine.filter(([, it]) => it.status !== "ready");
  const ready = mine.filter(([, it]) => it.status === "ready");
  const waiting = !onWifi && !cellular;

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
      <NoInternet />
      <Pressable
        accessibilityRole="search"
        onPress={() => router.navigate("/ask")}
        style={[styles.search, { borderColor: c.edge, backgroundColor: c.cell }]}
      >
        <Icon name="search" color={c.mute} size={16} />
        <Text style={[styles.searchText, { color: c.mute }]}>Search everything offline</Text>
      </Pressable>
      {mine.length === 0 && !noTryIt ? <TryIt /> : null}
      {getting.map(([id, it]) => {
        const paused = offline && it.status !== "failed" && it.status !== "checking"; // until the internet's back
        return (
          <Card
            key={id}
            testID={`getting-${id}`}
            onPress={it.status === "failed" ? () => store.retry(id) : undefined}
            onLongPress={() => offer(id, it)}
          >
            <Kicker text={it.status === "failed" ? "Stopped" : paused ? "Paused" : "Downloading"} night={paused} />
            <Text style={[styles.title, { color: c.ink }]}>{byId.get(id)!.title}</Text>
            <Text style={[styles.detail, { color: c.mute }]}>
              {statusLine(it, onWifi, cellular, timeLeft(id, it.received, it.total), offline)}
            </Text>
            {it.status === "failed" ? null : (
              <Progress
                value={it.status === "downloading" && it.total && it.received ? percent(it) : undefined}
                moving={!waiting && it.status !== "queued"}
                paused={paused}
              />
            )}
          </Card>
        );
      })}
      {ready.length > 0 ? <Label text="On this phone" /> : null}
      {ready.map(([id, it]) => (
        <Card
          key={id}
          testID={`ready-${id}`}
          onPress={() => router.push({ pathname: "/book/[id]", params: { id } })}
          onLongPress={() => offer(id, it)}
        >
          <Text style={[styles.title, { color: c.ink }]}>{byId.get(id)!.title}</Text>
          <Text style={[styles.detail, { color: c.mute }]}>{statusLine(it, onWifi, cellular)}</Text>
        </Card>
      ))}
      {mine.length === 0 && noTryIt ? (
        <Card>
          <Text style={[styles.title, { color: c.ink }]}>Nothing yet</Text>
          <Text style={[styles.detail, { color: c.mute }]}>
            Books you get in Settings show up here, ready without the internet.
          </Text>
        </Card>
      ) : null}
      {ready.length > 0 ? (
        <Text style={[styles.footer, { color: c.mute }]}>
          Touch and hold a book to send it to another phone or remove it.
        </Text>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.xl },
  search: {
    borderWidth: 1.5,
    borderRadius: radius.cell,
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.m,
    paddingVertical: 10,
    marginBottom: space.l,
    marginRight: 3,
  },
  searchText: { fontSize: 15 },
  title: { fontSize: 17, fontWeight: "700" },
  detail: { fontSize: 14, marginTop: 3 },
  footer: { fontSize: 13, lineHeight: 18, marginTop: space.s, marginHorizontal: space.xs },
  tryIt: { marginBottom: space.l, marginRight: 3 },
  tryItTop: {
    borderTopLeftRadius: radius.cell - 1.5, // inside the card's outline, which doesn't clip, as that would cut its shadow
    borderTopRightRadius: radius.cell - 1.5,
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    paddingHorizontal: space.m + 2,
    paddingVertical: space.s,
    borderBottomWidth: 1.5,
  },
  tryItKick: { fontFamily: mono, fontSize: 12, letterSpacing: 0.5 },
  tryItBody: { padding: space.m + 2 },
  tryItTitle: { fontSize: 22, fontWeight: "800", letterSpacing: -0.3 },
  tryItText: { fontSize: 15, lineHeight: 21, marginTop: space.s },
  tryItActions: { marginTop: space.l, gap: space.xs },
});
