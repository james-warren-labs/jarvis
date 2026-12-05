import { asc, eq, lte } from "drizzle-orm";
import { db, ensureTimersTable } from "@/db";
import { timers } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  await ensureTimersTable();
  const now = new Date();
  // Clean up timers that expired more than 10 seconds ago
  await db.delete(timers).where(lte(timers.endsAt, new Date(now.getTime() - 10_000)));
  const rows = await db.select().from(timers).orderBy(asc(timers.endsAt)).limit(50);
  return Response.json({
    timers: rows.map((r) => ({
      id: r.id,
      label: r.label,
      seconds: r.seconds,
      endsAt: r.endsAt.getTime(),
    })),
  });
}

export async function POST(req: Request) {
  await ensureTimersTable();
  const body = (await req.json().catch(() => ({}))) as { seconds?: number; label?: string };
  const rawSeconds = Number(body.seconds);
  if (!Number.isFinite(rawSeconds) || rawSeconds < 1) {
    return Response.json({ error: "Positive seconds required" }, { status: 400 });
  }
  const seconds = Math.min(Math.trunc(rawSeconds), 172800);
  const label = (body.label ?? "").trim().slice(0, 120) || "Timer";
  const endsAt = new Date(Date.now() + seconds * 1000);

  const [row] = await db.insert(timers).values({ label, seconds, endsAt }).returning();
  return Response.json(
    {
      timer: {
        id: row.id,
        label: row.label,
        seconds: row.seconds,
        endsAt: row.endsAt.getTime(),
      },
    },
    { status: 201 },
  );
}

export async function DELETE() {
  await ensureTimersTable();
  await db.delete(timers).where(eq(timers.id, timers.id));
  return Response.json({ ok: true });
}
