// Everyone who backed Tinfoil Kit early, in the order they bought, as AGENTS.md's "Founding backers" says to add them:
// the number that's theirs for good, the name and message they sent once a person has checked them, and the avatar made
// from their idea (assets/supporters/<n>.jpg). `key` finds a backer's own spot on their phone: the first 16 hex digits
// of the SHA-256 of their purchase's original transaction ID (App Store) or purchase token (Google Play).
import type { ImageSourcePropType } from "react-native";

export type Supporter = {
  n: number;
  name: string;
  date: string; // the day they bought, YYYY-MM-DD
  message?: string;
  avatar: ImageSourcePropType;
  key: string;
};

export const SUPPORTERS: Supporter[] = [];
