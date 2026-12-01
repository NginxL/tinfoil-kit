import { Stack } from "expo-router";

import { useHeader } from "@/components/tab-stack";
import { PlanProvider } from "@/screens/guide";

// The download guide: a stack of its own over the app, so its pages push inside it, and leaving it closes them all
export default function GuideLayout() {
  const header = useHeader();
  return (
    <PlanProvider>
      <Stack screenOptions={{ ...header, headerBackButtonDisplayMode: "minimal" }} />
    </PlanProvider>
  );
}
