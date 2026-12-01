// Directions and search on the map, from the place's road data on the phone (roads.ts): the search screen, which
// finds addresses, places and the nearest of a kind; what it found, on the map, with the way there by car, bike or on
// foot and each turn; following along it, with each turn said as it comes; and the road data's download.
import {
  GeoJSONSource,
  Layer,
  LocationManager,
  type CameraRef,
  type GeolocationPosition,
} from "@maplibre/maplibre-react-native";
import { activateKeepAwakeAsync, deactivateKeepAwake } from "expo-keep-awake";
import { router, Stack, useLocalSearchParams } from "expo-router";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import {
  ActivityIndicator,
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import type { SearchBarCommands } from "react-native-screens";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import {
  canPrint,
  followGPS,
  printHTML,
  roadsBuilding,
  roadsNearest,
  roadsRoute,
  roadsSearch,
  speak,
  stopSpeaking,
  type Following,
  type Found,
  type LonLat,
  type Route,
  type RouteMode,
  type RouteStep,
} from "../../modules/kit-files";

import { Button } from "@/components/button";
import { Group, Kicker, Prep, Row, useOffline } from "@/components/group";
import { Icon, type icons } from "@/components/icon";
import { Progress } from "@/components/progress";
import { size } from "@/kit/format";
import { allow } from "@/kit/permissions";
import { place, within, type Place } from "@/kit/places";
import { directionsPage } from "@/kit/print";
import {
  distance,
  follow,
  foundLine,
  foundName,
  getTrip,
  guide,
  here,
  instruction,
  minutes,
  roadsFile,
  sawHere,
  setTrip,
  type Fix,
  type Followed,
  type Trip,
} from "@/kit/roads";
import { ROADS, roadsLine, timeLeft } from "@/kit/status";
import { store, useKit, type RoadsDownload } from "@/kit/store";
import { column, COLUMN, radius, space, useColors } from "@/theme";

type IconName = keyof typeof icons;

// The kit page's Nearest, with the tags each is found by (roads.c's KIT)
const KINDS: { id: string; label: string; icon: IconName; tags: string[] }[] = [
  { id: "hospital", label: "Hospitals", icon: "hospital", tags: ["amenity=hospital"] },
  {
    id: "urgent_care",
    label: "Urgent care",
    icon: "doctor",
    tags: ["amenity=clinic", "amenity=doctors", "healthcare=urgent_care"],
  },
  { id: "pharmacy", label: "Pharmacies", icon: "pharmacy", tags: ["amenity=pharmacy", "shop=chemist"] },
  { id: "police", label: "Police", icon: "police", tags: ["amenity=police"] },
  { id: "fire_station", label: "Fire stations", icon: "fire", tags: ["amenity=fire_station"] },
  {
    id: "shelter",
    label: "Shelters",
    icon: "shelter",
    tags: ["amenity=shelter", "emergency=assembly_point", "social_facility=shelter"],
  },
  { id: "gas", label: "Gas stations", icon: "gas", tags: ["amenity=fuel"] },
  {
    id: "grocery",
    label: "Groceries",
    icon: "grocery",
    tags: ["shop=supermarket", "shop=grocery", "shop=convenience"],
  },
  { id: "hardware", label: "Hardware stores", icon: "hardware", tags: ["shop=hardware", "shop=doityourself"] },
  {
    id: "drinking_water",
    label: "Drinking water",
    icon: "water",
    tags: ["amenity=drinking_water", "man_made=water_well"],
  },
];

const MODES: { mode: RouteMode; label: string; icon: IconName; by: string }[] = [
  { mode: "car", label: "Car", icon: "car", by: "by car" },
  { mode: "bike", label: "Bike", icon: "bike", by: "by bike" },
  { mode: "foot", label: "Walk", icon: "walk", by: "on foot" },
];

const iconOf = (f: Found): IconName =>
  f.kind === "address" ? "home" : (KINDS.find((k) => k.tags.includes(f.cat))?.icon ?? "place");

// Asked the first time the person wants to know where they are, after the pop-up that says why
export const allowed = () => allow("location", () => LocationManager.requestPermissions());

// Where the person is, from the phone's next fix: "off" when they said no, "lost" when it can't tell in a while
async function whereAmI(seconds = 30): Promise<LonLat | "off" | "lost"> {
  if (!(await allowed())) return "off";
  return new Promise((resolve) => {
    const done = (at: LonLat | "lost") => {
      clearTimeout(timer);
      LocationManager.removeListener(got);
      resolve(at);
    };
    const got = (at: GeolocationPosition) => done([at.coords.longitude, at.coords.latitude]);
    const timer = setTimeout(() => done("lost"), seconds * 1000);
    LocationManager.addListener(got);
  });
}

// How far the phone has got preparing the road data, 0 to 1, while it is
function usePreparing(on: boolean): number | undefined {
  const [done, setDone] = useState<number>();
  useEffect(() => {
    if (!on) return;
    const every = setInterval(() => setDone(roadsBuilding()), 1000);
    return () => clearInterval(every);
  }, [on]);
  return on ? done : undefined;
}

// ------------------------------------------------------------------------------------------------ the road data

// Directions for a place: what they are and a way to get them, or how their download is going, with a way to stop it
export function RoadsPrep({ p, d }: { p: Place; d?: RoadsDownload }) {
  const offline = useOffline();
  const done = usePreparing(d?.status === "preparing");
  if (!d)
    return (
      <Prep
        testID="roads-prep"
        title="Directions and search"
        text={
          `Find addresses and places in ${p.name}, and the way there by car, bike or on foot, without the internet. ` +
          `They take about ${size(p.roadsMb * 1e6)} on your phone.`
        }
      >
        <Button testID="roads-get" title="Get directions" onPress={() => store.getRoads(p.id)} />
      </Prep>
    );
  const failed = d.status === "failed";
  const waiting = d.status === "queued" || d.waiting === "map";
  const paused = !failed && !waiting && (offline || !!d.waiting);
  const going = d.status === "downloading" || d.status === "preparing";
  const value =
    d.status === "preparing" ? Math.floor(100 * (done ?? 0)) : d.total ? Math.floor((100 * d.received) / d.total) : 0;
  return (
    <>
      <Group footer="Directions download only while the app is open, and keep your screen on until they're ready.">
        <Row
          testID="roads-download"
          above={
            <Kicker
              text={
                failed
                  ? "Stopped"
                  : waiting
                    ? "Waiting"
                    : paused
                      ? "Paused"
                      : d.status === "downloading"
                        ? "Downloading"
                        : "Preparing"
              }
              tone={failed ? "stopped" : paused || waiting ? "paused" : undefined}
            />
          }
          title={`Directions for ${p.name}`}
          detail={roadsLine(d, timeLeft(ROADS, d.received, d.total), done)}
          below={going && !paused ? <Progress value={value} moving /> : null}
          onPress={failed ? () => store.getRoads(p.id) : undefined}
        />
      </Group>
      <View style={styles.stop}>
        <Button testID="roads-stop" plain title="Stop" onPress={() => store.stopRoads()} />
      </View>
    </>
  );
}

// Over the map while the road data downloads or is prepared, after the map's own download
export function RoadsNote({ p, style }: { p: Place; style: StyleProp<ViewStyle> }) {
  const c = useColors();
  const d = useKit((s) => s.roadsDownload);
  const mapDownload = useKit((s) => s.mapDownload);
  const done = usePreparing(d?.status === "preparing");
  if (!d || d.place !== p.id || mapDownload) return null;
  return (
    <Pressable
      testID="roads-note"
      onPress={d.status === "failed" ? () => store.getRoads(d.place) : undefined}
      style={style}
    >
      <Text style={{ color: c.ink }}>Directions: {roadsLine(d, timeLeft(ROADS, d.received, d.total), done)}</Text>
    </Pressable>
  );
}

// ------------------------------------------------------------------------------------------------ search

// A screen over the map: addresses, places and streets that match what's typed, or the nearest of a kind. ?for=from
// picks where directions start.
export function MapSearch() {
  const c = useColors();
  const map = useKit((s) => s.map);
  const roads = useKit((s) => s.roads);
  const roadsDownload = useKit((s) => s.roadsDownload);
  const start = useLocalSearchParams<{ for?: string }>().for === "from";
  const p = map ? place(map.place) : undefined;
  const ready = !!p && roads?.place === p.id;
  const bar = useRef<SearchBarCommands>(null);
  const [typed, setTyped] = useState("");
  const words = typed.trim();
  const kind = KINDS.find((k) => k.label.toLowerCase() === words.toLowerCase());
  const [found, setFound] = useState<{ words: string; list: Found[]; error?: string }>();
  // Best first, and nearest first among equals: near the person, if the map found them in its place, or near its home
  const near = useMemo<{ at: LonLat; you: boolean } | undefined>(() => {
    if (!p) return undefined;
    const at = here();
    return at && within(p, at) ? { at, you: true } : { at: [p.home.lon, p.home.lat], you: false };
  }, [p]);

  // iOS's search bar takes the keyboard once the screen is in; Android's opens with it
  useEffect(() => {
    if (Platform.OS !== "ios") return;
    const soon = setTimeout(() => bar.current?.focus(), 500);
    return () => clearTimeout(soon);
  }, []);

  useEffect(() => {
    const file = roadsFile();
    if (!ready || !file || !words || !near) return;
    let on = true;
    (kind ? roadsNearest(file, kind.id, near.at, 20) : roadsSearch(file, words, near.at, 20))
      .then((list) => on && setFound({ words, list }))
      .catch((e: Error) => on && setFound({ words, list: [], error: e.message }));
    return () => {
      on = false;
    };
  }, [ready, words, kind, near]);

  const pick = (f?: Found) => {
    const trip = getTrip();
    setTrip(start ? { ...trip, from: f } : { mode: trip.mode, to: f });
    bar.current?.blur(); // the keyboard away, not left over the map on Android
    router.back();
  };
  // A kind of place, as if typed, with the keyboard put away so that the whole list shows
  const nearest = (label: string) => {
    setTyped(label);
    bar.current?.setText(label);
    bar.current?.blur();
  };
  const list = found && found.words === words ? found : undefined;

  return (
    <>
      <Stack.Screen
        options={{
          title: start ? "Start from" : "Search",
          headerSearchBarOptions: {
            ref: bar,
            placeholder: p ? `Address or place in ${p.name}` : "Address or place", // so it says what it finds
            autoFocus: true,
            hideWhenScrolling: false,
            obscureBackground: false,
            // iOS's bar keeps the title as the search goes on: a search still on as its screen closes, with the bar
            // hidden for it, leaves iOS's own bar over the map, with the map's title
            hideNavigationBar: false,
            tintColor: c.accent,
            // iOS draws its own field, light or dark with the phone; Android's would be dark on a dark field
            ...(Platform.OS === "android" && { textColor: c.ink, hintTextColor: c.mute, headerIconColor: c.mute }),
            onChangeText: (e) => setTyped(e.nativeEvent.text),
          },
        }}
      />
      <ScrollView
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[column, styles.list]}
      >
        {!p ? null : !ready ? (
          <RoadsPrep p={p} d={roadsDownload?.place === p.id ? roadsDownload : undefined} />
        ) : !words ? (
          <>
            {start ? (
              <Group>
                <Row testID="from-here" icon="locate" title="Where you are" onPress={() => pick(undefined)} />
              </Group>
            ) : null}
            <Group label={near?.you ? "Nearest to you" : `Nearest to ${p.home.label}`}>
              {KINDS.map((k) => (
                <Row
                  key={k.id}
                  testID={`nearest-${k.id}`}
                  icon={k.icon}
                  title={k.label}
                  onPress={() => nearest(k.label)}
                />
              ))}
            </Group>
          </>
        ) : list && !list.list.length ? (
          <Group>
            <Row
              title={list.error ? "Search isn't working right now" : "Nothing by that name"}
              detail={list.error ?? "Try a street, a town or a kind of place, like pharmacy."}
            />
          </Group>
        ) : found?.list.length ? (
          <Group label={kind ? (near?.you ? "Nearest to you" : `Nearest to ${p.home.label}`) : undefined}>
            {found.list.map((f, i) => (
              <Row
                key={`${f.lat},${f.lon},${i}`}
                testID={`found-${i}`}
                icon={iconOf(f)}
                title={foundName(f)}
                detail={foundLine(f, p.imperial)}
                onPress={() => pick(f)}
              />
            ))}
          </Group>
        ) : null}
      </ScrollView>
    </>
  );
}

