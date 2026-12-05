import { eq } from "drizzle-orm";
import { db, ensureTimersTable } from "@/db";
import { timers } from "@/db/schema";

export const dynamic = "force-dynamic";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID_RE.test(id)) return Response.json({ error: "Bad id" }, { status: 400 });
  await ensureTimersTable();
  await db.delete(timers).where(eq(timers.id, id));
  return Response.json({ ok: true });
}
