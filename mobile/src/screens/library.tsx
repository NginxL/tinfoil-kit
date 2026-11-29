import { NetworkStateType, useNetworkState } from "expo-network";
import { router } from "expo-router";
import { shareAsync } from "expo-sharing";
import { useEffect, useState } from "react";
import { Alert, Platform, ScrollView, StyleSheet, type AlertButton } from "react-native";

import { useMetered } from "../../modules/kit-files";
import { Button } from "@/components/button";
import { Group, Kicker, NoInternet, Prep, Row, useOffline } from "@/components/group";
import { Progress } from "@/components/progress";
import { HeaderButton } from "@/components/tab-stack";
import { cover, known } from "@/kit/books";
import { bytesOf, catalog, starter } from "@/kit/catalog";
import { libraryPath, removeBook } from "@/kit/downloads";
import { size } from "@/kit/format";
import { percent, statusLine, timeLeft } from "@/kit/status";
import { store, useKit, type Item } from "@/kit/store";
import { useJar } from "@/kit/tips";
import { column, space } from "@/theme";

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
    >
      <Button
        testID="leave-a-tip"
        title="Leave a tip"
        onPress={() => router.push({ pathname: "/support", params: { from: "library" } })}
      />
      <Button testID="no-tip" plain title="Not now" onPress={() => store.skipTipCard()} />
    </Prep>
  );
}

// Each book's own picture, by its file's name, read from the file once the list is up, a book at a time
function useCovers(files: string[]): Record<string, string | null> {
  const path = (file: string) => `${libraryPath()}/${file}`;
  const [found, setFound] = useState(() => {
    const all: Record<string, string | null> = {};
    for (const f of files) {
      const seen = known(path(f));
      if (seen !== undefined) all[f] = seen;
    }
    return all;
  });
  const next = files.find((f) => !(f in found));
  useEffect(() => {
    if (!next) return;
    const later = setTimeout(() => setFound((all) => ({ ...all, [next]: cover(path(next)) })), 0);
    return () => clearTimeout(later);
  }, [next]);
  return found;
}

// The books on their way, then the ones on this phone, as the phone's own lists
export function Library() {
  const { items, cellular, noTryIt, tipped, noTipCard } = useKit();
  const jar = useJar();
  const offline = useOffline();
  const net = useNetworkState().type;
  const metered = useMetered(); // a phone's hotspot, which books wait out like mobile data
  const onWifi = !metered && (net === NetworkStateType.WIFI || net === NetworkStateType.ETHERNET);
  const mine = Object.entries(items).filter(([id]) => byId.has(id));
  const getting = mine.filter(([, it]) => it.status !== "ready");
  const ready = mine.filter(([, it]) => it.status === "ready");
  const waiting = !onWifi && !cellular;
  const covers = useCovers(ready.map(([, it]) => it.file ?? "").filter(Boolean));

  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      {/* Search is Ask's: the button takes the person there, ready to type */}
      <HeaderButton
        icon="search"
        label="Search your books"
        testID="library-search"
        onPress={() => router.navigate({ pathname: "/", params: { type: "1" } })}
      />
      <NoInternet />
      {mine.length === 0 && !noTryIt ? <TryIt /> : null}
      {getting.length > 0 ? (
        <Group>
          {getting.map(([id, it]) => {
            const failed = it.status === "failed";
            const paused = offline && !failed && it.status !== "checking"; // until the internet's back
            return (
              <Row
                key={id}
                testID={`getting-${id}`}
                above={
                  <Kicker
                    text={failed ? "Stopped" : paused ? "Paused" : "Downloading"}
                    tone={failed ? "stopped" : paused ? "paused" : undefined}
                  />
                }
                title={byId.get(id)!.title}
                detail={statusLine(it, onWifi, cellular, timeLeft(id, it.received, it.total), offline)}
                below={
                  failed ? null : (
                    <Progress
                      value={it.status === "downloading" && it.total && it.received ? percent(it) : undefined}
                      moving={!waiting && it.status !== "queued"}
                      paused={paused}
                    />
                  )
                }
                onPress={failed ? () => store.retry(id) : undefined}
                onLongPress={() => offer(id, it)}
              />
            );
          })}
        </Group>
      ) : null}
      {ready.length > 0 ? (
        <Group label="On this phone" footer="Touch and hold a book to send it to another phone or remove it.">
          {ready.map(([id, it]) => (
            <Row
              key={id}
              testID={`ready-${id}`}
              icon="book"
              picture={it.file ? (covers[it.file] ?? null) : null}
              title={byId.get(id)!.title}
              detail={statusLine(it, onWifi, cellular)}
              warn={it.copy === "differs"}
              go
              onPress={() => router.push({ pathname: "/book/[id]", params: { id } })}
              onLongPress={() => offer(id, it)}
            />
          ))}
        </Group>
      ) : null}
      {mine.length === 0 && noTryIt ? (
        <Prep title="Nothing yet" text="Books you get in Settings show up here, ready without the internet.">
          <Button testID="choose-books" title="Choose books" onPress={() => router.navigate("/settings")} />
        </Prep>
      ) : null}
      {jar.library && !offline && ready.length > 0 && !tipped && !noTipCard ? <TipCard /> : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.s, paddingBottom: space.xl },
});
