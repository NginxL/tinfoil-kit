// Everything a phone can download, by the need it meets: the full list, searched as it's typed, by topic, in the
// guide's order, smallest first or by name; and each download's own page: what it is, why it matters when the
// internet's down, what's inside, what it can answer, its sizes, and Get or Remove. A phone that takes the AI the app
// downloads (ai.ts) has it on the list too.
import { router, Stack } from "expo-router";
import { openBrowserAsync } from "expo-web-browser";
import { useEffect, useState } from "react";
import { ActionSheetIOS, Alert, Platform, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";

import { Button } from "@/components/button";
import { Group, Kicker, NoInternet, PageEnd, Row, useOffline, useOnWifi } from "@/components/group";
import { Icon } from "@/components/icon";
import { Progress } from "@/components/progress";
import { aiDownload, useAI } from "@/kit/ai";
import { book, bytesIn, lookFor, MODEL, type Book } from "@/kit/catalog";
import { removeBook } from "@/kit/downloads";
import { size } from "@/kit/format";
import {
  ESSENTIALS,
  INFO,
  listOf,
  MAP,
  mapBytes,
  packOf,
  PACKS,
  sizeOf,
  tick,
  ticked,
  TOPICS,
  topic,
  topicsOf,
  type Sort,
  type TopicId,
} from "@/kit/guide";
import { findFile, monthOf, viewerUrl, ZIM, type ZimFile } from "@/kit/kiwix";
import { mapDay } from "@/kit/maps";
import { place } from "@/kit/places";
import { report } from "@/kit/sentry";
import { percent, statusLine, timeLeft, useMapGoing } from "@/kit/status";
import { store, useKit, type Item } from "@/kit/store";
import { usePlan } from "@/screens/guide";
import { DownloadsPanel } from "@/screens/testing";
import { column, radius, space, useColors } from "@/theme";

const SORTS: { id: Sort; label: string }[] = [
  { id: "recommended", label: "Recommended" },
  { id: "smallest", label: "Smallest first" },
  { id: "name", label: "A to Z" },
];

// The phone's own way to pick one of a few: iOS's action sheet, Android's dialog
function chooseSort(set: (s: Sort) => void) {
  if (Platform.OS === "ios")
    ActionSheetIOS.showActionSheetWithOptions(
      { title: "Sort by", options: [...SORTS.map((s) => s.label), "Cancel"], cancelButtonIndex: SORTS.length },
      (i) => i < SORTS.length && set(SORTS[i].id),
    );
  else
    Alert.alert(
      "Sort by",
      undefined,
      SORTS.map((s) => ({ text: s.label, onPress: () => set(s.id) })),
      { cancelable: true },
    );
}

// The map's or the AI's place on the list: where it matches the topic and the words typed
function shown(id: string, title: string, t: TopicId | undefined, words: string): boolean {
  const info = INFO[id];
  const text = [title, info.about, info.why, ...info.inside].join(" ").toLowerCase();
  return (
    (!t || info.topics.includes(t)) &&
    words
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean)
      .every((w) => text.includes(w))
  );
}

function Chip({
  label,
  icon,
  on,
  onPress,
  testID,
}: {
  label: string;
  icon?: Parameters<typeof Icon>[0]["name"];
  on: boolean;
  onPress(): void;
  testID: string;
}) {
  const c = useColors();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityState={{ selected: on }}
      onPress={onPress}
      style={({ pressed }) => [styles.chip, { backgroundColor: on ? c.accent : pressed ? c.pressed : c.cell }]}
    >
      {icon ? <Icon name={icon} color={on ? c.onAccent : c.accent} size={15} /> : null}
      <Text style={[styles.chipText, { color: on ? c.onAccent : c.ink }]}>{label}</Text>
    </Pressable>
  );
}

// A book's state at the end of its row: on the phone, coming, or a button to get it
function State({ id, it }: { id: string; it?: Item }) {
  const c = useColors();
  if (it) return <Icon name={it.status === "ready" ? "ready" : "download"} color={c.mute} size={22} />;
  const b = book(id)!;
  return (
    <Pressable
      testID={`get-${id}`}
      accessibilityRole="button"
      accessibilityLabel={`Get ${b.title}`}
      hitSlop={12}
      onPress={() => store.queue(id)}
      style={styles.add}
    >
      <Icon name="add" color={c.accent} size={24} />
    </Pressable>
  );
}

