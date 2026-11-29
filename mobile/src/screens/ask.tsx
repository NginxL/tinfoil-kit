import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useRef, useState, type ComponentRef, type ReactNode } from "react";
import {
  ActivityIndicator,
  Alert,
  Animated,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { Button } from "@/components/button";
import { Group, NoInternet, Prep, Row } from "@/components/group";
import { Icon, type icons } from "@/components/icon";
import { HeaderButton } from "@/components/tab-stack";
import { aiAnswer, aiDownload, aiState, type AIState } from "@/kit/ai";
import { plain, prompt } from "@/kit/answer";
import { openBook, preview } from "@/kit/books";
import { catalog } from "@/kit/catalog";
import { libraryPath } from "@/kit/downloads";
import { keywords, search, type Passage } from "@/kit/search";
import { useKit } from "@/kit/store";
import { TryIt } from "@/screens/library";
import { column, radius, space, useColors, useStill } from "@/theme";

const byId = new Map(catalog.map((b) => [b.id, b]));

type Results = {
  question: string;
  passages: Passage[];
  started: number;
  seconds?: string; // once it's done
  answer?: string;
  failed?: boolean; // the AI didn't answer
};

const since = (started: number) => ((Date.now() - started) / 1000).toFixed(1);

// The documents a book's page view shows: pages and pictures. Others, PDFs among them, open in iOS's Quick Look, which
// shares and prints them, or in another app on Android.
const SHOWN = /^(html?|png|jpe?g|gif|webp|svg|txt)$/;
const shown = (file?: string) => !file || SHOWN.test(file);

// Questions to start with, offered for the books whose ids match: each one's words are in those books
const TRY: { question: string; icon: keyof typeof icons; books: RegExp }[] = [
  {
    question: "How do I make water safe to drink?",
    icon: "drop",
    books: /water|disaster|ready|cdc|appropedia|wikipedia/,
  },
  { question: "How do I stop heavy bleeding?", icon: "bandage", books: /medic|mdwiki|army|wikipedia/ },
  { question: "How do I treat a burn?", icon: "firstAid", books: /medic|mdwiki|medline|wikipedia/ },
  { question: "How do I keep food safe without power?", icon: "food", books: /food|cooking|ready|prepper/ },
  { question: "How do I tie a knot that holds?", icon: "knot", books: /knots|outdoors/ },
  { question: "How do I make an emergency shelter?", icon: "shelter", books: /disaster|outdoors|army|prepper/ },
];

// Ask, as on the kit page: a question, then the best passages from the books on this phone, each opening its page,
// and on a phone with AI built in, its answer from them. The app opens on it, so with no books yet it offers some first.
export function Ask() {
  const c = useColors();
  const { items, cellular, noTryIt } = useKit();
  const { type } = useLocalSearchParams<{ type?: string }>(); // from the Library's search button: ready to type
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const [ai, setAI] = useState<AIState>("none");
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<"searching" | "answering">();
  const [found, setFound] = useState<Results>();
  const mine = Object.entries(items).filter(([id]) => byId.has(id));
  const books = mine.filter(([, it]) => it.status === "ready" && it.file);
  const coming = mine.some(([, it]) => it.status !== "ready" && it.status !== "failed");
  const ideas = TRY.filter((t) => books.some(([id]) => t.books.test(id))).slice(0, 4);

  useFocusEffect(
    useCallback(() => {
      if (!type) return;
      field.current?.focus();
      router.setParams({ type: undefined });
    }, [type]),
  );

  // What the phone's AI can do: again each time Ask shows, and every few seconds while its model downloads
  useFocusEffect(
    useCallback(() => {
      let on = true;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const check = () =>
        aiState().then((s) => {
          if (!on) return;
          setAI(s);
          if (s === "downloading") timer = setTimeout(check, 5000);
        });
      check();
      return () => {
        on = false;
        clearTimeout(timer);
      };
    }, []),
  );

  // Android: Gemini Nano, from Google
  function getAI() {
    setAI("downloading");
    aiDownload(cellular)
      .catch((e: { code?: string }) =>
        Alert.alert(
          "The phone's AI didn't download",
          e.code === "ERR_NOT_ON_WIFI"
            ? "Connect to Wi-Fi to get it, or allow mobile data in Settings."
            : e.code === "ERR_OFFLINE"
              ? "Connect to the internet to get it."
              : "Try again later. Search works without it.",
        ),
      )
      .finally(() => aiState().then(setAI));
  }

  function offerAI() {
    Alert.alert(
      "Get the phone's AI?",
      "Google's Gemini Nano answers from your books, on this phone. It downloads once" +
        (cellular ? "." : ", on Wi-Fi unless you allow mobile data in Settings."),
      [
        { text: "Not now", style: "cancel" },
        { text: "Get it", onPress: getAI },
      ],
    );
  }

  function answer(f: Results) {
    setBusy("answering");
    setFound(f);
    const p = prompt(f.question, f.passages);
    aiAnswer(p.instructions, p.prompt)
      .then((text) => setFound({ ...f, answer: plain(text), seconds: since(f.started) }))
      .catch(() => setFound({ ...f, failed: true, seconds: since(f.started) }))
      .finally(() => setBusy(undefined));
  }

  function run(withAI: boolean, asked = question) {
    const q = asked.trim();
    if (busy) return;
    if (!q) {
      field.current?.focus();
      return;
    }
    Keyboard.dismiss(); // out of the way of what's found
    setBusy("searching");
    // After the spinner shows: the search itself holds up the screen while it reads
    setTimeout(() => {
      const started = Date.now();
      let passages: Passage[] = [];
      try {
        const library = libraryPath();
        passages = search(
          q,
          books.map(([id, it]) => ({ id, title: byId.get(id)!.title, zim: () => openBook(`${library}/${it.file}`) })),
        );
      } catch (e) {
        console.error(e); // and it says it found nothing
      }
      const f = { question: q, passages, started };
      if (withAI) answer(f);
      else {
        setFound({ ...f, seconds: since(started) });
        setBusy(undefined);
      }
    }, 50);
  }

  // A passage opens its page in the book, and a document in the phone's own viewer
  function open(p: Passage) {
    const it = items[p.book];
    if (shown(p.file) || !it?.file)
      return router.push({ pathname: "/book/[id]", params: { id: p.book, page: p.page, from: "ask" } });
    const file = `${libraryPath()}/${it.file}`;
    let path = p.page.slice(1);
    try {
      path = decodeURIComponent(path);
    } catch {}
    preview(openBook(file), file, path).catch(() =>
      Alert.alert("This file can't be opened", "No app on this phone opens this kind of file."),
    );
  }

  // Ask the AI beside Search, in the state the phone's AI is in. One that isn't ready says why when it's tapped.
  const half = styles.half;
  const askAI =
    ai === "ready" ? (
      <Button
        testID="ask-ai"
        icon="ai"
        title="Ask the AI"
        busy={busy === "answering"}
        onPress={() => run(true)}
        style={half}
      />
    ) : ai === "off" ? (
      <Button
        testID="ask-ai-off"
        icon="ai"
        title="Ask the AI"
        subtitle="Turned off"
        dim
        onPress={() =>
          Alert.alert(
            "Apple Intelligence is off",
            "Turn on Apple Intelligence in the iPhone's Settings, and the AI can answer from your books. Search " +
              "works without it.",
          )
        }
        style={half}
      />
    ) : ai === "downloadable" ? (
      <Button
        testID="ask-get-ai"
        icon="ai"
        title="Ask the AI"
        subtitle="Get it first"
        dim
        onPress={offerAI}
        style={half}
      />
    ) : ai === "downloading" ? (
      <Button testID="ask-ai-downloading" title="Ask the AI" subtitle="Downloading" busy dim style={half} />
    ) : null;

  const done = found && !busy;
  const words = found ? keywords(found.question) : [];
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[column, styles.page]}
    >
      <HeaderButton icon="help" label="How Tinfoil Kit works" testID="ask-help" onPress={() => router.push("/intro")} />
      <NoInternet />
      {books.length > 0 ? null : coming ? (
        <Prep
          testID="books-coming"
          title="Your books are on their way"
          text="Search reads them once they're in. The Library shows how they're going."
        >
          <Button testID="open-library" title="Open the Library" onPress={() => router.navigate("/library")} />
        </Prep>
      ) : mine.length === 0 && !noTryIt ? (
        <TryIt />
      ) : (
        <Prep title="No books yet" text="Search reads the books on this phone. Get some in Settings.">
          <Button testID="choose-books" title="Choose books" onPress={() => router.navigate("/settings")} />
        </Prep>
      )}
      <View style={[styles.field, { backgroundColor: c.cell }]}>
        <TextInput
          ref={field}
          testID="ask-question"
          accessibilityLabel="Your question"
          value={question}
          onChangeText={setQuestion}
          onSubmitEditing={() => run(ai === "ready")}
          placeholder="What do you need to know?"
          placeholderTextColor={c.mute}
          selectionColor={c.accent}
          cursorColor={c.accent}
          multiline
          submitBehavior="blurAndSubmit"
          returnKeyType="search"
          style={[styles.question, { color: c.ink }]}
        />
      </View>
      <View style={styles.actions}>
        {askAI}
        <Button
          testID="ask-search"
          icon="search"
          title="Search"
          subtitle={askAI ? "Uses less power" : undefined}
          tinted={ai === "ready"}
          busy={busy === "searching"}
          onPress={() => run(false)}
          style={half}
        />
      </View>
      {!found && !busy && ideas.length > 0 ? (
        <Group label="Try asking" big>
          {ideas.map((t, i) => (
            <Row
              key={t.question}
              testID={`try-${i}`}
              icon={t.icon}
              title={t.question}
              onPress={() => {
                setQuestion(t.question);
                run(false, t.question);
              }}
            />
          ))}
        </Group>
      ) : null}
      {found ? (
        <Appear key={found.started}>
          {busy === "answering" ? (
            <Group>
              <Row icon="ai" title="The AI is reading your books" right={<ActivityIndicator color={c.mute} />} />
            </Group>
          ) : null}
          {found.answer || found.failed ? (
            <Group
              label="Answer"
              big
              footer={
                "Answers come from the AI built into this phone reading your books. They can be wrong. Check the " +
                "sources, and follow trained medical help whenever you can reach it."
              }
            >
              <View style={styles.card}>
                {found.answer ? (
                  <View style={styles.from}>
                    <Icon name="ai" color={c.accent} size={14} />
                    <Text style={[styles.fromText, { color: c.accent }]}>The phone&apos;s AI, from your books</Text>
                  </View>
                ) : null}
                <Text style={[styles.answer, { color: c.ink }]} testID="ask-answer">
                  {found.answer ? (
                    <Cited text={found.answer} />
                  ) : (
                    "The phone's AI didn't answer this one. The passages below are from your books."
                  )}
                </Text>
              </View>
            </Group>
          ) : null}
          {found.passages.length > 0 ? (
            <Group
              label={found.answer ? "Sources" : "Best passages"}
              big
              footer={done ? `Done in ${found.seconds}s.` : undefined}
            >
              {found.passages.map((p, i) => (
                <Source
                  key={`${p.book}${p.page}`}
                  testID={`passage-${i}`}
                  n={i + 1}
                  passage={p}
                  words={words}
                  onPress={() => open(p)}
                />
              ))}
            </Group>
          ) : null}
          {done && found.passages.length > 0 && ai === "ready" && !found.answer && !found.failed ? (
            <View style={styles.more}>
              <Button
                testID="ask-answer-these"
                icon="ai"
                title="Have the AI answer from these"
                tinted
                onPress={() => answer({ ...found, started: Date.now() })}
              />
            </View>
          ) : null}
          {done && found.passages.length === 0 && !found.answer && !found.failed ? (
            <Group footer={`Done in ${found.seconds}s.`}>
              <Row icon="find" title="Nothing found" detail="Try other words, or get more books in Settings." />
            </Group>
          ) : null}
        </Appear>
      ) : null}
    </ScrollView>
  );
}