// ------------------------------------------------------------------------------------------------ the way there

export type Way =
  | { status: "finding"; what: "you" | "way" }
  | { status: "shown"; route: Route }
  | { status: "failed"; why: "off" | "lost" | "outside" | "from" | "to" | "none" | "error"; message?: string };

// The way to the trip's place, once the person asks for it: from where they are, or the start they picked. Found again
// when where to, where from or how changes, or the person asks again, but not when they start following it.
export function useWay(p: Place | undefined, trip: Trip): Way | undefined {
  const { to, from, going, mode, again } = trip;
  const key = to && going ? [to.lon, to.lat, from?.lon, from?.lat, mode, again].join() : undefined;
  const [found, setFound] = useState<{ key: string; way: Way }>();
  useEffect(() => {
    const file = roadsFile();
    if (!p || !to || !going || !file || !key) return;
    let on = true;
    const show = (way: Way) => on && setFound({ key, way });
    (async () => {
      let start: LonLat = from ? [from.lon, from.lat] : [p.home.lon, p.home.lat];
      if (!from) {
        const at = await whereAmI();
        if (at === "off" || at === "lost") return show({ status: "failed", why: at });
        sawHere(at);
        if (!within(p, at)) return show({ status: "failed", why: "outside" });
        start = at;
        show({ status: "finding", what: "way" });
      }
      const r = await roadsRoute(file, start, [to.lon, to.lat], mode);
      show("error" in r ? { status: "failed", why: r.error } : { status: "shown", route: r });
    })().catch((e: Error) => show({ status: "failed", why: "error", message: e.message }));
    return () => {
      on = false;
    };
  }, [p, key, to, from, going, mode]);
  if (!p || !key) return undefined;
  return found?.key === key ? found.way : { status: "finding", what: from ? "way" : "you" };
}

