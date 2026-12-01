import { SymbolView } from "expo-symbols";
import type { ComponentProps } from "react";

type Names = ComponentProps<typeof SymbolView>["name"];

// SF Symbols on iOS, Material Symbols on Android: the same idea in each platform's own drawing.
export const icons = {
  book: { ios: "book.closed.fill", android: "menu_book", web: "menu_book" },
  download: { ios: "arrow.down.circle.fill", android: "downloading", web: "downloading" },
  ready: { ios: "checkmark.circle.fill", android: "check_circle", web: "check_circle" },
  failed: { ios: "exclamationmark.circle.fill", android: "error", web: "error" },
  add: { ios: "plus.circle.fill", android: "add_circle", web: "add_circle" },
  plus: { ios: "plus", android: "add", web: "add" },
  file: { ios: "doc.badge.plus", android: "note_add", web: "note_add" },
  drive: { ios: "externaldrive.fill", android: "storage", web: "storage" },
  wifi: { ios: "wifi", android: "wifi", web: "wifi" },
  scan: { ios: "qrcode.viewfinder", android: "qr_code_scanner", web: "qr_code_scanner" },
  offline: { ios: "wifi.slash", android: "wifi_off", web: "wifi_off" },
  cellular: { ios: "antenna.radiowaves.left.and.right", android: "cell_tower", web: "cell_tower" },
  phone: { ios: "iphone", android: "smartphone", web: "smartphone" },
  back: { ios: "chevron.left", android: "chevron_left", web: "chevron_left" },
  forward: { ios: "chevron.right", android: "chevron_right", web: "chevron_right" },
  down: { ios: "chevron.down", android: "expand_more", web: "expand_more" },
  locate: { ios: "location", android: "my_location", web: "my_location" },
  home: { ios: "house", android: "home", web: "home" },
  search: { ios: "magnifyingglass", android: "search", web: "search" },
  find: { ios: "text.magnifyingglass", android: "find_in_page", web: "find_in_page" },
  water: { ios: "drop", android: "water_drop", web: "water_drop" },
  place: { ios: "mappin.and.ellipse", android: "location_on", web: "location_on" },
  aid: { ios: "cross.case", android: "medical_services", web: "medical_services" },
  heart: { ios: "heart.fill", android: "favorite", web: "favorite" },
  people: { ios: "person.2.fill", android: "groups", web: "groups" },
  ai: { ios: "sparkles", android: "auto_awesome", web: "auto_awesome" },
  drop: { ios: "drop.fill", android: "water_drop", web: "water_drop" },
  bandage: { ios: "bandage.fill", android: "healing", web: "healing" },
  firstAid: { ios: "cross.case.fill", android: "medical_services", web: "medical_services" },
  food: { ios: "fork.knife", android: "restaurant", web: "restaurant" },
  knot: { ios: "lasso", android: "link", web: "link" },
  shelter: { ios: "tent.fill", android: "camping", web: "camping" },
  fire: { ios: "flame.fill", android: "local_fire_department", web: "local_fire_department" },
  document: { ios: "doc.text.fill", android: "description", web: "description" },
  video: { ios: "play.rectangle.fill", android: "smart_display", web: "smart_display" },
  picture: { ios: "photo.fill", android: "image", web: "image" },
  close: { ios: "xmark", android: "close", web: "close" },
  help: { ios: "questionmark.circle", android: "help", web: "help" },
  menu: { ios: "line.3.horizontal", android: "menu", web: "menu" },
  map: { ios: "map", android: "map", web: "map" },
  settings: { ios: "gearshape", android: "settings", web: "settings" },
  compose: { ios: "square.and.pencil", android: "edit_square", web: "edit_square" },
  send: { ios: "arrow.up", android: "arrow_upward", web: "arrow_upward" },
  stop: { ios: "stop.fill", android: "stop", web: "stop" },
  mic: { ios: "mic", android: "mic", web: "mic" },
  speaker: { ios: "speaker.wave.2", android: "volume_up", web: "volume_up" },
  share: { ios: "square.and.arrow.up", android: "share", web: "share" },
  print: { ios: "printer", android: "print", web: "print" },
  copy: { ios: "doc.on.doc", android: "content_copy", web: "content_copy" },
  report: { ios: "hand.thumbsdown", android: "thumb_down", web: "thumb_down" },
  reported: { ios: "hand.thumbsdown.fill", android: "thumb_down", web: "thumb_down" },
  more: { ios: "ellipsis", android: "more_vert", web: "more_vert" },
  trash: { ios: "trash", android: "delete", web: "delete" },
  quote: { ios: "text.quote", android: "format_quote", web: "format_quote" },
  call: { ios: "phone.fill", android: "call", web: "call" },
  warning: { ios: "exclamationmark.triangle.fill", android: "warning", web: "warning" },
  bug: { ios: "ladybug.fill", android: "bug_report", web: "bug_report" },
  feedback: { ios: "bubble.left.fill", android: "chat_bubble", web: "chat_bubble" },
  keyboard: { ios: "keyboard", android: "keyboard", web: "keyboard" },
  directions: { ios: "arrow.triangle.turn.up.right.diamond.fill", android: "directions", web: "directions" },
  car: { ios: "car.fill", android: "directions_car", web: "directions_car" },
  bike: { ios: "bicycle", android: "directions_bike", web: "directions_bike" },
  walk: { ios: "figure.walk", android: "directions_walk", web: "directions_walk" },
  hospital: { ios: "cross.fill", android: "local_hospital", web: "local_hospital" },
  doctor: { ios: "stethoscope", android: "stethoscope", web: "stethoscope" },
  pharmacy: { ios: "pills.fill", android: "local_pharmacy", web: "local_pharmacy" },
  police: { ios: "shield.fill", android: "local_police", web: "local_police" },
  gas: { ios: "fuelpump.fill", android: "local_gas_station", web: "local_gas_station" },
  grocery: { ios: "cart.fill", android: "local_grocery_store", web: "local_grocery_store" },
  hardware: { ios: "hammer.fill", android: "hardware", web: "hardware" },
  // The needs a disaster brings, which the downloads are sorted by
  power: { ios: "bolt.fill", android: "bolt", web: "bolt" },
  wrench: { ios: "wrench.and.screwdriver.fill", android: "build", web: "build" },
  radio: { ios: "radio.fill", android: "radio", web: "radio" },
  school: { ios: "graduationcap.fill", android: "school", web: "school" },
  // Choosing downloads
  info: { ios: "info.circle", android: "info", web: "info" },
  check: { ios: "checkmark", android: "check", web: "check" },
  sort: { ios: "arrow.up.arrow.down", android: "sort", web: "sort" },
  globe: { ios: "globe", android: "public", web: "public" },
  // A route's turns
  depart: { ios: "location.north.fill", android: "navigation", web: "navigation" },
  straight: { ios: "arrow.up", android: "straight", web: "straight" },
  left: { ios: "arrow.turn.up.left", android: "turn_left", web: "turn_left" },
  right: { ios: "arrow.turn.up.right", android: "turn_right", web: "turn_right" },
  slightLeft: { ios: "arrow.up.left", android: "turn_slight_left", web: "turn_slight_left" },
  slightRight: { ios: "arrow.up.right", android: "turn_slight_right", web: "turn_slight_right" },
  sharpLeft: { ios: "arrow.turn.up.left", android: "turn_sharp_left", web: "turn_sharp_left" },
  sharpRight: { ios: "arrow.turn.up.right", android: "turn_sharp_right", web: "turn_sharp_right" },
  uturn: { ios: "arrow.uturn.left", android: "u_turn_left", web: "u_turn_left" },
  merge: { ios: "arrow.triangle.merge", android: "merge", web: "merge" },
  roundabout: { ios: "arrow.counterclockwise", android: "roundabout_right", web: "roundabout_right" },
  arrive: { ios: "flag.checkered", android: "sports_score", web: "sports_score" },
  // Following along
  go: { ios: "location.fill", android: "navigation", web: "navigation" },
  voice: { ios: "speaker.wave.2.fill", android: "volume_up", web: "volume_up" },
  quiet: { ios: "speaker.slash.fill", android: "volume_off", web: "volume_off" },
} satisfies Record<string, Names>;

// Drawn only: a button names itself in words, and iOS would otherwise read out the symbol's name ("lyrics") with them
export function Icon({ name, color, size = 18 }: { name: keyof typeof icons; color: string; size?: number }) {
  return (
    <SymbolView
      name={icons[name]}
      tintColor={color}
      size={size}
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    />
  );
}
