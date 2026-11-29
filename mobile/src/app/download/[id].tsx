import { useLocalSearchParams } from "expo-router";

import { Download } from "@/screens/downloads";

export default function Item() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Download id={id} />;
}
