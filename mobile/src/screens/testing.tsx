import Constants from "expo-constants";
import { Stack } from "expo-router";
import type { ReactNode } from "react";
import { Alert, Platform, Pressable, ScrollView, Share, StyleSheet, Switch, Text, View } from "react-native";

import { Button } from "@/components/button";
import { Group, Row } from "@/components/group";
import { Icon } from "@/components/icon";
import { popUp, type Need } from "@/kit/permissions";
import { COMMIT, fake, faking, showPanels, unfake, useFakes, usePanels, type Fakes } from "@/kit/qa";
import { sentryOn, testCrash, testError } from "@/kit/sentry";
import { store, useKit } from "@/kit/store";
import { readSettings, useJar } from "@/kit/tips";
import { clearCaches, removeBooks, removeMap } from "@/kit/wipe";
import { column, space, useColors } from "@/theme";

// Each pop-up before the phone asks for a permission (components/permission.tsx), as each platform has them
const TOUR: [Need, boolean][] = [
  ["location", false],
  ["microphone", false],
  ["camera", false],
  [Platform.OS === "ios" ? "network" : "notifications", false],
  ["location", true],
  ["microphone", true],
  ["camera", true],
];

async function tour() {
  for (const [need, off] of TOUR) {
    await popUp(need, off);
    await new Promise((done) => setTimeout(done, 600)); // gone before the next comes, as iOS shows one at a time
  }
}

// What each platform's AI can say it is (modules/kit-files), to pretend: on an iPhone, Apple Intelligence's states,
// and the downloaded AI's on one without it
const AI: [Fakes["ai"], string][] = [
  [undefined, "As it is"],
  ["ready", "Ready, with pretend answers"],
  ["failing", "Ready, but every answer fails"],
  ...(Platform.OS === "ios"
    ? ([
        ["off", "Turned off in the iPhone's Settings"],
        ["downloading", "Apple Intelligence downloading"],
        ["downloadable", "No Apple Intelligence: can download"],
        ["getting", "No Apple Intelligence: downloading"],
      ] as [Fakes["ai"], string][])
    : ([
        ["downloadable", "Can download"],
        ["downloading", "Downloading"],
      ] as [Fakes["ai"], string][])),
  ["none", "None on this phone"],
];

// Talk to type's states (speech.ts), to pretend
const DICTATION: [Fakes["dictation"], string][] = [
  [undefined, "As the phone has it"],
  ["ready", "Ready, with pretend words"],
  ["failing", "Ready, but it stops part way"],
  ["download", "Can download"],
  ["denied", "The microphone not allowed"],
  ["none", "None on this phone"],
];

// The tip jar's store and version, to pretend
const TIPS: [Fakes["tips"], string][] = [
  [undefined, "As they are"],
  ["work", "A pretend store: tips and backing go through"],
  ["fail", "A pretend store: tips and backing fail"],
];
const VERSIONS: [Fakes["tipVersion"], string][] = [
  [undefined, "This phone's own version"],
  ["a", "Version a"],
  ["b", "Version b"],
];

const stand = process.env.EXPO_PUBLIC_KIWIX_CATALOG;

function sure(title: string, message: string, verb: string, act: () => void) {
  Alert.alert(`${title}?`, message, [
    { text: "Cancel", style: "cancel" },
    { text: verb, style: "destructive", onPress: act },
  ]);
}