// Words said one at a time in the phone's own voice, unless directions are quiet: words that come while others are
// being said wait for them, and newer words take the place of any still waiting
function speaker() {
  let busy = false;
  let waiting: string | undefined;
  let stopped = false;
  const go = async () => {
    busy = true;
    for (let words = waiting; words !== undefined && !stopped; words = waiting) {
      waiting = undefined;
      if (!store.get().quiet) await speak(words);
    }
    busy = false;
  };
  return {
    say(words: string) {
      waiting = words;
      if (!busy) void go();
    },
    stop() {
      stopped = true;
      waiting = undefined;
      if (busy) stopSpeaking();
    },
  };
}

export type Guided = { route: Route; at?: Followed; finding?: boolean };

// What the card says up top, as Android's notification does while following: how far the next turn is and what it is,
// or that they've arrived, and where
function upNext({ route, at, finding }: Guided, imperial: boolean, to?: Found) {
  const s = route.steps[at?.next ?? Math.min(1, route.steps.length - 1)];
  if (at?.there) return { s, far: "You've arrived", step: to ? foundName(to) : instruction(s) };
  const far = finding ? "Finding a new way" : distance(at?.toNext ?? route.steps[0].dist, imperial);
  return { s, far, step: instruction(s) };
}

// Following along the way: each fix from the phone moves the person along it and says each turn as it comes, and off
// it, a new way is found from where they are. The phone's GPS keeps coming with the screen off or another app open,
// where the build has it (followGPS), until they arrive or End; the screen stays on meanwhile unless they turn it off.
export function useGuide(p: Place | undefined, trip: Trip, way: Way | undefined): Guided | undefined {
  const start = trip.guiding && way?.status === "shown" ? way.route : undefined;
  const { to, mode } = trip;
  const [now, setNow] = useState<Guided & { start: Route }>();
  useEffect(() => {
    const file = roadsFile();
    if (!p || !start || !to || !file) return;
    const name = foundName(to);
    let g = guide(start, name);
    let on = true;
    let asking = false; // for a new way
    let wait = 0; // until a new way is asked for again, after one that couldn't be found
    const voice = speaker();
    activateKeepAwakeAsync("guide").catch(() => {});
    let phone: Following | undefined;
    let noted = upNext({ route: start }, p.imperial, to);
    const note = (guided: Guided) => {
      const next = upNext(guided, p.imperial, to);
      if (next.far !== noted.far || next.step !== noted.step) phone?.note(next.far, next.step);
      noted = next;
    };
    const got = (fix: Fix) => {
      if (!on || asking) return;
      sawHere(fix.at);
      const at = follow(g, fix, p.imperial);
      if (at.say) voice.say(at.say);
      const lost = at.lost && Date.now() >= wait;
      setNow({ start, route: g.route, at, finding: lost });
      if (at.there) {
        stop();
        deactivateKeepAwake("guide").catch(() => {});
      } else note({ route: g.route, at, finding: lost });
      if (!lost) return;
      asking = true;
      // On the old way a while longer when there's none from here, as off any road
      const none = () => {
        wait = Date.now() + 10_000;
        if (on) setNow({ start, route: g.route, at });
      };
      const { heading, speed } = fix;
      const going = heading != null && heading >= 0 && speed != null && speed >= 1;
      roadsRoute(file, fix.at, [to.lon, to.lat], mode, going ? heading : undefined)
        .then((r) => {
          if ("error" in r) return none();
          g = guide(r, name);
          if (on) setNow({ start, route: g.route });
        })
        .catch(none)
        .finally(() => void (asking = false));
    };
    // Without it, MapLibre's fixes, which stop with the screen
    const map = ({ coords: c }: GeolocationPosition) =>
      got({ at: [c.longitude, c.latitude], accuracy: c.accuracy, heading: c.heading, speed: c.speed });
    const stop = () => {
      phone?.stop();
      LocationManager.removeListener(map);
    };
    phone = followGPS(
      mode,
      noted.far,
      noted.step,
      (f) => got({ at: [f.lon, f.lat], accuracy: f.accuracy, heading: f.heading, speed: f.speed }),
      () => setTrip({ to: getTrip().to, mode: getTrip().mode }), // End, in Android's notification
    );
    if (!phone) LocationManager.addListener(map);
    // Android 13 and later show the notification once allowed: asked the first time directions start, after the pop-up
    // that says why, and not again, as directions keep talking without it
    if (phone && Platform.OS === "android" && Number(Platform.Version) >= 33 && !store.get().askedToNotify) {
      store.setAskedToNotify();
      allow("notifications")
        .then((yes) => {
          if (yes) phone?.note(noted.far, noted.step);
        })
        .catch(() => {});
    }
    return () => {
      on = false;
      stop();
      voice.stop();
      deactivateKeepAwake("guide").catch(() => {});
    };
  }, [p, start, to, mode]);
  if (!start) return undefined;
  return now?.start === start ? now : { route: start };
}

