import { eq } from "drizzle-orm";
import { db } from "@/db";
import { tasks } from "@/db/schema";

export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ id: string }> };

export async function PATCH(req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return Response.json({ error: "Bad id" }, { status: 400 });

  const body = (await req.json().catch(() => ({}))) as { done?: boolean; title?: string };
  const update: Partial<typeof tasks.$inferInsert> = {};
  if (typeof body.done === "boolean") {
    update.done = body.done;
    update.completedAt = body.done ? new Date() : null;
  }
  if (typeof body.title === "string" && body.title.trim()) update.title = body.title.trim().slice(0, 300);
  if (Object.keys(update).length === 0) {
    return Response.json({ error: "Nothing to update" }, { status: 400 });
  }

  const [row] = await db.update(tasks).set(update).where(eq(tasks.id, id)).returning();
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json({ task: row });
}

export async function DELETE(_req: Request, { params }: Ctx) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return Response.json({ error: "Bad id" }, { status: 400 });
  await db.delete(tasks).where(eq(tasks.id, id));
  return Response.json({ ok: true });
}
