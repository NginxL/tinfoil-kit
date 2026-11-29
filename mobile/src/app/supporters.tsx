import { Stack, useLocalSearchParams } from "expo-router";

import { Supporters } from "@/screens/supporters";

// Back to where it was opened: iOS would otherwise name the route group, "(tabs)"
export default function SupportersScreen() {
  const { from } = useLocalSearchParams<{ from?: string }>();
  return (
    <>
      {from === "settings" ? <Stack.Screen options={{ headerBackTitle: "Settings" }} /> : null}
      <Supporters />
    </>
  );
}