// The camera, kept on the trip, clear of the card: on its place once it's picked, then on the whole way there, and back
// on the place once the person stops following the way. The card grows or shrinks a moment after what's on it changes,
// so the camera's last move is made again, clear of the card as it is then.
export function useTripCamera(camera: RefObject<CameraRef | null>, trip: Trip, way: Way | undefined, card: number) {
  const { to } = trip;
  const guiding = !!trip.guiding;
  const route = way?.status === "shown" ? way.route : undefined;
  const clear = useRef(space.xl);
  const aim = useRef<(bottom: number) => void>(undefined); // the last move, given the space to keep clear at the bottom
  const followed = useRef(false);
  useEffect(() => {
    clear.current = card + space.xl;
    aim.current?.(clear.current);
  }, [card]);
  useEffect(() => {
    aim.current = to
      ? (bottom) => camera.current?.flyTo({ center: [to.lon, to.lat], zoom: 16, padding: { bottom } })
      : undefined;
    aim.current?.(clear.current);
  }, [camera, to]);
  // While the person follows the way, the camera follows them; once they stop, it goes back over the place, level and
  // north up
  useEffect(() => {
    if (guiding) aim.current = undefined;
    else if (followed.current && to) {
      aim.current = (bottom) =>
        camera.current?.flyTo({ center: [to.lon, to.lat], zoom: 16, pitch: 0, bearing: 0, padding: { bottom } });
      aim.current(clear.current);
    }
    followed.current = guiding;
  }, [camera, guiding, to]);
  useEffect(() => {
    if (!route) return;
    const lons = route.points.map((pt) => pt[0]);
    const lats = route.points.map((pt) => pt[1]);
    const box: [number, number, number, number] = [
      Math.min(...lons),
      Math.min(...lats),
      Math.max(...lons),
      Math.max(...lats),
    ];
    aim.current = (bottom) =>
      camera.current?.fitBounds(box, { padding: { top: 120, bottom, left: 48, right: 48 }, duration: 800 });
    aim.current(clear.current);
  }, [camera, route]);
}