// What's found comes in with a short fade, rising a little unless the phone asks for less motion
function Appear({ children }: { children: ReactNode }) {
  const still = useStill();
  const [shown] = useState(() => new Animated.Value(0)); // not useAnimatedValue, which the web preview lacks
  useEffect(() => {
    Animated.timing(shown, { toValue: 1, duration: 250, useNativeDriver: Platform.OS !== "web" }).start();
  }, [shown]);
  const rise = shown.interpolate({ inputRange: [0, 1], outputRange: [12, 0] });
  return (
    <Animated.View style={{ opacity: shown, transform: still ? [] : [{ translateY: rise }] }}>{children}</Animated.View>
  );
}

// The AI's answer, each [n] in orange: the source it comes from, numbered below
function Cited({ text }: { text: string }) {
  const c = useColors();
  return text.split(/(\[\d+\])/).map((part, i) =>
    i % 2 ? (
      <Text key={i} style={[styles.cite, { color: c.accent }]}>
        {part}
      </Text>
    ) : (
      part
    ),
  );
}

// A passage's words for its card: not its title again, and its lines run together as sentences
function snippet(p: Passage): string {
  const lines = p.text
    .split("\n")
    .map((l) => l.replace(/^[-•]\s+/, "").trim())
    .filter(Boolean);
  if (lines[0]?.toLowerCase() === p.title.toLowerCase()) lines.shift();
  return lines.map((l) => (/[.!?:;,]$/.test(l) ? l : `${l}.`)).join(" ");
}

