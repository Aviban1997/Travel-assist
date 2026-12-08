import { mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Controller, Get, Header, Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { Trip } from "./trips/trip.entity";
import { TripItem } from "./trips/trip-item.entity";
import { TripsModule } from "./trips/trips.module";

const databasePath = resolve(process.env.DATABASE_PATH ?? "data/wayfare.sqlite");
const databaseUrl = process.env.DATABASE_URL;
const databaseSchema = process.env.DATABASE_SCHEMA ?? "travel";

if (process.env.VERCEL && process.env.NODE_ENV === "production" && !databaseUrl) {
  throw new Error("DATABASE_URL is required in production; refusing to use ephemeral SQLite storage");
}

if (!databaseUrl) {
  mkdirSync(dirname(databasePath), { recursive: true });
}

@Controller("map-config")
class MapConfigController {
  @Get()
  @Header("Cache-Control", "no-store")
  getMapConfig() {
    // This CARTO basemap key is intended for browser use and should be domain-restricted.
    const key = process.env.VITE_CARTO_API_KEY?.trim();
    return {
      cartoTileUrl: key
        ? "https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png?key=" + encodeURIComponent(key)
        : null,
    };
  }
}

@Module({
  controllers: [MapConfigController],
  imports: [
    TypeOrmModule.forRoot({
      ...(databaseUrl
        ? {
            type: "postgres" as const,
            url: databaseUrl,
            schema: databaseSchema,
            extra: { max: 2 },
          }
        : { type: "sqlite" as const, database: databasePath }),
      entities: [Trip, TripItem],
      synchronize: true,
    }),
    TripsModule,
  ],
})
export class AppModule {}
