import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Trip } from "./trip.entity";
import { TripItem } from "./trip-item.entity";
import { TripsController } from "./trips.controller";
import { TripsService } from "./trips.service";

@Module({
  imports: [TypeOrmModule.forFeature([Trip, TripItem])],
  controllers: [TripsController],
  providers: [TripsService],
})
export class TripsModule {}
