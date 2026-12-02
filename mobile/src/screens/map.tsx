// The map of where the person lives, on their phone. Until there is one, the places to pick from and how
// its download is going.
import {
  Camera,
  Layer,
  LocationManager,
  Map as MapView,
  NativeUserLocation,
  UserLocation,
  type CameraRef,
  type GeolocationPosition,
} from "@maplibre/maplibre-react-native";
import { router, Stack } from "expo-router";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  FlatList,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { Route, RouteMode } from "../../modules/kit-files";

import { Button } from "@/components/button";
import { Band, Group, Kicker, NoInternet, Prep, Row, SearchField, useOffline } from "@/components/group";
import { Hero, MapArt, PhoneArt } from "@/components/hero";
import { Icon } from "@/components/icon";
import { MenuButton, openMenu, useWide } from "@/components/menu";
import { NearbyPopUp } from "@/components/nearby";
import { Progress } from "@/components/progress";
import { mapDay, mapsPath, mapStyle, newer, newestDay, WORLD } from "@/kit/maps";
import { findPlaces, partsOf, place, within, type Place } from "@/kit/places";
import { getTrip, sawHere, setTrip, useTrip } from "@/kit/roads";
import { useMapGoing, type MapGoing } from "@/kit/status";
import { store, useKit, type MapDownload } from "@/kit/store";
import {
  allowed,
  GuideCard,
  RoadsPrep,
  TripCard,
  TripLayers,
  useGuide,
  useTripCamera,
  useWay,
} from "@/screens/directions";
import { DownloadsPanel } from "@/screens/testing";
import { column, radius, space, useColors } from "@/theme";

// How the map follows the person along the way: tilted to see the road ahead, and closer in the slower they go
const FOLLOW: Record<RouteMode, { zoom: number; pitch: number }> = {
  car: { zoom: 16.5, pitch: 50 },
  bike: { zoom: 17, pitch: 45 },
  foot: { zoom: 17.5, pitch: 30 },
};

export function MapScreen() {
  const map = useKit((s) => s.map);
  const mapDownload = useKit((s) => s.mapDownload);
  if (map)
    return <Shown id={map.place} file={map.file} download={mapDownload} onChange={() => router.push("/map/places")} />;
  return <Picker download={mapDownload} />;
}

// Another place, or the newest map of this one: a screen of its own over the map, which a pick goes back to
export function MapPlaces() {
  const map = useKit((s) => s.map);
  const mapDownload = useKit((s) => s.mapDownload);
  return <Picker mine={map} download={mapDownload} onDone={() => router.back()} />;
}

// Protomaps' newest world map's day, while there's internet: "Get the newest map" waits for one newer than the phone's
function useNewest(): string | undefined {
  const offline = useOffline();
  const [day, setDay] = useState<string>();
  useEffect(() => {
    if (offline) return;
    let on = true;
    newestDay()
      .then((d) => on && setDay(d))
      .catch(() => {});
    return () => {
      on = false;
    };
  }, [offline]);
  return offline ? undefined : day;
}

