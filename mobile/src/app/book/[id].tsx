import { useLocalSearchParams } from "expo-router";

import { Reader } from "@/screens/reader";

export default function Book() {
  const { id, page, from } = useLocalSearchParams<{ id: string; page?: string; from?: string }>();
  // Back to the part of the app it came from, or to the collection a page of it was opened from
  return <Reader id={id} page={page} back={from === "ask" ? "Ask" : from === "book" ? undefined : "Reading"} />;
}
