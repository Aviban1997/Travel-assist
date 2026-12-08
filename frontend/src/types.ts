export const itemTypes = [
  "flight",
  "stay",
  "transport",
  "place",
  "guide",
  "visa",
  "fee",
  "research",
  "note",
] as const;

export type ItemType = (typeof itemTypes)[number];

export interface TripItem {
  id: string;
  title: string;
  type: ItemType;
  priceMinorUnits: number | null;
  details: Record<string, string> | null;
  tripId: string;
}

export interface Trip {
  id: string;
  name: string;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  travelers: number;
  currency: string;
  items: TripItem[];
}

export interface TripInput {
  name: string;
  destination: string;
  startDate: string | null;
  endDate: string | null;
  travelers: number;
  currency: string;
}

export interface TripItemInput {
  title: string;
  type: ItemType;
  priceMinorUnits: number | null;
  details: Record<string, string>;
}

export interface DraftStop {
  type: "place" | "transport";
  date: string;
  time: string;
  title: string;
  location: string;
  from: string;
  to: string;
  notes: string;
}
