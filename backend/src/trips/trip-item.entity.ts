import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from "typeorm";
import { Trip } from "./trip.entity";

export const ITEM_TYPES = [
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

export type ItemType = (typeof ITEM_TYPES)[number];

@Entity("trip_items")
export class TripItem {
  @PrimaryColumn("varchar", { length: 36 })
  id!: string;

  @Column({ length: 140 })
  title!: string;

  @Column({ type: "varchar", length: 20 })
  type!: ItemType;

  @Column({ type: "integer", nullable: true })
  priceMinorUnits!: number | null;

  @Column({ type: "simple-json", nullable: true })
  details!: Record<string, string> | null;

  @Column("varchar", { length: 36 })
  tripId!: string;

  @ManyToOne(() => Trip, (trip) => trip.items, { onDelete: "CASCADE" })
  @JoinColumn({ name: "tripId" })
  trip!: Trip;
}