function BookRow({ id, it }: { id: string; it?: Item }) {
  const b = book(id)!;
  return (
    <Row
      testID={`book-${id}`}
      icon={topic(topicsOf(id)[0]).icon}
      title={b.title}
      detail={
        it?.status === "ready" ? `On this phone. ${size(it.total)}.` : `${b.why} ${size(sizeOf(id, it?.edition))}.`
      }
      right={<State id={id} it={it} />}
      onPress={() => router.push({ pathname: "/download/[id]", params: { id } })}
    />
  );
}

// A download's line and gauge, as Reading shows a book's: the AI's on its page, and centered in Ask
export function Getting({ id, it, centered }: { id: string; it: Item; centered?: boolean }) {
  const c = useColors();
  const cellular = useKit((s) => s.cellular);
  const offline = useOffline();
  const onWifi = useOnWifi();
  const failed = it.status === "failed";
  const paused = offline && !failed && it.status !== "checking";
  return (
    <View style={centered ? styles.gettingCentered : styles.getting}>
      <Text testID={`getting-${id}`} style={[styles.gettingText, centered && styles.centered, { color: c.mute }]}>
        {failed
          ? `Stopped: ${(it.error || "something went wrong").replace(/\.$/, "")}.`
          : statusLine(it, onWifi, cellular, timeLeft(id, it.received, it.total), offline)}
      </Text>
      {failed ? null : (
        <Progress
          value={it.status === "downloading" && it.total && it.received ? percent(it) : undefined}
          moving={(onWifi || cellular) && it.status !== "queued"}
          paused={paused}
        />
      )}
    </View>
  );
}

function AIRow() {
  const c = useColors();
  const it = useKit((s) => s.items[MODEL.id]);
  return (
    <Row
      testID="book-ai"
      icon="ai"
      title={MODEL.title}
      detail={
        it?.status === "ready"
          ? `On this phone. ${size(it.total)}.`
          : it
            ? "Downloading"
            : `Writes Ask's answers from your books. ${size(MODEL.bytes)}.`
      }
      right={
        it ? (
          <Icon name={it.status === "ready" ? "ready" : "download"} color={c.mute} size={22} />
        ) : (
          <Pressable
            testID="get-ai"
            accessibilityRole="button"
            accessibilityLabel={`Get ${MODEL.title}`}
            hitSlop={12}
            onPress={aiDownload}
            style={styles.add}
          >
            <Icon name="add" color={c.accent} size={24} />
          </Pressable>
        )
      }
      onPress={() => router.push({ pathname: "/download/[id]", params: { id: MODEL.id } })}
    />
  );
}

function MapRow() {
  const map = useKit((s) => s.map);
  const mapDownload = useKit((s) => s.mapDownload);
  const p = place(map?.place ?? mapDownload?.place ?? "");
  return (
    <Row
      testID="book-map"
      icon="map"
      title={p ? `Map of ${p.name}` : "Map of where you live"}
      detail={map ? "On this phone" : mapDownload ? "Downloading" : "Every street, with directions and places to find."}
      go
      onPress={() => router.push({ pathname: "/download/[id]", params: { id: MAP } })}
    />
  );
}

// What's downloading now, first: each download as Reading shows a book's, and the map with its directions as one, as
// the Map tab shows them. A tap opens its page or the map, or tries again one that stopped.
function Now() {
  const items = useKit((s) => s.items);
  const cellular = useKit((s) => s.cellular);
  const offline = useOffline();
  const onWifi = useOnWifi();
  const map = useMapGoing(offline);
  const getting = Object.entries(items).filter(([, it]) => it.status !== "ready");
  if (!getting.length && !map) return null;
  return (
    <Group label="Downloading now">
      {map ? (
        <Row
          testID="now-map"
          above={<Kicker text={map.kicker} tone={map.tone} />}
          title={`Map of ${place(map.place)?.name ?? map.place}`}
          detail={map.line}
          below={
            map.failed ? null : (
              <Progress value={map.value} moving={map.kicker !== "Waiting"} paused={map.kicker === "Paused"} />
            )
          }
          onPress={map.retry ?? (() => router.navigate("/map"))}
        />
      ) : null}
      {getting.map(([id, it]) => {
        const failed = it.status === "failed";
        const paused = offline && !failed && it.status !== "checking";
        const ai = id === MODEL.id;
        return (
          <Row
            key={id}
            testID={`now-${id}`}
            above={
              <Kicker
                text={failed ? "Stopped" : paused ? "Paused" : "Downloading"}
                tone={failed ? "stopped" : paused ? "paused" : undefined}
              />
            }
            title={ai ? MODEL.title : (book(id)?.title ?? id)}
            detail={statusLine(it, onWifi, cellular, timeLeft(id, it.received, it.total), offline)}
            below={
              failed ? null : (
                <Progress
                  value={it.status === "downloading" && it.total && it.received ? percent(it) : undefined}
                  moving={(onWifi || cellular) && it.status !== "queued"}
                  paused={paused}
                />
              )
            }
            onPress={
              failed
                ? ai
                  ? aiDownload
                  : () => store.retry(id)
                : () => router.push({ pathname: "/download/[id]", params: { id } })
            }
          />
        );
      })}
    </Group>
  );
}

