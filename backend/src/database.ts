import { Client } from "pg";

export async function ensurePostgresSchema() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) return;

  const schema = process.env.DATABASE_SCHEMA ?? "travel";
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(schema)) {
    throw new Error("DATABASE_SCHEMA must be a valid PostgreSQL schema identifier");
  }

  const client = new Client({ connectionString });
  await client.connect();
  try {
    await client.query(`CREATE SCHEMA IF NOT EXISTS "${schema}"`);
  } finally {
    await client.end();
  }
}
