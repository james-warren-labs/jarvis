import { drizzle, type NodePgDatabase } from "drizzle-orm/node-postgres";
import { Pool, type PoolConfig } from "pg";

const globalForDb = globalThis as typeof globalThis & {
  __arenaNextJsPostgresqlPool?: Pool;
};

let cachedPool: Pool | undefined;
let cachedDb: NodePgDatabase | undefined;

function resolveDatabaseUrl(): string | undefined {
  return (
    process.env.DATABASE_URL ||
    process.env.POSTGRES_URL ||
    process.env.STORAGE_POSTGRES_URL ||
    process.env.POSTGRES_PRISMA_URL ||
    process.env.STORAGE_POSTGRES_PRISMA_URL ||
    process.env.POSTGRES_URL_NON_POOLING ||
    process.env.STORAGE_POSTGRES_URL_NON_POOLING
  )?.trim();
}

function buildPoolConfig(rawUrl: string): PoolConfig {
  try {
    const parsed = new URL(rawUrl);
    const sslmode = parsed.searchParams.get("sslmode");
    const isSupabase =
      parsed.hostname.endsWith("supabase.com") || parsed.hostname.endsWith("supabase.co");

    if (sslmode === "disable") {
      return { connectionString: rawUrl };
    }

    if (
      sslmode === "require" ||
      sslmode === "prefer" ||
      sslmode === "allow" ||
      (isSupabase && sslmode !== "verify-full")
    ) {
      parsed.searchParams.delete("sslmode");
      return {
        connectionString: parsed.toString(),
        ssl: { rejectUnauthorized: false },
      };
    }
  } catch {
    // Fall back to raw connection string if URL parsing fails
  }

  return { connectionString: rawUrl };
}

export function getPool(): Pool {
  if (cachedPool) return cachedPool;
  if (globalForDb.__arenaNextJsPostgresqlPool) {
    cachedPool = globalForDb.__arenaNextJsPostgresqlPool;
    return cachedPool;
  }

  const databaseUrl = resolveDatabaseUrl();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }

  const created = new Pool(buildPoolConfig(databaseUrl));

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

let timersReady: Promise<void> | null = null;

export async function ensureTimersTable(): Promise<void> {
  if (!timersReady) {
    timersReady = getPool()
      .query(
        `CREATE TABLE IF NOT EXISTS timers (
          id uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
          label text DEFAULT 'Timer' NOT NULL,
          seconds integer NOT NULL,
          ends_at timestamp with time zone NOT NULL,
          created_at timestamp with time zone DEFAULT now() NOT NULL
        )`,
      )
      .then(() => undefined)
      .catch((err) => {
        timersReady = null;
        throw err;
      });
  }
  return timersReady;
}