const ROUND = { "line-join": "round", "line-cap": "round" } as const;

// On the map: the way there, or the way being followed, and its ends
export function TripLayers({ trip, way, route }: { trip: Trip; way?: Way; route?: Route }) {
  const c = useColors();
  const { to, from } = trip;
  const line = route ?? (way?.status === "shown" ? way.route : undefined);
  const dot = (id: string, at: Found, fill: string, ring: string) => (
    <GeoJSONSource id={id} data={{ type: "Point", coordinates: [at.lon, at.lat] }}>
      <Layer
        id={`${id}-dot`}
        type="circle"
        paint={{ "circle-radius": 8, "circle-color": fill, "circle-stroke-width": 3, "circle-stroke-color": ring }}
      />
    </GeoJSONSource>
  );
  return (
    <>
      {line ? (
        <GeoJSONSource id="way" data={{ type: "LineString", coordinates: line.points }}>
          <Layer id="way-edge" type="line" layout={ROUND} paint={{ "line-color": "#FFFFFF", "line-width": 10 }} />
          <Layer id="way-line" type="line" layout={ROUND} paint={{ "line-color": c.accent, "line-width": 6 }} />
        </GeoJSONSource>
      ) : null}
      {from && trip.going ? dot("trip-from", from, "#FFFFFF", c.accent) : null}
      {to ? dot("trip-to", to, c.accent, "#FFFFFF") : null}
    </>
  );
}

