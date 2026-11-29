import { router, Stack } from "expo-router";
import { useState } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { Button } from "@/components/button";
import { useOffline } from "@/components/group";
import { Icon } from "@/components/icon";
import { sendFeedback } from "@/kit/sentry";
import { useDictation, type Dictation } from "@/kit/speech";
import { column, radius, space, useColors } from "@/theme";

const EMAIL = "hello@tudorcityventures.com";

// The line under the microphone
const HINT: Record<Dictation, string> = {
  checking: "",
  unsupported: "",
  "needs-model": "Tap to let your phone turn what you say into text. It downloads what it needs, once.",
  downloading: "Your phone is downloading what it needs to turn what you say into text.",
  idle: "Tap and say what works, what doesn't and what you'd like.",
  asking: "",
  listening: "Listening. Tap when you're done.",
  denied: "Tinfoil Kit can't use the microphone. You can allow it in Settings.",
  error: "It stopped listening. Tap to try again, or type.",
};

const joined = (before: string, words: string) =>
  before.trim() && words ? `${before.trimEnd()} ${words}` : before + words;

// Send feedback, from Settings: say it, which the phone turns into text (speech.ts), or type it, then read it over and
// send it to Sentry (sentry.ts), with the app's version and the phone's model and system
export function Feedback() {
  const c = useColors();
  const offline = useOffline();
  const [draft, setDraft] = useState("");
  const [typing, setTyping] = useState(false);
  const [sent, setSent] = useState(false);
  const talk = useDictation((words) => setDraft((d) => joined(d, words)));
  const listening = talk.state === "listening";
  const waiting = talk.state === "asking" || talk.state === "downloading";
  const mic = talk.state !== "checking" && talk.state !== "unsupported";
  const shown = listening ? joined(draft, talk.text) : draft;
  const box = typing || shown.length > 0 || talk.state === "unsupported";
  const ready = draft.trim().length > 0 && !listening;

  if (sent)
    return (
      <View style={[column, styles.thanks]} testID="feedback-sent">
        <Stack.Screen options={{ title: "Send feedback", headerLargeTitle: false }} />
        <Icon name="ready" color={c.accent} size={44} />
        <Text style={[styles.title, { color: c.ink }]}>Thank you</Text>
        <Text style={[styles.lede, { color: c.mute }]}>
          {offline ? "It goes once the phone is online." : "It's on its way."}
        </Text>
        <Button testID="feedback-done" title="Done" onPress={() => router.back()} style={styles.done} />
      </View>
    );

  return (
    <ScrollView
      keyboardShouldPersistTaps="handled"
      contentInsetAdjustmentBehavior="automatic"
      contentContainerStyle={[column, styles.page]}
    >
      <Stack.Screen options={{ title: "Send feedback", headerLargeTitle: false }} />
      {mic ? (
        <View style={styles.talk}>
          <Pressable
            testID="feedback-mic"
            accessibilityRole="button"
            accessibilityLabel={listening ? "Stop listening" : "Talk"}
            accessibilityState={{ busy: waiting }}
            disabled={waiting}
            onPress={listening ? talk.stop : talk.start}
            style={({ pressed }) => [
              styles.mic,
              { backgroundColor: c.accent, opacity: pressed && Platform.OS !== "android" ? 0.8 : 1 },
              listening && { boxShadow: `0px 0px 0px 10px ${c.tint}` },
            ]}
          >
            {waiting ? (
              <ActivityIndicator color={c.onAccent} />
            ) : (
              <Icon name={listening ? "stop" : "mic"} color={c.onAccent} size={listening ? 28 : 40} />
            )}
          </Pressable>
          <Text testID="feedback-hint" style={[styles.hint, { color: c.mute }]}>
            {talk.state === "idle" && draft ? "Tap to say more." : HINT[talk.state]}
          </Text>
          {talk.state === "denied" ? (
            <Button plain testID="feedback-settings" title="Open Settings" onPress={() => Linking.openSettings()} />
          ) : null}
          {box ? null : <Button plain testID="feedback-type" title="Type instead" onPress={() => setTyping(true)} />}
        </View>
      ) : null}
      {box ? (
        <>
          <TextInput
            testID="feedback-text"
            accessibilityLabel="Your feedback"
            value={shown}
            onChangeText={setDraft}
            editable={!listening}
            autoFocus={typing || talk.state === "unsupported"}
            multiline
            maxLength={4000}
            placeholder="What works, what doesn't and what you'd like"
            placeholderTextColor={c.mute}
            selectionColor={c.accent}
            cursorColor={c.accent}
            style={[styles.box, { backgroundColor: c.cell, color: c.ink }]}
          />
          <Button
            testID="feedback-send"
            title="Send"
            dim={!ready}
            onPress={
              ready
                ? () => {
                    sendFeedback(draft.trim());
                    setSent(true);
                  }
                : undefined
            }
          />
        </>
      ) : null}
      <Text style={[styles.footer, { color: c.mute }]}>
        It goes with the app&apos;s version and the phone&apos;s model and system, and nothing that says who you are.
        For an answer, write to{" "}
        <Text style={{ color: c.accent }} onPress={() => Linking.openURL(`mailto:${EMAIL}`)}>
          {EMAIL}
        </Text>
        .
      </Text>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.l, paddingTop: space.l, paddingBottom: space.xl, gap: space.l },
  talk: { alignItems: "center", gap: space.m, marginVertical: space.l },
  mic: { width: 96, height: 96, borderRadius: 48, alignItems: "center", justifyContent: "center" },
  hint: { fontSize: 15, lineHeight: 21, textAlign: "center", minHeight: 42, marginHorizontal: space.l },
  box: {
    minHeight: 160,
    borderRadius: radius.group,
    borderCurve: "continuous",
    padding: space.l,
    fontSize: 17,
    lineHeight: 23,
    textAlignVertical: "top",
  },
  footer: { fontSize: 13, lineHeight: 18 },
  thanks: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.s, padding: space.xl },
  title: {
    fontSize: 26,
    fontWeight: Platform.OS === "android" ? "400" : "700",
    textAlign: "center",
    marginTop: space.s,
  },
  lede: { fontSize: 16, lineHeight: 22, textAlign: "center" },
  done: { marginTop: space.l, alignSelf: "stretch" },
});