// The testing menu, hidden in every build (qa.ts): what this build is, pretend states that are hard to make happen on a
// real phone, ways to start over, and what the app keeps. Seven taps on the numbers on the card atop Settings open it.
export function Testing() {
  const c = useColors();
  // eslint-disable-next-line no-restricted-syntax -- the whole state, for What the app keeps at the end
  const kit = useKit((s) => s);
  const fakes = useFakes();
  const jar = useJar();
  // Bug reports are public: the codes that let a phone in stay out of what Send it shares
  const home = kit.home && { ...kit.home, code: "(hidden)", ...(kit.home.key && { key: "(hidden)" }) };
  const hidden = { home, shareCode: kit.shareCode && "(hidden)" };
  const record = JSON.stringify({ ...kit, ...hidden }, null, 2);
  const on = faking(fakes);
  const panels = usePanels();
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={column}>
      <Stack.Screen options={{ title: "Testing" }} />
      {/* First, so the app's back to real in one tap */}
      <Button
        testID="unfake"
        title="Reset all testing settings"
        subtitle={on ? `${on} on now` : "None on now"}
        onPress={on ? unfake : undefined}
        style={styles.reset}
      />
      <Group footer="Each in a magenta box at the top of the screen it changes, so it's clear what's pretend.">
        <Row
          title="Show testing settings on screens"
          right={
            <Switch testID="show-panels" value={panels} onValueChange={showPanels} trackColor={{ true: c.accent }} />
          }
        />
      </Group>
      <Group label="This build">
        <Row
          testID="testing-build"
          title={`Tinfoil Kit ${Constants.expoConfig?.version ?? ""}`}
          detail={`${COMMIT ? `From commit ${COMMIT.slice(0, 7)}` : "Built by hand"}, on ${Platform.OS} ${Platform.Version}`}
        />
        <Row
          title="Downloads from"
          detail={stand ? `Stand-ins at ${new URL(stand).host}` : "The internet: Kiwix, Protomaps and kits"}
        />
      </Group>
      <Group
        label="The phone's AI"
        footer="Pretend answers start after a second, and take a few more to write. Everything pretend lasts until the app closes."
      >
        {AI.map(([value, title]) => (
          <Row
            key={title}
            testID={`ai-${value ?? "real"}`}
            title={title}
            right={fakes.ai === value ? <Icon name="ready" color={c.accent} /> : undefined}
            onPress={() => fake({ ai: value })}
          />
        ))}
      </Group>
      <Group label="Talk to type" footer="For every microphone in the app: Ask's and Send feedback's.">
        {DICTATION.map(([value, title]) => (
          <Row
            key={title}
            testID={`dictation-${value ?? "real"}`}
            title={title}
            right={fakes.dictation === value ? <Icon name="ready" color={c.accent} /> : undefined}
            onPress={() => fake({ dictation: value })}
          />
        ))}
      </Group>
      <Group
        label="Permission pop-ups"
        footer="Each one the app shows before the phone asks for a permission, then after a no, one after another. Their buttons go on to the next, and the phone asks nothing."
      >
        <Row testID="permission-tour" title="Show each pop-up" onPress={() => void tour()} />
      </Group>
      <Group
        label="Tips"
        footer={`Version ${jar.version}: ${jar.ids[0]} to ${jar.ids[jar.ids.length - 1]}, ${jar.yearly[0]} to ${jar.yearly[jar.yearly.length - 1]} and ${jar.backer}, in Settings${jar.library ? " and in Reading" : ""}. The website's settings were read ${kit.tips ? new Date(kit.tips.at).toLocaleString() : "never"}.${kit.backer ? ` This phone backed with ${kit.backer.product}${kit.backer.sent ? ", and sent its spot" : ""}.` : ""}`}
      >
        {TIPS.map(([value, title]) => (
          <Row
            key={title}
            testID={`tips-${value ?? "real"}`}
            title={title}
            right={fakes.tips === value ? <Icon name="ready" color={c.accent} /> : undefined}
            onPress={() => fake({ tips: value })}
          />
        ))}
        {VERSIONS.map(([value, title]) => (
          <Row
            key={title}
            testID={`tip-version-${value ?? "own"}`}
            title={title}
            right={fakes.tipVersion === value ? <Icon name="ready" color={c.accent} /> : undefined}
            onPress={() => fake({ tipVersion: value })}
          />
        ))}
        <Row
          title="The tip card in Reading"
          detail="Whatever the website says, once a book is ready"
          right={
            <Switch
              testID="fake-tip-card"
              value={!!fakes.tipCard}
              onValueChange={(tipCard) => fake({ tipCard: tipCard || undefined })}
              trackColor={{ true: c.accent }}
            />
          }
        />
        <Row
          title="Pretend supporters"
          detail="The Supporters page partly full of made-up backers"
          right={
            <Switch
              testID="fake-supporters"
              value={!!fakes.supporters}
              onValueChange={(supporters) => fake({ supporters: supporters || undefined })}
              trackColor={{ true: c.accent }}
            />
          }
        />
        <Row
          testID="read-settings"
          title="Read the website's settings now"
          onPress={() => readSettings(Date.now(), true)}
        />
        <Row testID="forget-backer" title="Forget this phone's backer purchase" onPress={() => store.forgetBacker()} />
      </Group>
      <Group label="Pretend">
        <Row
          title="The phone is full"
          detail="Books and maps say there's no room"
          right={
            <Switch
              testID="fake-full"
              value={!!fakes.full}
              onValueChange={(full) => fake({ full })}
              trackColor={{ true: c.accent }}
            />
          }
        />
        <Row
          title="Downloads fail"
          detail="Books and maps fail as they start"
          right={
            <Switch
              testID="fake-failing"
              value={!!fakes.failing}
              onValueChange={(failing) => fake({ failing })}
              trackColor={{ true: c.accent }}
            />
          }
        />
        <Row
          title="No internet"
          detail="Every part of the app looks as it does offline, though downloads go on"
          right={
            <Switch
              testID="fake-offline"
              value={!!fakes.offline}
              onValueChange={(offline) => fake({ offline })}
              trackColor={{ true: c.accent }}
            />
          }
        />
        <Row
          title="A kit takes no codes"
          detail="As after 100 wrong ones. A phone it let in still copies."
          right={
            <Switch
              testID="fake-locked"
              value={!!fakes.locked}
              onValueChange={(locked) => fake({ locked })}
              trackColor={{ true: c.accent }}
            />
          }
        />
        <Row
          title="Copies aren't the original"
          detail="Each copied book fails its check against Kiwix's once online"
          right={
            <Switch
              testID="fake-differs"
              value={!!fakes.differs}
              onValueChange={(differs) => fake({ differs })}
              trackColor={{ true: c.accent }}
            />
          }
        />
      </Group>
      <Group
        label="Crash reports"
        footer={
          !sentryOn()
            ? "This build sends nothing to Sentry."
            : kit.crashReports === false
              ? "Crash reports are off in Settings, so these go nowhere."
              : "Each reaches Sentry within a minute. A crash's report goes when the app opens again."
        }
      >
        <Row testID="test-error" title="Send a test error" onPress={testError} />
        <Row
          testID="test-crash"
          title="Crash the app"
          detail="In the phone's own code, not the app's JavaScript"
          onPress={() => sure("Crash the app", "It closes at once.", "Crash", testCrash)}
        />
      </Group>
      <Group label="Start over">
        <Row
          testID="first-screen"
          title="Show the intro"
          detail="The first slides again. Keeps the books and map."
          onPress={() => sure("Show the intro", "Books and the map stay.", "Show it", () => store.startOver(true))}
        />
        <Row
          title="Remove every book"
          detail="And stops their downloads"
          onPress={() =>
            sure("Remove every book", "Their files are deleted from this phone.", "Remove", () => removeBooks())
          }
        />
        <Row
          testID="remove-map"
          title="Remove the map"
          detail="And directions, and stops their downloads"
          onPress={() =>
            sure("Remove the map", "The map's and directions' files are deleted from this phone.", "Remove", removeMap)
          }
        />
        <Row
          title="Forget the kit or phone"
          detail={kit.home ? kit.home.name : "None found yet"}
          onPress={() =>
            sure("Forget the kit or phone", "Its address, code and key are forgotten.", "Forget", () =>
              store.setHome(undefined),
            )
          }
        />
        <Row
          testID="clear-caches"
          title="Clear the caches"
          detail="Files opened from books, and other leftovers"
          onPress={() => sure("Clear the caches", "Books, the map and settings stay.", "Clear", clearCaches)}
        />
      </Group>
      <Group label="What the app keeps">
        <Row title="Send it" detail="To paste into a bug report" onPress={() => Share.share({ message: record })} />
        <Text selectable style={[styles.record, { color: c.ink }]}>
          {record}
        </Text>
      </Group>
    </ScrollView>
  );
}