function stepIcon(s: RouteStep): IconName {
  if (s.type === "depart" || s.type === "arrive" || s.type === "roundabout" || s.type === "merge") return s.type;
  const left = s.mod.endsWith("left");
  const right = s.mod.endsWith("right");
  if (s.type === "fork" || s.type === "ramp" || s.type === "exit")
    return left ? "slightLeft" : right ? "slightRight" : "straight";
  switch (s.mod) {
    case "uturn":
      return "uturn";
    case "slight left":
      return "slightLeft";
    case "slight right":
      return "slightRight";
    case "sharp left":
      return "sharpLeft";
    case "sharp right":
      return "sharpRight";
    case "left":
      return "left";
    case "right":
      return "right";
    default:
      return "straight";
  }
}

// At the bottom of the map: what search found, with the way there once asked for, by car, bike or on foot
export function TripCard({ p, trip, way, onLayout }: { p: Place; trip: Trip; way?: Way; onLayout(h: number): void }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const { to } = trip;
  if (!to) return null;
  // Clear of the tab bar: iOS's is inside the tab's safe area, and Android's sits below the screen already
  const bottom = (Platform.OS === "ios" ? insets.bottom : 0) + space.s;
  const close = () => setTrip({ mode: trip.mode });
  const mode = MODES.find((m) => m.mode === trip.mode) ?? MODES[0];
  const startFrom = () => router.push("/map/search?for=from");
  const measured = (e: LayoutChangeEvent) => onLayout(e.nativeEvent.layout.height);
  const shut = (
    <Pressable
      testID="trip-close"
      accessibilityRole="button"
      accessibilityLabel="Close"
      hitSlop={space.s}
      onPress={close}
      style={[styles.close, { backgroundColor: c.fill }]}
    >
      <Icon name="close" color={c.mute} size={13} />
    </Pressable>
  );

  if (!trip.going)
    return (
      <View style={[styles.dock, { bottom }]} pointerEvents="box-none">
        <View testID="trip-card" onLayout={measured} style={[styles.card, styles.float, { backgroundColor: c.cell }]}>
          <View style={styles.head}>
            <View style={styles.text}>
              <Text selectable style={[styles.name, { color: c.ink }]} numberOfLines={2}>
                {foundName(to)}
              </Text>
              <Text selectable style={[styles.line, { color: c.mute }]}>
                {foundLine(to, p.imperial)}
              </Text>
            </View>
            {shut}
          </View>
          <Button
            testID="trip-go"
            icon="directions"
            title="Directions"
            onPress={() => setTrip({ ...trip, going: true })}
          />
        </View>
      </View>
    );

  const failed = way?.status === "failed" ? way : undefined;
  return (
    <View style={[styles.dock, { bottom }]} pointerEvents="box-none">
      <View testID="way-card" onLayout={measured} style={[styles.card, styles.float, { backgroundColor: c.cell }]}>
        <View style={styles.head}>
          <View
            style={[styles.modes, Platform.OS === "android" ? { borderColor: c.faint } : { backgroundColor: c.fill }]}
          >
            {MODES.map((m) => {
              const on = m.mode === trip.mode;
              const ink = on ? (Platform.OS === "android" ? c.onTint : c.ink) : c.mute;
              return (
                <Pressable
                  key={m.mode}
                  testID={`mode-${m.mode}`}
                  accessibilityRole="button"
                  accessibilityLabel={m.label}
                  accessibilityState={{ selected: on }}
                  onPress={() => setTrip({ ...trip, mode: m.mode })}
                  style={[
                    styles.mode,
                    on &&
                      (Platform.OS === "android"
                        ? { backgroundColor: c.tint }
                        : [styles.picked, { backgroundColor: c.thumb }]),
                  ]}
                >
                  <Icon name={m.icon} color={ink} size={15} />
                  <Text style={[styles.modeText, { color: ink }]}>{m.label}</Text>
                </Pressable>
              );
            })}
          </View>
          {shut}
        </View>
        <Pressable testID="way-from" accessibilityRole="button" onPress={startFrom} style={styles.ends}>
          <Text style={[styles.line, { color: c.mute }]} numberOfLines={1}>
            From <Text style={{ color: c.accent }}>{trip.from ? foundName(trip.from) : "where you are"}</Text> to{" "}
            {foundName(to)}
          </Text>
        </Pressable>
        {way?.status === "shown" ? (
          <>
            <Text selectable style={[styles.summary, { color: c.ink }]}>
              {minutes(way.route.time)}
              <Text style={[styles.summaryMore, { color: c.mute }]}> · {distance(way.route.dist, p.imperial)}</Text>
            </Text>
            {trip.from ? null : (
              <Button testID="way-start" icon="go" title="Start" onPress={() => setTrip({ ...trip, guiding: true })} />
            )}
            {canPrint() ? (
              <Button
                plain
                testID="way-print"
                icon="print"
                title="Print directions"
                onPress={() =>
                  void printHTML(
                    directionsPage({ to, from: trip.from, route: way.route, by: mode.by }, p.imperial, p.name),
                    `Directions to ${foundName(to)}`,
                  )
                }
              />
            ) : null}
            <ScrollView style={{ maxHeight: height * 0.3 }} contentContainerStyle={styles.steps}>
              {way.route.steps.map((s, i) => (
                <View key={i} style={styles.step} accessible>
                  <View style={[styles.turn, { backgroundColor: c.tint }]}>
                    <Icon name={stepIcon(s)} color={c.onTint} size={15} />
                  </View>
                  <View style={styles.text}>
                    <Text style={[styles.stepText, { color: c.ink }]}>{instruction(s)}</Text>
                    {s.type !== "arrive" && s.dist > 0 ? (
                      <Text style={[styles.line, { color: c.mute }]}>{distance(s.dist, p.imperial)}</Text>
                    ) : null}
                  </View>
                </View>
              ))}
            </ScrollView>
          </>
        ) : failed ? (
          <View style={styles.why}>
            <Text selectable style={[styles.stepText, { color: c.ink }]}>
              {failed.why === "off"
                ? "Location is off for Tinfoil Kit, so the way can't start where you are."
                : failed.why === "lost"
                  ? "The phone can't tell where you are right now."
                  : failed.why === "outside"
                    ? `You're outside ${p.name}'s map, so the way can't start where you are.`
                    : failed.why === "from"
                      ? "There's no road near the start."
                      : failed.why === "to"
                        ? `There's no road near ${foundName(to)}.`
                        : failed.why === "none"
                          ? `There's no way there ${mode.by}.`
                          : (failed.message ?? "Something went wrong.")}
            </Text>
            {failed.why === "off" ? (
              <Button tinted title="Turn on location" onPress={() => Linking.openSettings()} />
            ) : failed.why === "lost" ? (
              <Button tinted title="Try again" onPress={() => setTrip({ ...trip, again: (trip.again ?? 0) + 1 })} />
            ) : null}
            {failed.why === "off" || failed.why === "lost" || failed.why === "outside" || failed.why === "from" ? (
              <Button plain title="Choose a start" onPress={startFrom} />
            ) : null}
          </View>
        ) : (
          <View style={styles.finding}>
            <ActivityIndicator color={c.mute} />
            <Text style={[styles.line, { color: c.mute }]}>
              {way?.status === "finding" && way.what === "you" ? "Finding where you are" : "Finding the way"}
            </Text>
          </View>
        )}
      </View>
    </View>
  );
}

