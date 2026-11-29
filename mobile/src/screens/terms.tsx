import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { Linking, ScrollView, StyleSheet, Text, View } from "react-native";

import { PageEnd } from "@/components/group";
import { column, space, useColors } from "@/theme";

const EMAIL = "hello@tudorcityventures.com";
const PRIVACY = "https://tinfoilkit.com/privacy";

// Terms and privacy, from Settings: what Tinfoil Kit is, that it isn't medical advice and can be wrong, that it comes
// without warranty, as its license says, and where the privacy page is. A lawyer reads these before the app is public.
export function Terms() {
  const c = useColors();
  const link = (url: string, words: string) => (
    <Text accessibilityRole="link" style={{ color: c.accent }} onPress={() => Linking.openURL(url)}>
      {words}
    </Text>
  );
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={[column, styles.page]}>
      <Stack.Screen options={{ title: "Terms and privacy", headerLargeTitle: false }} />
      <Section title="What it is">
        An offline reference for emergencies. It downloads books from the people who publish them, and answers questions
        with an AI that runs on your phone.
      </Section>
      <Section title="Not medical advice">
        Tinfoil Kit is not a medical device and does not diagnose, treat, cure, or prevent any medical condition. For
        medical advice, diagnosis or treatment, see a doctor or other qualified professional. In an emergency, call your
        local emergency number if you can.
      </Section>
      <Section title="It can be wrong">
        The AI and the books can be wrong, out of date, or wrong for your situation. Use it only when you can&apos;t get
        better help, and at your own risk.
      </Section>
      <Section title="No warranty">
        Tinfoil Kit is free and open source, provided as is, without warranty of any kind, as its license (GPL-3.0)
        says. As far as the law allows, Tudor City Ventures isn&apos;t liable for harm from using it.
      </Section>
      <Section title="Privacy">
        What you read, search for and ask stays on this phone, unless you send it in feedback or a report. What the app
        sends, and when: {link(PRIVACY, "tinfoilkit.com/privacy")}.
      </Section>
      <Section title="Contact">{link(`mailto:${EMAIL}`, EMAIL)}</Section>
      <PageEnd />
    </ScrollView>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  const c = useColors();
  return (
    <View style={styles.section}>
      <Text accessibilityRole="header" style={[styles.title, { color: c.ink }]}>
        {title}
      </Text>
      <Text style={[styles.text, { color: c.ink }]}>{children}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  page: { paddingHorizontal: space.l, paddingTop: space.l, paddingBottom: space.xl, gap: space.l },
  section: { gap: space.xs },
  title: { fontSize: 17, fontWeight: "600" },
  text: { fontSize: 16, lineHeight: 23 },
});
