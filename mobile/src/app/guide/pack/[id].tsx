import { useLocalSearchParams } from "expo-router";

import { GuidePack } from "@/screens/guide";

export default function Pack() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <GuidePack id={id} />;
}