export function Downloads() {
  const c = useColors();
  const items = useKit((s) => s.items);
  const ai = useAI();
  const [typed, setTyped] = useState("");
  const [t, setTopic] = useState<TopicId>();
  const [sort, setSort] = useState<Sort>("recommended");
  const ids = listOf({ topic: t, words: typed, sort });
  const map = shown(MAP, "Map", t, typed);
  const withAI = !!ai?.downloads && shown(MODEL.id, MODEL.title, t, typed);
  const sections: { label?: string; ids: string[]; map?: boolean; ai?: boolean }[] =
    sort === "recommended"
      ? [
          { label: "Essentials", ids: ids.filter((id) => ESSENTIALS.includes(id)), map, ai: withAI },
          ...PACKS.map((p) => ({ label: p.title, ids: ids.filter((id) => p.books.includes(id)) })),
          { label: "More", ids: ids.filter((id) => !ESSENTIALS.includes(id) && !packOf(id)) },
        ]
      : [{ label: undefined, ids, map, ai: withAI }];
  const listed = sections.filter((s) => s.ids.length || s.map || s.ai);

  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardDismissMode="on-drag"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[column, styles.page]}
    >
      <Stack.Screen
        options={{
          headerSearchBarOptions: {
            placeholder: "Search downloads",
            hideWhenScrolling: false,
            tintColor: c.accent,
            ...(Platform.OS === "android" && { textColor: c.ink, hintTextColor: c.mute, headerIconColor: c.mute }),
            onChangeText: (e) => setTyped(e.nativeEvent.text),
          },
        }}
      />
      <DownloadsPanel />
      <NoInternet />
      <Now />
      <Group>
        <Row
          testID="downloads-guide"
          icon="download"
          title="What to download"
          detail="Step by step: the essentials, then more if there's room"
          go
          onPress={() => router.push("/guide")}
        />
      </Group>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
        <Chip testID="topic-all" label="All" on={!t} onPress={() => setTopic(undefined)} />
        {TOPICS.map((x) => (
          <Chip
            key={x.id}
            testID={`topic-${x.id}`}
            label={x.label}
            icon={x.icon}
            on={t === x.id}
            onPress={() => setTopic(t === x.id ? undefined : x.id)}
          />
        ))}
      </ScrollView>
      <View style={styles.under}>
        <Text style={[styles.when, { color: c.mute }]} numberOfLines={2}>
          {t ? `${topic(t).when}.` : "Everything this phone can download."}
        </Text>
        <Pressable
          testID="sort"
          accessibilityRole="button"
          accessibilityLabel={`Sort by: ${SORTS.find((s) => s.id === sort)!.label}`}
          hitSlop={space.s}
          onPress={() => chooseSort(setSort)}
          style={styles.sort}
        >
          <Icon name="sort" color={c.accent} size={15} />
          <Text style={[styles.sortText, { color: c.accent }]}>{SORTS.find((s) => s.id === sort)!.label}</Text>
        </Pressable>
      </View>
      {listed.map((s, i) => (
        <Group key={s.label ?? i} label={s.label}>
          {s.ai ? <AIRow /> : null}
          {s.map ? <MapRow /> : null}
          {s.ids.map((id) => (
            <BookRow key={id} id={id} it={items[id]} />
          ))}
        </Group>
      ))}
      {listed.length === 0 ? (
        <Group>
          <Row title="Nothing by that name" detail="Try another word, or another topic." />
        </Group>
      ) : null}
      <PageEnd />
    </ScrollView>
  );
}

