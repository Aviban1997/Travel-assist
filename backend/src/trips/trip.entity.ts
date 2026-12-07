import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryColumn,
  UpdateDateColumn,
} from "typeorm";
import { TripItem } from "./trip-item.entity";

@Entity("trips")
export class Trip {
  @PrimaryColumn("varchar", { length: 36 })
  id!: string;

  @Column({ length: 60 })
  name!: string;

  @Column({ length: 80 })
  destination!: string;

  @Column({ type: "date", nullable: true })
  startDate!: string | null;

  @Column({ type: "date", nullable: true })
  endDate!: string | null;

  @Column({ type: "integer", default: 1 })
  travelers!: number;

  @Column({ type: "varchar", length: 3, default: "USD" })
  currency!: string;

  @OneToMany(() => TripItem, (item) => item.trip)
  items!: TripItem[];

  @CreateDateColumn()
  createdAt!: Date;

  @UpdateDateColumn()
  updatedAt!: Date;
}