// The testing settings on the screen they change, when the menu says to show them: in magenta, a color the app never
// uses, so nobody takes them for the app's own
export const MAGENTA = "#E600E6";

export function TestingPanel({ children, testID }: { children: ReactNode; testID?: string }) {
  const c = useColors();
  if (!usePanels()) return null;
  return (
    <View testID={testID} style={[styles.panel, { backgroundColor: c.cell }]}>
      <View style={styles.panelHead}>
        <Icon name="wrench" color={MAGENTA} size={16} />
        <Text style={styles.panelTitle}>Testing</Text>
        <Text style={[styles.panelNote, { color: c.mute }]}>Pretend, from the testing menu</Text>
      </View>
      {children}
    </View>
  );
}

// One of a few, as chips
export function TestingChoice<T>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: [T, string][];
  value: T;
  onChange(v: T): void;
}) {
  const c = useColors();
  return (
    <View style={styles.choice}>
      <Text style={[styles.label, { color: c.ink }]}>{label}</Text>
      <View style={styles.chips}>
        {options.map(([v, title]) => {
          const chosen = v === value;
          return (
            <Pressable
              key={title}
              accessibilityRole="radio"
              accessibilityState={{ checked: chosen }}
              onPress={() => onChange(v)}
              style={[styles.chip, chosen && { backgroundColor: MAGENTA }]}
            >
              <Text style={[styles.chipText, { color: chosen ? "#FFFFFF" : MAGENTA }]}>{title}</Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}

export function TestingSwitch({
  label,
  value,
  onChange,
}: {
  label: string;
  value: boolean;
  onChange(on: boolean): void;
}) {
  const c = useColors();
  return (
    <View style={styles.toggle}>
      <Text style={[styles.label, styles.fill, { color: c.ink }]}>{label}</Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: MAGENTA }} />
    </View>
  );
}

export function TestingAction({ title, onPress }: { title: string; onPress(): void }) {
  return (
    <Pressable accessibilityRole="button" onPress={onPress} style={styles.action}>
      <Text style={[styles.chipText, { color: MAGENTA }]}>{title}</Text>
    </Pressable>
  );
}

const STORE: [Fakes["tips"], string][] = [
  [undefined, "The real store"],
  ["work", "Go through"],
  ["fail", "Fail"],
];
const VERSION: [Fakes["tipVersion"], string][] = [
  [undefined, "This phone's"],
  ["a", "a"],
  ["b", "b"],
];

// Support Tinfoil Kit's: the store, the version, and this phone's backer purchase
export function TipsPanel() {
  const fakes = useFakes();
  return (
    <TestingPanel testID="panel-tips">
      <TestingChoice label="Tips and backing" options={STORE} value={fakes.tips} onChange={(tips) => fake({ tips })} />
      <TestingChoice
        label="Version"
        options={VERSION}
        value={fakes.tipVersion}
        onChange={(tipVersion) => fake({ tipVersion })}
      />
      <TestingAction title="Forget this phone's backer purchase" onPress={() => store.forgetBacker()} />
    </TestingPanel>
  );
}

export function SupportersPanel() {
  const fakes = useFakes();
  return (
    <TestingPanel testID="panel-supporters">
      <TestingSwitch
        label="Pretend supporters"
        value={!!fakes.supporters}
        onChange={(on) => fake({ supporters: on || undefined })}
      />
    </TestingPanel>
  );
}

// Reading's tip card, at its end
export function TipCardPanel() {
  const fakes = useFakes();
  return (
    <TestingPanel testID="panel-tip-card">
      <TestingSwitch
        label="Show the tip card, whatever the website says"
        value={!!fakes.tipCard}
        onChange={(on) => fake({ tipCard: on || undefined })}
      />
    </TestingPanel>
  );
}

// Ask's: the phone's AI, and its microphone
export function AskPanel() {
  const fakes = useFakes();
  return (
    <TestingPanel testID="panel-ask">
      <TestingChoice label="The phone's AI" options={AI} value={fakes.ai} onChange={(ai) => fake({ ai })} />
      <TestingChoice
        label="Talk to type"
        options={DICTATION}
        value={fakes.dictation}
        onChange={(dictation) => fake({ dictation })}
      />
    </TestingPanel>
  );
}

// Send feedback's microphone
export function TalkPanel() {
  const fakes = useFakes();
  return (
    <TestingPanel testID="panel-talk">
      <TestingChoice
        label="Talk to type"
        options={DICTATION}
        value={fakes.dictation}
        onChange={(dictation) => fake({ dictation })}
      />
    </TestingPanel>
  );
}

// Where books and the map download: Downloads, Reading and the map's places
export function DownloadsPanel() {
  const fakes = useFakes();
  return (
    <TestingPanel testID="panel-downloads">
      <TestingSwitch label="The phone is full" value={!!fakes.full} onChange={(full) => fake({ full })} />
      <TestingSwitch label="Downloads fail" value={!!fakes.failing} onChange={(failing) => fake({ failing })} />
      <TestingSwitch label="No internet" value={!!fakes.offline} onChange={(offline) => fake({ offline })} />
    </TestingPanel>
  );
}

// Copy from a kit's: finding one, and checking what's copied
export function KitPanel() {
  const fakes = useFakes();
  return (
    <TestingPanel testID="panel-kit">
      <TestingSwitch label="A kit takes no codes" value={!!fakes.locked} onChange={(locked) => fake({ locked })} />
      <TestingSwitch
        label="Copies aren't the original"
        value={!!fakes.differs}
        onChange={(differs) => fake({ differs })}
      />
    </TestingPanel>
  );
}

const styles = StyleSheet.create({
  reset: { marginHorizontal: space.l, marginTop: space.s, marginBottom: space.m },
  panel: {
    marginHorizontal: space.l,
    marginBottom: space.m,
    padding: space.m,
    gap: space.s,
    borderRadius: 12,
    borderWidth: 2,
    borderStyle: "dashed",
    borderColor: MAGENTA,
  },
  panelHead: { flexDirection: "row", alignItems: "center", gap: 6 },
  panelTitle: { color: MAGENTA, fontSize: 13, fontWeight: "800", textTransform: "uppercase", letterSpacing: 0.5 },
  panelNote: { fontSize: 12, flexShrink: 1 },
  choice: { gap: 6 },
  label: { fontSize: 14, fontWeight: "600" },
  fill: { flex: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { borderWidth: 1.5, borderColor: MAGENTA, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 6 },
  chipText: { fontSize: 14, fontWeight: "600" },
  toggle: { flexDirection: "row", alignItems: "center", gap: space.s },
  action: {
    alignSelf: "flex-start",
    borderWidth: 1.5,
    borderColor: MAGENTA,
    borderRadius: 999,
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  record: {
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    fontSize: 11,
    padding: space.m,
  },
});
