import { Stack } from "expo-router";

import { useHeader } from "@/components/tab-stack";
import { PlanProvider, useLeaveGuide } from "@/screens/guide";
import { useColors } from "@/theme";

// The download guide: a stack of its own over the app, so its pages push inside it, and leaving it closes them all
export default function GuideLayout() {
  useLeaveGuide();
  const c = useColors();
  const header = useHeader();
  const large = {
    headerLargeTitle: true,
    headerLargeTitleShadowVisible: false,
    headerLargeStyle: header.headerStyle,
    headerLargeTitleStyle: { color: c.ink },
  };
  return (
    <PlanProvider>
      <Stack screenOptions={{ ...header, headerBackButtonDisplayMode: "minimal" }}>
        <Stack.Screen name="index" options={large} />
        <Stack.Screen name="plan" options={large} />
        <Stack.Screen name="place" options={large} />
      </Stack>
    </PlanProvider>
  );
}
