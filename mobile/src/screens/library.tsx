import { NetworkStateType, useNetworkState } from "expo-network";
import { router, Stack } from "expo-router";
import { shareAsync } from "expo-sharing";
import { Alert, Platform, Pressable, ScrollView, StyleSheet, Text, type AlertButton } from "react-native";

import { useMetered } from "../../modules/kit-files";
import { Button } from "@/components/button";
import { Card, Kicker, Label, NoInternet, Prep, useOffline } from "@/components/group";
import { Icon } from "@/components/icon";
import { Progress } from "@/components/progress";
import { bytesOf, catalog, starter } from "@/kit/catalog";
import { libraryPath, removeBook } from "@/kit/downloads";
import { size } from "@/kit/format";
import { percent, statusLine, timeLeft } from "@/kit/status";
import { store, useKit, type Item } from "@/kit/store";
import { useJar } from "@/kit/tips";
import { space, useColors } from "@/theme";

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

// Touch and hold: a book goes to another phone or comes off this one, or stops downloading. A copy that isn't the same
// as the original goes nowhere, and downloads again in its place.
function offer(id: string, it: Item) {
  const title = byId.get(id)!.title;
  if (it.status === "ready" && it.file) {
    const file = it.file;
    const differs = it.copy === "differs";
    const buttons: AlertButton[] = [
      differs
        ? {
            text: "Download it again",
            onPress: () => {
              removeBook(id);
              store.queue(id);
            },
          }
        : { text: SEND, onPress: () => send(title, file) },
      { text: "Remove from this phone", style: "destructive", onPress: () => remove(id, title, it) },
      { text: "Cancel", style: "cancel" },
    ];
    // On Android the last of three buttons is the main one, at the right, and the first sits apart at the left
    Alert.alert(
      title,
      differs
        ? "This copy isn't the same as the original, so it may have been changed on its way here. Download it again " +
            "to replace it with the original."
        : `${size(it.total)} on this phone.`,
      Platform.OS === "android" ? buttons.reverse() : buttons,
    );
  } else if (it.status === "ready") remove(id, title, it);
  else
    Alert.alert(`Stop downloading ${title}?`, "What has downloaded so far is deleted.", [
      { text: "Keep downloading", style: "cancel" },
      { text: "Stop", style: "destructive", onPress: () => removeBook(id) },
    ]);
}

// After the first slides, on Ask and here, while there are no books: a small kit to start with
export function TryIt() {
  const titles = starter.map((b) => b.title);
  return (
    <Prep
      testID="try-it"
      title="Start with the try-it kit"
      text={
        `${titles.slice(0, -1).join(", ")} and ${titles.at(-1)}: ${size(bytesOf(starter))}, over Wi-Fi. ` +
        "Choose more in Settings whenever you like."
      }
    >
      <Button
        testID="get-try-it"
        title="Get the try-it kit"
        onPress={() => starter.forEach((b) => store.queue(b.id))}
      />
      <Button testID="not-now" plain title="Not now" onPress={() => store.skipTryIt()} />
    </Prep>
  );
}

// Tips, at the end of the Library, when the website's switch says so (phone.json): once a book has helped, and never
// again after a tip or Not now
function TipCard() {
  return (
    <Prep
      testID="tip-card"
      title="Tinfoil Kit is free"
      text="No ads and no accounts. If it's helped you, a tip keeps it going."
      style={styles.tips}
    >
      <Button testID="leave-a-tip" title="Leave a tip" onPress={() => router.push("/support")} />
      <Button testID="no-tip" plain title="Not now" onPress={() => store.skipTipCard()} />
    </Prep>
  );
}

// The books on this phone and the ones on their way, each a page of the manual
export function Library() {
  const { items, cellular, noTryIt, tipped, noTipCard } = useKit();
  const jar = useJar();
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
      <Stack.Screen
        options={{
          headerRight: () => (
            // Search is Ask's: the button takes the person there, ready to type
            <Pressable
              testID="library-search"
              accessibilityRole="button"
              accessibilityLabel="Search your books"
              hitSlop={space.s}
              onPress={() => router.navigate({ pathname: "/", params: { type: "1" } })}
              style={styles.headerButton}
            >
              <Icon name="search" color={c.accent} size={22} />
            </Pressable>
          ),
        }}
      />
      <NoInternet />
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
          <Text style={[styles.detail, { color: it.copy === "differs" ? c.accentText : c.mute }]}>
            {statusLine(it, onWifi, cellular)}
          </Text>
        </Card>
      ))}
      {mine.length === 0 && noTryIt ? (
        <Prep title="Nothing yet" text="Books you get in Settings show up here, ready without the internet.">
          <Button testID="choose-books" title="Choose books" onPress={() => router.navigate("/settings")} />
        </Prep>
      ) : null}
      {ready.length > 0 ? (
        <Text style={[styles.footer, { color: c.mute }]}>
          Touch and hold a book to send it to another phone or remove it.
        </Text>
      ) : null}
      {jar.library && !offline && ready.length > 0 && !tipped && !noTipCard ? <TipCard /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.l, paddingTop: space.s, paddingBottom: space.xl },
  headerButton: { padding: space.xs },
  title: { fontSize: 17, fontWeight: "700" },
  detail: { fontSize: 14, marginTop: 3 },
  footer: { fontSize: 13, lineHeight: 18, marginTop: space.s, marginHorizontal: space.xs },
  tips: { marginTop: space.xl },
});