// At the bottom of the map while following along: the next turn and how far it is, how long is left, the voice on or
// off, and End, which goes back to the place
export function GuideCard({
  p,
  trip,
  guided,
  onLayout,
}: {
  p: Place;
  trip: Trip;
  guided: Guided;
  onLayout(h: number): void;
}) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const quiet = useKit((s) => s.quiet);
  const { route, at } = guided;
  const bottom = (Platform.OS === "ios" ? insets.bottom : 0) + space.s; // clear of the tab bar, as the trip card is
  const { s, far, step } = upNext(guided, p.imperial, trip.to);
  const there = !!at?.there;
  const voice = () => {
    if (!quiet) stopSpeaking();
    store.setQuiet(!quiet);
  };
  return (
    <View style={[styles.dock, { bottom }]} pointerEvents="box-none">
      <View
        testID="guide-card"
        onLayout={(e) => onLayout(e.nativeEvent.layout.height)}
        style={[styles.card, styles.float, { backgroundColor: c.cell }]}
      >
        <View testID="guide-next" style={styles.head} accessible>
          <View style={[styles.next, { backgroundColor: c.tint }]}>
            <Icon name={there ? "arrive" : stepIcon(s)} color={c.onTint} size={26} />
          </View>
          <View style={styles.text}>
            <Text style={[styles.far, { color: c.ink }]}>{far}</Text>
            <Text style={[styles.stepText, { color: c.ink }]} numberOfLines={2}>
              {step}
            </Text>
          </View>
        </View>
        <View style={styles.foot}>
          <Text selectable style={[styles.summary, styles.text, { color: c.ink }]}>
            {minutes(at?.time ?? route.time)}
            <Text style={[styles.summaryMore, { color: c.mute }]}>
              {" "}
              · {distance(at?.left ?? route.dist, p.imperial)}
            </Text>
          </Text>
          <Pressable
            testID="guide-voice"
            accessibilityRole="button"
            accessibilityLabel={quiet ? "Say each turn" : "Don't say each turn"}
            hitSlop={space.xs}
            onPress={voice}
            style={[styles.voice, { backgroundColor: c.fill }]}
          >
            <Icon name={quiet ? "quiet" : "voice"} color={c.accent} size={18} />
          </Pressable>
          <Button testID="guide-end" tinted title="End" onPress={() => setTrip({ to: trip.to, mode: trip.mode })} />
        </View>
      </View>
    </View>
  );
}

