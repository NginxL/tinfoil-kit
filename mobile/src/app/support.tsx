import { Stack, useLocalSearchParams } from "expo-router";

import { Support } from "@/screens/support";

// Back to where it was opened: iOS would otherwise name the route group, "(tabs)"
export default function SupportScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  return (
    <>
      <Stack.Screen options={{ headerBackTitle: from === "library" ? "Library" : "Settings" }} />
      <Support />
    </>
  );
}
