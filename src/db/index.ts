import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool } from "pg";

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

let cachedPool: Pool | undefined;
let cachedDb: NodePgDatabase | undefined;

export function getPool(): Pool {
  if (cachedPool) return cachedPool;
  if (globalForDb.__arenaNextJsPostgresqlPool) {
    cachedPool = globalForDb.__arenaNextJsPostgresqlPool;
    return cachedPool;
  }

  const databaseUrl = process.env.DATABASE_URL;
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }

  const created = new Pool({
    connectionString: databaseUrl,
  });

  cachedPool = created;
  if (process.env.NODE_ENV !== "production") {
    globalForDb.__arenaNextJsPostgresqlPool = created;
  }

  return created;
}

function getDb(): NodePgDatabase {
  if (cachedDb) return cachedDb;
  cachedDb = drizzle(getPool());
  return cachedDb;
}

export const db: NodePgDatabase = new Proxy({} as NodePgDatabase, {
  get(_target, prop) {
    const instance = getDb();
    const value = Reflect.get(instance, prop, instance);
    return typeof value === "function" ? value.bind(instance) : value;
  },
});