const ios26 = Platform.OS === "ios" && parseInt(String(Platform.Version), 10) >= 26;

const styles = StyleSheet.create({
  list: { paddingTop: space.s, paddingBottom: space.xl },
  stop: { marginHorizontal: space.l, marginTop: -space.m, marginBottom: space.xl },
  dock: { position: "absolute", left: space.s, right: space.s, alignItems: "center" },
  card: {
    width: "100%",
    maxWidth: COLUMN,
    borderRadius: radius.group,
    padding: space.l,
    gap: space.m,
  },
  float: { borderCurve: "continuous", boxShadow: "0px 2px 10px rgba(0, 0, 0, 0.18)" },
  head: { flexDirection: "row", alignItems: "flex-start", gap: space.m },
  text: { flex: 1 },
  name: { fontSize: 20, fontWeight: Platform.OS === "android" ? "500" : "700" },
  line: { fontSize: 15, lineHeight: 20, marginTop: 2 },
  close: { width: 30, height: 30, borderRadius: 15, alignItems: "center", justifyContent: "center" },
  modes: {
    flex: 1,
    flexDirection: "row",
    borderRadius: Platform.OS === "android" || ios26 ? 999 : 9,
    borderWidth: Platform.OS === "android" ? 1 : 0,
    padding: Platform.OS === "android" ? 0 : 2,
    overflow: "hidden",
  },
  mode: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: space.xs,
    minHeight: Platform.OS === "android" ? 40 : 32,
    borderRadius: Platform.OS === "android" ? 0 : ios26 ? 999 : 7,
  },
  picked: { boxShadow: "0px 1px 3px rgba(0, 0, 0, 0.16)" },
  modeText: { fontSize: 14, fontWeight: "600" },
  ends: { marginTop: -space.xs },
  summary: { fontSize: 24, fontWeight: "700", fontVariant: ["tabular-nums"] },
  summaryMore: { fontSize: 17, fontWeight: "400" },
  steps: { gap: space.m },
  step: { flexDirection: "row", alignItems: "center", gap: space.m },
  turn: {
    width: 30,
    height: 30,
    borderRadius: 8,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  stepText: { fontSize: 16, lineHeight: 21 },
  why: { gap: space.s },
  finding: { flexDirection: "row", alignItems: "center", gap: space.s, minHeight: 44 },
  next: {
    width: 52,
    height: 52,
    borderRadius: 12,
    borderCurve: "continuous",
    alignItems: "center",
    justifyContent: "center",
  },
  far: { fontSize: 28, fontWeight: "700", fontVariant: ["tabular-nums"] },
  foot: { flexDirection: "row", alignItems: "center", gap: space.m },
  voice: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});
