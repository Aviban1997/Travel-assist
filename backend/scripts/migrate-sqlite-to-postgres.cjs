const { resolve } = require("node:path");
const { Client } = require("pg");
const { DataSource } = require("typeorm");
const { Trip } = require("../dist/trips/trip.entity");
const { TripItem } = require("../dist/trips/trip-item.entity");

const connectionString = process.env.DATABASE_URL;
const schema = process.env.DATABASE_SCHEMA ?? "travel";

if (!connectionString) {
  throw new Error("DATABASE_URL must point to the Supabase PostgreSQL database");
}
if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
  throw new Error("DATABASE_SCHEMA must be a valid PostgreSQL schema identifier");
}

const entities = [Trip, TripItem];
const source = new DataSource({
  type: "sqlite",
  database: resolve(process.env.DATABASE_PATH ?? "data/wayfare.sqlite"),
  entities,
  synchronize: false,
});
const target = new DataSource({
  type: "postgres",
  url: connectionString,
  schema,
  entities,
  synchronize: false,
});

async function ensureSchema() {
  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  } finally {
    await client.end();
  }
}

async function migrate() {
  try {
    await ensureSchema();
    await source.initialize();
    await target.initialize();
    await target.synchronize();

    const trips = await source.getRepository(Trip).find();
    const items = await source.getRepository(TripItem).find();

    await target.transaction(async (manager) => {
      const existingTrips = await manager.count(Trip);
      const existingItems = await manager.count(TripItem);
      if (existingTrips !== 0 || existingItems !== 0) {
        throw new Error("Target schema is not empty; refusing to merge trip data");
      }
      await manager.save(Trip, trips);
      await manager.save(TripItem, items);
    });

    const migratedTrips = await target.getRepository(Trip).count();
    const migratedItems = await target.getRepository(TripItem).count();
    if (migratedTrips !== trips.length || migratedItems !== items.length) {
      throw new Error("Migration verification failed: source and target row counts differ");
    }
    console.log(`Migrated and verified ${migratedTrips} trips and ${migratedItems} trip details.`);
  } finally {
    if (source.isInitialized) await source.destroy();
    if (target.isInitialized) await target.destroy();
  }
}

migrate().catch((error) => {
  console.error("SQLite to Supabase migration failed:", error);
  process.exitCode = 1;
});