function Picker({
  mine,
  download,
  onDone,
}: {
  mine?: { place: string; file: string };
  download?: MapDownload;
  onDone?: () => void;
}) {
  const c = useColors();
  const newest = useNewest();
  const roads = useKit((s) => s.roads);
  const roadsDownload = useKit((s) => s.roadsDownload);
  const [typed, setTyped] = useState("");
  const groups = useMemo(() => {
    const by = new Map<string, Place[]>();
    for (const p of findPlaces(typed)) by.set(p.group, [...(by.get(p.group) ?? []), p]);
    return [...by].map(([name, list]) => ({ name, list }));
  }, [typed]);
  const [asking, setAsking] = useState<string>(); // a place with places beside it asks which to add
  // The place already on the phone, or on its way, isn't downloaded again by a tap on its name
  const get = (id: string) => {
    if (id !== mine?.place && id !== download?.place) store.getMap(id);
    setTyped("");
    Keyboard.dismiss();
    onDone?.();
  };
  const pick = (p: Place) => {
    Keyboard.dismiss();
    if (p.near.length) setAsking(p.id);
    else get(p.id);
  };
  const day = mine && mapDay(mine.file);
  const going = useMapGoing(useOffline());
  // A way to get directions for the map on the phone, when they're neither on it nor coming
  const ways = !roadsDownload && mine && roads?.place !== mine.place ? place(mine.place) : undefined;
  return (
    <>
      {onDone ? null : <MenuButton title={mine ? "Your map" : "Map"} />}
      <Stack.Screen options={{ headerShown: true, ...(mine && { title: "Your map" }) }} />
      <FlatList
        contentInsetAdjustmentBehavior="automatic"
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[column, styles.list]}
        data={groups}
        keyExtractor={(g) => g.name}
        initialNumToRender={2}
        ListHeaderComponent={
          <>
            <DownloadsPanel />
            <NoInternet />
            {going && download ? (
              <Going g={going} />
            ) : !mine ? (
              // Till there's a map, the card the guide starts with; out of the way of what's found as you type
              typed ? null : (
                <Hero
                  testID="map-ready-card"
                  art={
                    <PhoneArt>
                      <MapArt />
                    </PhoneArt>
                  }
                  kicker="While you have internet"
                  icon="wifi"
                  title="Where do you live?"
                  text="Your map has every street near you, with directions. The rest of the world comes in less detail."
                />
              )
            ) : (
              <Prep
                title="Where do you live?"
                text="Your map has every street near you, with directions. The rest of the world comes in less detail."
              >
                {mine && newer(mine.file, newest) ? (
                  <>
                    <Button
                      testID="map-update"
                      title={`Get the newest map of ${place(mine.place)?.name ?? mine.place}`}
                      onPress={() => {
                        store.getMap(mine.place);
                        onDone?.();
                      }}
                    />
                    {day ? <Text style={[styles.day, { color: c.mute }]}>{`Yours is from ${day}.`}</Text> : null}
                  </>
                ) : mine && day ? (
                  <Text style={[styles.day, { color: c.mute }]}>
                    {newest ? `Yours is from ${day}, the newest there is.` : `Yours is from ${day}.`}
                  </Text>
                ) : null}
              </Prep>
            )}
            {going && !download ? <Going g={going} /> : ways ? <RoadsPrep p={ways} /> : null}
            <SearchField
              testID="map-search"
              value={typed}
              onChangeText={setTyped}
              placeholder="Search places"
              style={styles.places}
            />
          </>
        }
        renderItem={({ item }) => (
          <Group label={item.name}>
            {item.list.map((p) => (
              <Row
                key={p.id}
                testID={`place-${p.id}`}
                icon="map"
                title={p.name}
                detail={
                  download && partsOf(download.place).includes(p.id)
                    ? "Downloading"
                    : mine && partsOf(mine.place).includes(p.id)
                      ? "On your phone"
                      : undefined
                }
                go
                onPress={() => pick(p)}
              />
            ))}
          </Group>
        )}
        ListEmptyComponent={
          <Group>
            <Row title="No place by that name" detail="Try your country, state or a big city near you." />
          </Group>
        }
      />
      <NearbyPopUp
        id={asking}
        now={download?.place ?? mine?.place}
        onPick={(id) => {
          setAsking(undefined);
          get(id);
        }}
        onCancel={() => setAsking(undefined)}
      />
    </>
  );
}

const SOON = "Search and directions work once they're ready.";

// The map and its directions as one download (useMapGoing), as a book's looks in Reading: one bar for both, and one
// Stop
function Going({ g }: { g: MapGoing }) {
  return (
    <>
      <Group footer="The map and directions download only while the app is open, and keep your screen on until they're ready.">
        <Row
          testID="map-download"
          above={<Kicker text={g.kicker} tone={g.tone} />}
          title={place(g.place)?.name ?? g.place}
          detail={g.line}
          below={
            g.failed ? null : (
              <Progress value={g.value} moving={g.kicker !== "Waiting"} paused={g.kicker === "Paused"} />
            )
          }
          onPress={g.retry}
        />
      </Group>
      <View style={styles.stop}>
        <Button
          testID="map-stop"
          plain
          title="Stop"
          onPress={() => {
            store.stopMap();
            store.stopRoads();
          }}
        />
      </View>
    </>
  );
}