// The newest file Kiwix has of a book in the size picked, while there's internet: its month, and a way to look inside
function useFound(b: Book | undefined, edition: string | undefined): ZimFile | null | undefined {
  const offline = useOffline();
  const [found, setFound] = useState<{ edition?: string; file: ZimFile | null }>();
  useEffect(() => {
    if (!b || offline) return;
    let on = true;
    findFile(lookFor(b, edition))
      .then((file) => on && setFound({ edition, file: file ?? null }))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [b, edition, offline]);
  return offline || found?.edition !== edition ? undefined : found?.file;
}

function Head({ icon, title, by }: { icon: Parameters<typeof Icon>[0]["name"]; title: string; by: string }) {
  const c = useColors();
  return (
    <View style={styles.head}>
      <View style={[styles.mark, { backgroundColor: c.tint }]}>
        <Icon name={icon} color={c.onTint} size={30} />
      </View>
      <View style={styles.headText}>
        <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
          {title}
        </Text>
        <Text style={[styles.by, { color: c.mute }]}>{by}</Text>
      </View>
    </View>
  );
}

function Value({ text }: { text: string }) {
  const c = useColors();
  return <Text style={[styles.value, { color: c.mute }]}>{text}</Text>;
}

// What it is, why it matters, what's inside, what it answers and who made it: the same on every download's page
function Story({ id }: { id: string }) {
  const c = useColors();
  const info = INFO[id];
  return (
    <>
      <View style={styles.topics}>
        {info.topics.map((x) => (
          <View key={x} style={[styles.topic, { backgroundColor: c.cell }]}>
            <Icon name={topic(x).icon} color={c.accent} size={13} />
            <Text style={[styles.topicText, { color: c.ink }]}>{topic(x).label}</Text>
          </View>
        ))}
      </View>
      <Text style={[styles.about, { color: c.ink }]}>{info.about}</Text>
      <Group label="Why it matters">
        <Row title={info.why} />
      </Group>
      <Group label="What's inside">
        {info.inside.map((x) => (
          <Row key={x} title={x} />
        ))}
      </Group>
      <Group label="It can answer">
        {info.asks.map((x) => (
          <Row key={x} icon="help" title={x} />
        ))}
      </Group>
      <Group label="Who made it">
        <Row testID="who" title={info.by} detail={info.who} />
      </Group>
    </>
  );
}

// The button at the bottom, over the page
function Bar({ children }: { children: React.ReactNode }) {
  const c = useColors();
  return (
    <SafeAreaView edges={["bottom"]} style={[styles.bar, { backgroundColor: c.background, borderColor: c.line }]}>
      <View style={[column, styles.barIn]}>{children}</View>
    </SafeAreaView>
  );
}

function stop(id: string, title: string, ready: boolean, gone = "It comes off this phone. You can get it again here.") {
  Alert.alert(
    ready ? `Remove ${title}?` : `Stop downloading ${title}?`,
    ready ? gone : "What has downloaded so far is deleted.",
    [
      { text: "Cancel", style: "cancel" },
      { text: ready ? "Remove" : "Stop", style: "destructive", onPress: () => removeBook(id) },
    ],
  );
}

function BookPage({ id }: { id: string }) {
  const c = useColors();
  const planning = usePlan();
  const offline = useOffline();
  const items = useKit((s) => s.items);
  const b = book(id)!;
  const it = items[id];
  const [chosen, setChosen] = useState<string>(); // a size picked here before Get
  // The size on the phone, which its file names, or the one picked here or in the guide, or the phone's own
  const onPhone = it?.file ? ZIM.exec(it.file)?.[1] : undefined;
  const edition = it
    ? (onPhone ?? it.edition ?? b.edition)
    : ((planning ? planning.plan.picked[id] : chosen) ?? b.edition);
  const found = useFound(b, edition);
  const bytes = bytesIn(b, edition) ?? found?.bytes;
  const pack = packOf(id);

  const pick = (name: string) => {
    if (name === edition) return;
    if (planning) return planning.change((p) => ({ ...p, picked: { ...p.picked, [id]: name } }));
    if (!it) return setChosen(name);
    const o = b.options.find((x) => x.name === name)!;
    Alert.alert(
      `Get ${o.label.toLowerCase()} instead?`,
      `It downloads in place of the one on this phone: ${size(o.bytes)}.`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Get it",
          onPress: () => {
            removeBook(id);
            store.queue(id, name);
          },
        },
      ],
    );
  };

  // In the guide, the page adds the book to the plan or leaves it out; elsewhere it gets it, opens it or removes it
  const action = planning ? (
    it ? null : pack ? (
      ticked(planning.plan, pack, id) ? (
        <Button
          testID="leave-out"
          plain
          title="Leave it out"
          onPress={() => planning.change((p) => tick(p, pack, id))}
        />
      ) : (
        <Button testID="add-it" title="Add to my downloads" onPress={() => planning.change((p) => tick(p, pack, id))} />
      )
    ) : null
  ) : !it ? (
    <Button
      testID="get"
      title="Get"
      subtitle={bytes ? size(bytes) : undefined}
      onPress={() => store.queue(id, edition === b.edition ? undefined : edition)}
    />
  ) : it.status === "ready" ? (
    <>
      <Button testID="open" title="Open" onPress={() => router.push({ pathname: "/book/[id]", params: { id } })} />
      <Button testID="remove" plain title="Remove from this phone" onPress={() => stop(id, b.title, true)} />
    </>
  ) : it.status === "failed" ? (
    <>
      <Button testID="try-again" title="Try again" onPress={() => store.retry(id)} />
      <Button testID="remove" plain title="Stop downloading" onPress={() => stop(id, b.title, false)} />
    </>
  ) : (
    <Button testID="remove" plain title="Stop downloading" onPress={() => stop(id, b.title, false)} />
  );

  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: b.title }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
        <NoInternet />
        <Head icon={topic(topicsOf(id)[0]).icon} title={b.title} by={INFO[id].by} />
        <Story id={id} />
        {b.options.length > 1 ? (
          <Group label="Size" footer={it ? undefined : "The bigger ones have more in them."}>
            {b.options.map((o) => (
              <Row
                key={o.name}
                testID={`edition-${o.name}`}
                title={o.label}
                detail={size(o.bytes)}
                chosen={o.name === edition}
                right={o.name === edition ? <Icon name="check" color={c.accent} size={18} /> : undefined}
                onPress={planning && it ? undefined : () => pick(o.name)}
              />
            ))}
          </Group>
        ) : null}
        <Group>
          {b.options.length > 1 ? null : (
            <Row title="Size" right={<Value text={bytes ? size(bytes) : "Not known yet"} />} />
          )}
          {it?.status === "ready" ? <Row title="On this phone" right={<Value text={size(it.total)} />} /> : null}
          {found ? <Row title="Updated" right={<Value text={monthOf(found.date)} />} /> : null}
          {found && !offline ? (
            <Row
              testID="look-inside"
              icon="globe"
              title="Look inside"
              detail="On Kiwix's website"
              go
              onPress={() => lookInside(found.file)}
            />
          ) : null}
        </Group>
        {planning && ESSENTIALS.includes(id) && !it ? (
          <Text style={[styles.note, { color: c.mute }]}>Everyone gets this with the guide.</Text>
        ) : null}
      </ScrollView>
      {action ? <Bar>{action}</Bar> : <PageEnd />}
    </View>
  );
}

