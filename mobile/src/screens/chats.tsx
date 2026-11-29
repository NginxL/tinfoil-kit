import { router, Stack } from "expo-router";
import { Alert, ScrollView, StyleSheet, Text } from "react-native";

import { Group, Row } from "@/components/group";
import { HeaderButton } from "@/components/tab-stack";
import { parts } from "@/kit/answer";
import { chats, openChat, useChats, useOpenChat, type Chat } from "@/kit/chats";
import { column, space, useColors } from "@/theme";

const DAY = 24 * 60 * 60 * 1000;
const midnight = (now: number) => new Date(now).setHours(0, 0, 0, 0);

// The chats by when each was last asked in: today, yesterday, the week before, and earlier
export function grouped(all: Chat[], now = Date.now()): { label: string; chats: Chat[] }[] {
  const today = midnight(now);
  const groups = ["Today", "Yesterday", "Previous 7 days", "Earlier"].map((label) => ({ label, chats: [] as Chat[] }));
  for (const c of all)
    groups[c.updated >= today ? 0 : c.updated >= today - DAY ? 1 : c.updated >= today - 7 * DAY ? 2 : 3].chats.push(c);
  return groups.filter((g) => g.chats.length);
}

// When, as the phone's own lists say it under those headings: the time today and yesterday, the day this week, and the
// date before
export function when(t: number, now = Date.now()): string {
  const today = midnight(now);
  const as = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(undefined, o).format(t);
  if (t >= today - DAY) return as({ hour: "numeric", minute: "2-digit" });
  if (t >= today - 6 * DAY) return as({ weekday: "short" });
  return as({ month: "short", day: "numeric" });
}

// A chat's last answer in a line: its first step or sentence, without the numbers that cite the books
export function gist(chat: Chat): string {
  const t = chat.turns.at(-1);
  if (!t) return "";
  const first = parts(t.answer).find((p) => p.kind !== "warning");
  const line = first ? first.text.replace(/\s?\[\d+\]/g, "") : "";
  if (line) return line;
  if (t.state === "searching" || t.state === "writing") return "Answering…";
  return t.passages.length ? "Passages from your books" : "Nothing in your books on this";
}

// The chats on this phone, newest first. Touch and hold one to delete it. side: in a column beside the open chat, on a
// wide screen, where picking one opens it there
export function ChatList({ side }: { side?: boolean }) {
  const c = useColors();
  const all = useChats();
  const open = useOpenChat();
  const pick = (id: string) => {
    openChat(id);
    if (!side) router.back();
  };
  const remove = (chat: Chat) =>
    Alert.alert(`Delete "${chat.title}"?`, undefined, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Delete",
        style: "destructive",
        onPress: () => {
          if (open === chat.id) openChat(undefined);
          chats.remove(chat.id);
        },
      },
    ]);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[!side && column, styles.page]}>
      {all.length === 0 ? (
        <Text style={[styles.none, { color: c.mute }]}>
          No chats yet. Your questions and their answers stay on this phone.
        </Text>
      ) : null}
      {grouped(all).map((g) => (
        <Group key={g.label} label={g.label}>
          {g.chats.map((chat) => (
            <Row
              key={chat.id}
              testID={`chat-${chat.id}`}
              title={chat.title}
              detail={gist(chat)}
              lines={2}
              chosen={side && chat.id === open}
              right={<Text style={[styles.when, { color: c.mute }]}>{when(chat.updated)}</Text>}
              onPress={() => pick(chat.id)}
              onLongPress={() => remove(chat)}
            />
          ))}
        </Group>
      ))}
    </ScrollView>
  );
}

// The chats, as a screen of their own on a phone
export function Chats() {
  return (
    <>
      <Stack.Screen options={{ title: "Chats" }} />
      <HeaderButton
        icon="compose"
        label="New chat"
        testID="chats-new"
        onPress={() => {
          openChat(undefined);
          router.back();
        }}
      />
      <ChatList />
    </>
  );
}

const styles = StyleSheet.create({
  page: { paddingTop: space.s, paddingBottom: space.xl },
  none: { fontSize: 15, lineHeight: 21, textAlign: "center", paddingHorizontal: space.xl, paddingTop: space.xl },
  when: { fontSize: 15, alignSelf: "flex-start" },
});
