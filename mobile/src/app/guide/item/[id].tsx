import { useLocalSearchParams } from "expo-router";

import { Download } from "@/screens/downloads";

// A download's page, in the guide: its button adds it to the guide's downloads or leaves it out
export default function Item() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return <Download id={id} />;
}
