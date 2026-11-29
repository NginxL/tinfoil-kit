import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useRef, useState, type ComponentRef } from "react";
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { Button } from "@/components/button";
import { Found, Group, NoInternet, Prep, Row } from "@/components/group";
import { aiAnswer, aiDownload, aiState, type AIState } from "@/kit/ai";
import { plain, prompt } from "@/kit/answer";
import { openBook, preview } from "@/kit/books";
import { catalog } from "@/kit/catalog";
import { libraryPath } from "@/kit/downloads";
import { search, type Passage } from "@/kit/search";
import { useKit } from "@/kit/store";
import { TryIt } from "@/screens/library";
import { column, space, useColors } from "@/theme";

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

// The documents a book's page view shows: pages and pictures, and on iOS PDFs. Others open in another app.
const SHOWN = /^(html?|png|jpe?g|gif|webp|svg|txt)$/;
const shown = (file?: string) => !file || SHOWN.test(file) || (Platform.OS === "ios" && file === "pdf");

// Ask, as on the kit page: a question, then the best passages from the books on this phone, each opening its page,
// and on a phone with AI built in, its answer from them. The app opens on it, so with no books yet it offers some first.
export function Ask() {
  const c = useColors();
  const { items, cellular, noTryIt } = useKit();
  const { type } = useLocalSearchParams<{ type?: string }>(); // from the Library's search button: ready to type
  const field = useRef<ComponentRef<typeof TextInput>>(null);
  const [ai, setAI] = useState<AIState>("none");
  const [aiError, setAIError] = useState<string>();
  const [question, setQuestion] = useState("");
  const [busy, setBusy] = useState<"searching" | "answering">();
  const [found, setFound] = useState<Results>();
  const mine = Object.entries(items).filter(([id]) => byId.has(id));
  const books = mine.filter(([, it]) => it.status === "ready" && it.file);
  const coming = mine.some(([, it]) => it.status !== "ready" && it.status !== "failed");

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
    setAIError(undefined);
    setAI("downloading");
    aiDownload(cellular)
      .catch((e: { code?: string }) =>
        setAIError(
          e.code === "ERR_NOT_ON_WIFI"
            ? "Connect to Wi-Fi to get the phone's AI, or allow mobile data in Settings."
            : e.code === "ERR_OFFLINE"
              ? "Connect to the internet to get the phone's AI."
              : "The phone's AI didn't download. Try again later.",
        ),
      )
      .finally(() => aiState().then(setAI));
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

  function run(withAI: boolean) {
    const q = question.trim();
    if (!q || busy) return;
    const started = Date.now();
    Keyboard.dismiss(); // out of the way of what's found
    setBusy("searching");
    // After "Searching" shows: the search itself holds up the screen while it reads
    setTimeout(() => {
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

  // A passage opens its page in the book, and a document the book can't show opens in another app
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

  const done = found && !busy;
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[column, styles.page]}
    >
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
      <Group label="Your question">
        <TextInput
          ref={field}
          testID="ask-question"
          value={question}
          onChangeText={setQuestion}
          onSubmitEditing={() => run(ai === "ready")}
          placeholder="Ask anything. e.g. How do I make water safe to drink without a filter?"
          placeholderTextColor={c.mute}
          selectionColor={c.accent}
          cursorColor={c.accent}
          multiline
          submitBehavior="blurAndSubmit"
          returnKeyType="search"
          style={[styles.question, { color: c.ink }]}
        />
      </Group>
      <View style={styles.buttons}>
        {ai === "ready" ? <Button title="Ask the AI" onPress={() => run(true)} testID="ask-ai" /> : null}
        <Button title="Search" plain={ai === "ready"} onPress={() => run(false)} testID="ask-search" />
        {ai === "downloadable" ? <Button title="Get the phone's AI" plain onPress={getAI} testID="ask-get-ai" /> : null}
        <Text style={[styles.hint, { color: c.mute }]}>
          {ai === "ready"
            ? "Search: the best passages from your books in seconds, without the AI. It uses very little power.\n" +
              "Ask the AI: it reads your books and writes an answer, with sources. Slower, and it uses more power than Search."
            : "The best passages from your books in seconds, without the internet. It uses very little power." +
              (ai === "off"
                ? " Turn on Apple Intelligence in the iPhone's Settings and the AI can answer from them too."
                : "") +
              (ai === "downloadable"
                ? " Get the phone's own AI, Google's Gemini Nano, and it can answer from them too." +
                  (cellular ? "" : " It downloads on Wi-Fi, unless you allow mobile data in Settings.")
                : "") +
              (ai === "downloading" ? " The phone's AI can answer from them once it has downloaded." : "")}
        </Text>
        {aiError ? <Text style={[styles.hint, { color: c.mute }]}>{aiError}</Text> : null}
      </View>
      {busy ? (
        <Group>
          <Row
            title={busy === "searching" ? "Searching your books" : "The AI is reading your books"}
            right={<ActivityIndicator color={c.mute} />}
          />
        </Group>
      ) : null}
      {found && (found.answer || found.failed) ? (
        <Group
          label="Answer"
          footer={
            "Answers come from the AI built into this phone reading your books. They can be wrong. Check the " +
            "sources, and follow trained medical help whenever you can reach it."
          }
        >
          <Found source={found.answer ? "The phone's AI · from your books" : undefined} icon="phone">
            <Text style={[styles.answer, { color: c.ink }]} testID="ask-answer">
              {found.answer ?? "The phone's AI didn't answer this one. The passages below are from your books."}
            </Text>
          </Found>
        </Group>
      ) : null}
      {found && (done || busy === "answering") && found.passages.length > 0 ? (
        <Group
          label={found.answer ? "Sources from your library" : "Best passages from your library"}
          footer={done ? `Done in ${found.seconds}s.` : undefined}
        >
          {found.passages.map((p, i) => (
            <Found
              key={`${p.book}${p.page}`}
              testID={`passage-${i}`}
              source={`${p.bookTitle} · on this phone`}
              onPress={() => open(p)}
            >
              <Text style={[styles.title, { color: c.ink }]}>
                {i + 1}. {p.title}
              </Text>
              <Text style={[styles.text, { color: c.mute }]}>{p.text}</Text>
            </Found>
          ))}
        </Group>
      ) : null}
      {done && found.passages.length > 0 && ai === "ready" && !found.answer && !found.failed ? (
        <View style={styles.buttons}>
          <Button
            title="Have the AI answer from these"
            plain
            onPress={() => answer({ ...found, started: Date.now() })}
            testID="ask-answer-these"
          />
        </View>
      ) : null}
      {done && found.passages.length === 0 && !found.answer && !found.failed ? (
        <Group footer={`Done in ${found.seconds}s.`}>
          <Row title="Nothing found" detail="Try other words, or get more books in Settings." />
        </Group>
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.s, paddingBottom: space.xl },
  question: { minHeight: 88, fontSize: 17, padding: space.l, paddingTop: space.m, textAlignVertical: "top" },
  buttons: { marginHorizontal: space.l, marginTop: -space.s, marginBottom: space.xl, gap: space.s },
  hint: { fontSize: 13, lineHeight: 18, marginHorizontal: space.l },
  answer: { fontSize: 17, lineHeight: 24 },
  title: { fontSize: 17, fontWeight: "600" },
  text: { fontSize: 15, lineHeight: 21, marginTop: space.xs },
});