// Kiwix's viewer over the app, in the phone's own browser view, so it needs no other app to take the link: iOS 27
// once wouldn't hand it to Safari, and nothing happened
function lookInside(file: string) {
  openBrowserAsync(viewerUrl(file)).catch((e: unknown) => {
    report(e);
    Alert.alert("Kiwix's website didn't open", "Try again, or look for the book at library.kiwix.org in a browser.");
  });
}

function MapPage() {
  const planning = usePlan();
  const map = useKit((s) => s.map);
  const mapDownload = useKit((s) => s.mapDownload);
  const p = place(planning?.plan.place ?? map?.place ?? mapDownload?.place ?? "");
  const day = map && map.place === p?.id ? mapDay(map.file) : undefined;
  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: "Map" }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
        <NoInternet />
        <Head icon="map" title={p ? `Map of ${p.name}` : "Map of where you live"} by={INFO[MAP].by} />
        <Story id={MAP} />
        <Group>
          <Row
            title="Size"
            right={<Value text={day ? "On this phone" : p ? `About ${size(mapBytes(p))}` : "Depends on the place"} />}
          />
          {day ? <Row title="Updated" right={<Value text={day} />} /> : null}
        </Group>
      </ScrollView>
      <Bar>
        {planning ? (
          <Button
            testID="change-place"
            title={p ? "Change the place" : "Choose where you live"}
            onPress={() => router.push("/guide/place")}
          />
        ) : (
          <Button
            testID="open-map"
            title={map ? "Open the map" : "Choose where you live"}
            onPress={() => router.navigate("/map")}
          />
        )}
      </Bar>
    </View>
  );
}

