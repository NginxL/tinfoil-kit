import { NetworkStateType, useNetworkState } from "expo-network";
import { router } from "expo-router";
import { shareAsync } from "expo-sharing";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, type AlertButton } from "react-native";

import { useMetered } from "../../modules/kit-files";
import { Card, Kicker, Label } from "@/components/group";
import { Icon } from "@/components/icon";
import { Progress } from "@/components/progress";
import { catalog } from "@/kit/catalog";
import { libraryPath, removeBook } from "@/kit/downloads";
import { size } from "@/kit/format";
import { percent, statusLine, timeLeft } from "@/kit/status";
import { store, useKit, type Item } from "@/kit/store";
import { radius, space, useColors } from "@/theme";

const byId = new Map(catalog.map((b) => [b.id, b]));

const SEND = Platform.OS === "ios" ? "Send with AirDrop" : "Send with Quick Share";

// The book's file, to another phone nearby, which adds it in Get more
function send(title: string, file: string) {
  shareAsync(encodeURI(`file://${libraryPath()}/${file}`), {
    dialogTitle: `Send ${title}`,
    ...(Platform.OS === "android" && { mimeType: "application/octet-stream" }),
  }).catch(() => Alert.alert(`${title} couldn't be sent`, "Share this phone's books over the Wi-Fi in Get more."));
}

function remove(id: string, title: string, it: Item) {
  Alert.alert(
    `Remove ${title}?`,
    `It comes off this phone, freeing ${size(it.total)}. You can get it again in Get more.`,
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

// The books on this phone and the ones on their way, each a page of the manual
export function Library() {
  const { items, cellular } = useKit();
  const c = useColors();
  const net = useNetworkState().type;
  const metered = useMetered(); // a phone's hotspot, which books wait out like mobile data
  const onWifi = !metered && (net === NetworkStateType.WIFI || net === NetworkStateType.ETHERNET);
  const mine = Object.entries(items).filter(([id]) => byId.has(id));
  const getting = mine.filter(([, it]) => it.status !== "ready");
  const ready = mine.filter(([, it]) => it.status === "ready");
  const waiting = !onWifi && !cellular;

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={styles.page}>
      <Pressable
        accessibilityRole="search"
        onPress={() => router.navigate("/ask")}
        style={[styles.search, { borderColor: c.edge, backgroundColor: c.cell }]}
      >
        <Icon name="search" color={c.mute} size={16} />
        <Text style={[styles.searchText, { color: c.mute }]}>Search everything offline</Text>
      </Pressable>
      {getting.map(([id, it]) => (
        <Card
          key={id}
          testID={`getting-${id}`}
          onPress={it.status === "failed" ? () => store.retry(id) : undefined}
          onLongPress={() => offer(id, it)}
        >
          <Kicker text={it.status === "failed" ? "Stopped" : "Downloading"} />
          <Text style={[styles.title, { color: c.ink }]}>{byId.get(id)!.title}</Text>
          <Text style={[styles.detail, { color: c.mute }]}>
            {statusLine(it, onWifi, cellular, timeLeft(id, it.received, it.total))}
          </Text>
          {it.status === "failed" ? null : (
            <Progress
              value={it.status === "downloading" && it.total && it.received ? percent(it) : undefined}
              moving={!waiting && it.status !== "queued"}
            />
          )}
        </Card>
      ))}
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
      {mine.length === 0 ? (
        <Card>
          <Text style={[styles.title, { color: c.ink }]}>Nothing yet</Text>
          <Text style={[styles.detail, { color: c.mute }]}>
            Books you get in Get more show up here, ready without the internet.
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
});
