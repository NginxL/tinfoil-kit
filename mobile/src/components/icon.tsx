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
} satisfies Record<string, Names>;

export function Icon({ name, color, size = 18 }: { name: keyof typeof icons; color: string; size?: number }) {
  return <SymbolView name={icons[name]} tintColor={color} size={size} />;
}