// One of the best passages: its number, which the answer cites, its page and book, and its words, the question's in ink
function Source({
  n,
  passage: p,
  words,
  onPress,
  testID,
}: {
  n: number;
  passage: Passage;
  words: string[];
  onPress(): void;
  testID: string;
}) {
  const c = useColors();
  const stems = words.map((w) => w.slice(0, Math.max(4, w.length - 2)).toLowerCase());
  const text = snippet(p);
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      onPress={onPress}
      android_ripple={{ color: c.pressed }}
      style={({ pressed }) => (pressed && Platform.OS !== "android" ? { backgroundColor: c.pressed } : null)}
    >
      <View style={styles.source}>
        <View style={[styles.number, { backgroundColor: c.accent }]}>
          <Text style={[styles.numberText, { color: c.onAccent }]}>{n}</Text>
        </View>
        <View style={styles.sourceWords}>
          <Text style={[styles.title, { color: c.ink }]} numberOfLines={2}>
            {p.title}
          </Text>
          <View style={styles.where}>
            <Icon name={p.file ? "document" : "book"} color={c.mute} size={12} />
            <Text style={[styles.meta, { color: c.mute }]} numberOfLines={1}>
              {[p.bookTitle, p.file?.toUpperCase(), p.by].filter(Boolean).join(" · ")}
            </Text>
          </View>
          {text ? (
            <Text style={[styles.text, { color: c.mute }]} numberOfLines={4}>
              {text.split(/([\p{L}\p{N}][\p{L}\p{N}'’-]*)/u).map((part, i) =>
                i % 2 && stems.some((s) => part.toLowerCase().startsWith(s)) ? (
                  <Text key={i} style={[styles.mark, { color: c.ink }]}>
                    {part}
                  </Text>
                ) : (
                  part
                ),
              )}
            </Text>
          ) : null}
        </View>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.s, paddingBottom: space.xl },
  field: {
    borderRadius: radius.group,
    borderCurve: "continuous",
    marginHorizontal: space.l,
    marginBottom: space.m,
  },
  question: { minHeight: 96, fontSize: 17, padding: space.l, paddingTop: space.m + 2, textAlignVertical: "top" },
  actions: { flexDirection: "row", gap: space.m, marginHorizontal: space.l, marginBottom: space.xl + space.s },
  half: { flex: 1, minHeight: 58 },
  card: { paddingHorizontal: space.l, paddingVertical: 14 },
  from: { flexDirection: "row", alignItems: "center", gap: 6, marginBottom: 6 },
  fromText: { fontSize: 13, fontWeight: "600" },
  answer: { fontSize: 17, lineHeight: 24 },
  cite: { fontWeight: "700" },
  source: { flexDirection: "row", gap: space.m, paddingHorizontal: space.l, paddingVertical: 14 },
  number: { width: 24, height: 24, borderRadius: 12, alignItems: "center", justifyContent: "center", marginTop: 1 },
  numberText: { fontSize: 13, fontWeight: "700", fontVariant: ["tabular-nums"] },
  sourceWords: { flex: 1 },
  title: { fontSize: 17, fontWeight: "600" },
  where: { flexDirection: "row", alignItems: "center", gap: 5, marginTop: 3, marginBottom: 5 },
  meta: { flexShrink: 1, fontSize: 13 },
  text: { fontSize: 15, lineHeight: 21 },
  mark: { fontWeight: "600" },
  more: { marginHorizontal: space.l, marginTop: -space.s, marginBottom: space.xl },
});
