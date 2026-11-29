import Constants from "expo-constants";
import { Stack } from "expo-router";
import { Alert, Platform, ScrollView, Share, StyleSheet, Switch, Text } from "react-native";

import { Group, Row } from "@/components/group";
import { Icon } from "@/components/icon";
import { popUp, type Need } from "@/kit/permissions";
import { COMMIT, fake, useFakes, type Fakes } from "@/kit/qa";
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
// real phone, ways to start over, and what the app keeps. Seven taps on This phone in Settings open it.
export function Testing() {
  const c = useColors();
  const kit = useKit();
  const fakes = useFakes();
  const jar = useJar();
  // Bug reports are public: the codes that let a phone in stay out of what Send it shares
  const home = kit.home && { ...kit.home, code: "(hidden)", ...(kit.home.key && { key: "(hidden)" }) };
  const hidden = { home, shareCode: kit.shareCode && "(hidden)" };
  const record = JSON.stringify({ ...kit, ...hidden }, null, 2);
  return (
    <ScrollView contentInsetAdjustmentBehavior="automatic" contentContainerStyle={column}>
      <Stack.Screen options={{ title: "Testing", headerLargeTitle: false }} />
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
          detail="The first slides, then the download guide. Keeps the books and map."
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

const styles = StyleSheet.create({
  record: {
    fontFamily: Platform.select({ ios: "Menlo", default: "monospace" }),
    fontSize: 11,
    padding: space.m,
  },
});