// Over the map while a new one or its directions come: what's going and how far along, which a tap opens the places
// with, where the whole of it shows with Stop, or tries again
function MapBand({ g, style }: { g: MapGoing; style: StyleProp<ViewStyle> }) {
  const m = useKit((s) => s.mapDownload);
  const offline = useOffline();
  const title = g.failed
    ? "Stopped. Tap to try again."
    : g.kicker === "Preparing directions" // the phone's own work, offline too
      ? "Preparing directions"
      : offline || g.kicker === "Paused"
        ? "Waiting for the internet"
        : g.line.startsWith("Waiting for Wi-Fi")
          ? "Waiting for Wi-Fi"
          : m
            ? "Downloading the map"
            : g.kicker === "Waiting"
              ? "Waiting to download"
              : "Downloading directions";
  return (
    <Band
      testID="map-band"
      title={title}
      value={g.failed ? undefined : g.value}
      hint={g.retry ? "Tries again" : "Shows how it's going"}
      onPress={g.retry ?? (() => router.push("/map/places"))}
      style={style}
    />
  );
}

function Shown({
  id,
  file,
  download,
  onChange,
}: {
  id: string;
  file: string;
  download?: MapDownload;
  onChange: () => void;
}) {
  const c = useColors();
  const top = useSafeAreaInsets().top + space.s;
  const wide = useWide(); // the menu is a column beside the map
  const going = useMapGoing(useOffline());
  const roads = useKit((s) => s.roads);
  const roadsDownload = useKit((s) => s.roadsDownload);
  // Search and directions come with the place's road data: while it's on its way, the search button says so
  const coming = roads?.place !== id && roadsDownload?.place === id;
  const [told, setTold] = useState(false);
  useEffect(() => {
    if (!told) return;
    const soon = setTimeout(() => setTold(false), 4000);
    return () => clearTimeout(soon);
  }, [told]);
  const p = place(id);
  const name = p?.name ?? id;
  const style = useMemo(() => mapStyle(mapsPath(), file, p?.langs ?? []), [file, p]);
  const [drawn, setDrawn] = useState<{ file: string; ok: boolean }>(); // how the map's last try at drawing went
  const ok = drawn?.file === file ? drawn.ok : undefined;
  const camera = useRef<CameraRef>(null);
  const [me, setMe] = useState<"finding" | "here" | "outside" | "off">(); // where the person is, once they ask
  const waiting = useRef<(at: GeolocationPosition) => void>(undefined);
  const unwait = () => waiting.current && LocationManager.removeListener(waiting.current);
  useEffect(() => unwait, []);
  const trip = useTrip();
  const way = useWay(p, trip);
  const guided = useGuide(p, trip, way);
  // Following the person along the way, until they move the map themselves
  const start = guided && way?.status === "shown" ? way.route : undefined;
  const [moved, setMoved] = useState<Route>(); // the way they moved the map away from
  const follow = !!start && moved !== start;
  const [card, setCard] = useState(0); // the trip's card's height, which the camera keeps clear of
  const covered = trip.to ? card : 0;
  useTripCamera(camera, trip, way, covered);
  // A trip in one place is over once the map is of another
  useEffect(() => () => setTrip({ mode: getTrip().mode }), [id]);

  // Flies to the person's first fix; the dot then follows them on its own
  const locate = async () => {
    if (!(await allowed())) return setMe("off");
    unwait();
    setMe((m) => (m === "here" || m === "outside" ? m : "finding")); // a dot already there stays while it asks again
    waiting.current = (at) => {
      unwait();
      const here: [number, number] = [at.coords.longitude, at.coords.latitude];
      sawHere(here);
      const near = !!p && within(p, here);
      camera.current?.flyTo({ center: here, zoom: near ? 15 : WORLD });
      setMe(near ? "here" : "outside");
    };
    LocationManager.addListener(waiting.current);
  };
  return (
    <View style={styles.fill}>
      <Stack.Screen options={{ headerShown: false }} />
      <View
        style={styles.fill}
        accessible
        accessibilityLabel={ok ? `Map of ${name}` : ok === false ? `${name}'s map can't be shown` : "Drawing the map"}
      >
        <MapView
          key={file}
          testID="map"
          style={styles.fill}
          mapStyle={style}
          logo={false}
          // The map's credits, above the trip's card when there is one (measured from the safe area, as the card is)
          attributionPosition={{ bottom: covered ? covered + space.l : space.s, right: space.s }}
          onDidFinishLoadingMap={() => setDrawn({ file, ok: true })}
          onDidFailLoadingMap={() => setDrawn({ file, ok: false })}
        >
          {p ? (
            <Camera
              ref={camera}
              initialViewState={{ center: [p.home.lon, p.home.lat], zoom: 12 }}
              maxZoom={18}
              trackUserLocation={follow ? "course" : undefined}
              zoom={follow ? FOLLOW[trip.mode].zoom : undefined}
              pitch={follow ? FOLLOW[trip.mode].pitch : undefined}
              onTrackUserLocationChange={(e) => follow && !e.nativeEvent.trackUserLocation && setMoved(start)}
            />
          ) : null}
          <TripLayers trip={trip} way={way} route={guided?.route} />
          {(me && me !== "off") || (trip.going && !trip.from) ? <Me course={!!guided} /> : null}
        </MapView>
      </View>
      <View style={[styles.over, { top }]} pointerEvents="box-none">
        <NoInternet style={styles.onMap} />
        {going ? <MapBand g={going} style={styles.onMap} /> : null}
        <View style={[styles.bar, guided && styles.right]} pointerEvents="box-none">
          {guided ? null : (
            <>
              {wide ? null : (
                <Pressable
                  testID="menu"
                  accessibilityRole="button"
                  accessibilityLabel="Menu"
                  onPress={openMenu}
                  hitSlop={space.xs}
                  style={[styles.round, styles.float, { backgroundColor: c.cell }]}
                >
                  <Icon name="menu" color={c.ink} size={18} />
                </Pressable>
              )}
              <Pressable
                testID="map-place"
                accessibilityRole="button"
                accessibilityHint="Pick another place"
                onPress={onChange}
                style={[styles.chip, styles.float, { backgroundColor: c.cell }]}
              >
                <Text style={[styles.chipText, { color: c.ink }]} numberOfLines={1}>
                  {name}
                </Text>
                <Icon name="down" color={c.accent} size={14} />
              </Pressable>
              <Pressable
                testID="map-search"
                accessibilityRole="search"
                accessibilityLabel={`Find an address or place in ${name}`}
                accessibilityHint={coming ? SOON : undefined}
                accessibilityState={{ disabled: coming }}
                onPress={() => {
                  if (!coming) return router.push("/map/search");
                  setTold(true);
                  AccessibilityInfo.announceForAccessibility(SOON);
                }}
                style={[styles.search, styles.float, { backgroundColor: c.cell }, coming && styles.off]}
              >
                <Icon name="search" color={c.mute} size={16} />
                <Text style={[styles.searchText, { color: c.mute }]} numberOfLines={1}>
                  Address or place
                </Text>
              </Pressable>
            </>
          )}
          <Pressable
            testID="map-locate"
            accessibilityRole="button"
            accessibilityLabel={guided ? "Follow where I am" : "Show where I am"}
            onPress={guided ? () => setMoved(undefined) : locate}
            hitSlop={space.s}
            style={[styles.round, styles.float, { backgroundColor: c.cell }]}
          >
            <Icon name="locate" color={c.accent} size={18} />
          </Pressable>
        </View>
        {told && coming ? (
          <View testID="map-soon" style={[styles.note, styles.float, { backgroundColor: c.cell }]}>
            <Text style={{ color: c.ink }}>{SOON}</Text>
          </View>
        ) : null}
        {me === "finding" ? (
          <View style={[styles.note, styles.float, { backgroundColor: c.cell }]}>
            <Text style={{ color: c.ink }}>Finding where you are</Text>
          </View>
        ) : null}
        {me === "outside" ? (
          <Pressable onPress={onChange} style={[styles.note, styles.float, { backgroundColor: c.cell }]}>
            <Text style={{ color: c.ink }}>You&apos;re outside {name}&apos;s map. Tap to pick another place.</Text>
          </Pressable>
        ) : null}
        {me === "off" ? (
          <Pressable
            onPress={() => Linking.openSettings()}
            style={[styles.note, styles.float, { backgroundColor: c.cell }]}
          >
            <Text style={{ color: c.ink }}>
              Location is off for Tinfoil Kit. Tap to turn it on in the phone&apos;s settings.
            </Text>
          </Pressable>
        ) : null}
        {ok === false && !download ? (
          <Pressable onPress={() => store.getMap(id)} style={[styles.note, styles.float, { backgroundColor: c.cell }]}>
            <Text style={{ color: c.ink }}>This map can&apos;t be shown. Tap to get it again.</Text>
          </Pressable>
        ) : null}
      </View>
      {p && guided ? <GuideCard p={p} trip={trip} guided={guided} onLayout={setCard} /> : null}
      {p && !guided ? <TripCard p={p} trip={trip} way={way} onLayout={setCard} /> : null}
    </View>
  );
}