// The AI a phone downloads when it has none built in: Get, how it's going, Try again or Remove. In the guide, it comes
// with the rest.
function AIPage() {
  const c = useColors();
  const planning = usePlan();
  const ai = useAI();
  const it = useKit((s) => s.items[MODEL.id]);
  const remove = (ready: boolean) =>
    stop(MODEL.id, "the AI", ready, "Ask can't answer without it. You can get it again here.");
  const action =
    planning || !ai?.downloads ? null : !it ? (
      <Button testID="get" title="Get" subtitle={size(MODEL.bytes)} onPress={aiDownload} />
    ) : it.status === "ready" ? (
      <Button testID="remove" plain title="Remove from this phone" onPress={() => remove(true)} />
    ) : it.status === "failed" ? (
      <>
        <Button testID="try-again" title="Try again" onPress={aiDownload} />
        <Button testID="remove" plain title="Stop downloading" onPress={() => remove(false)} />
      </>
    ) : (
      <Button testID="remove" plain title="Stop downloading" onPress={() => remove(false)} />
    );
  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ title: MODEL.title }} />
      <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
        <NoInternet />
        <Head icon="ai" title={MODEL.title} by={INFO[MODEL.id].by} />
        <Story id={MODEL.id} />
        <Group>
          <Row title="Size" right={<Value text={size(MODEL.bytes)} />} />
          {it?.status === "ready" ? <Row title="On this phone" right={<Value text={size(it.total)} />} /> : null}
        </Group>
        {it && it.status !== "ready" ? <Getting id={MODEL.id} it={it} /> : null}
        {planning && !it ? (
          <Text style={[styles.note, { color: c.mute }]}>Everyone gets this with the guide.</Text>
        ) : null}
      </ScrollView>
      {action ? <Bar>{action}</Bar> : <PageEnd />}
    </View>
  );
}

export function Download({ id }: { id: string }) {
  if (id === MAP) return <MapPage />;
  if (id === MODEL.id) return <AIPage />;
  if (!book(id) || !INFO[id]) return null;
  return <BookPage id={id} />;
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  page: { paddingTop: space.s, paddingBottom: space.xl },
  chips: { gap: space.s, paddingHorizontal: space.l, paddingBottom: space.m },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    borderRadius: 999,
    paddingHorizontal: space.m,
    paddingVertical: 7,
  },
  chipText: { fontSize: 15, fontWeight: "500" },
  under: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.m,
    marginHorizontal: space.l * 2,
    marginBottom: space.l,
  },
  when: { flex: 1, fontSize: 13, lineHeight: 18 },
  sort: { flexDirection: "row", alignItems: "center", gap: 4 },
  sortText: { fontSize: 15 },
  add: { padding: 2 },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: space.l,
    marginHorizontal: space.l * 2,
    marginBottom: space.l,
  },
  mark: {
    width: 64,
    height: 64,
    borderRadius: radius.group,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  headText: { flex: 1 },
  title: Platform.select({ android: { fontSize: 24 }, default: { fontSize: 24, fontWeight: "700" } }),
  by: { fontSize: 15, marginTop: 2 },
  topics: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: space.s,
    marginHorizontal: space.l * 2,
    marginBottom: space.l,
  },
  topic: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  topicText: { fontSize: 13, fontWeight: "500" },
  about: { fontSize: 17, lineHeight: 24, marginHorizontal: space.l * 2, marginBottom: space.xl },
  value: { fontSize: 17 },
  note: { fontSize: 13, lineHeight: 18, marginHorizontal: space.l * 2 },
  getting: { gap: space.s, marginHorizontal: space.l * 2, marginBottom: space.l },
  gettingCentered: { gap: space.s, alignSelf: "stretch" },
  gettingText: { fontSize: 15, lineHeight: 20 },
  centered: { textAlign: "center" },
  bar: { borderTopWidth: StyleSheet.hairlineWidth, paddingHorizontal: space.l, paddingTop: space.m },
  barIn: { gap: space.xs, marginBottom: space.s },
});