// Where the person is: the iPhone's own dot, an arrow while following the way. The one MapLibre draws on Android didn't
// show in tests, so there it's a dot drawn over the way, from the same fixes the way's turns follow.
function Me({ course }: { course: boolean }) {
  const c = useColors();
  if (Platform.OS === "ios") return <NativeUserLocation mode={course ? "course" : "default"} />;
  const flat = { "circle-pitch-alignment": "map" } as const;
  return (
    <UserLocation>
      <Layer
        id="me-halo"
        type="circle"
        paint={{ ...flat, "circle-radius": 20, "circle-color": c.accent, "circle-opacity": 0.2 }}
      />
      <Layer id="me-ring" type="circle" paint={{ ...flat, "circle-radius": 10, "circle-color": "#FFFFFF" }} />
      <Layer id="me-dot" type="circle" paint={{ ...flat, "circle-radius": 7, "circle-color": c.accent }} />
    </UserLocation>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  list: { paddingTop: space.s, paddingBottom: space.xl },
  places: { marginHorizontal: space.l, marginBottom: space.l, minHeight: 44 },
  stop: { marginHorizontal: space.l, marginTop: -space.m, marginBottom: space.xl },
  day: { fontSize: 13, textAlign: "center" },
  over: { position: "absolute", left: space.l, right: space.l, alignItems: "flex-start", gap: space.s },
  bar: { flexDirection: "row", alignItems: "center", alignSelf: "stretch", gap: space.s },
  right: { justifyContent: "flex-end" },
  // Over the map, as the phone's own maps float their controls: rounded, with a soft shadow
  float: { borderCurve: "continuous", boxShadow: "0px 2px 10px rgba(0, 0, 0, 0.18)" },
  round: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    flexShrink: 1,
    gap: space.xs,
    minHeight: 44,
    paddingHorizontal: space.l,
    borderRadius: 22,
  },
  chipText: { fontSize: 15, fontWeight: "600", flexShrink: 1 },
  search: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: space.s,
    minWidth: 96,
    minHeight: 44,
    paddingHorizontal: space.l,
    borderRadius: 22,
  },
  searchText: { fontSize: 15, flexShrink: 1 },
  off: { opacity: 0.5 }, // waiting for what it needs
  note: { paddingHorizontal: space.l, paddingVertical: space.m, borderRadius: radius.group },
  onMap: { alignSelf: "stretch", marginHorizontal: 0, marginBottom: 0, boxShadow: "0px 2px 10px rgba(0, 0, 0, 0.18)" },
});
