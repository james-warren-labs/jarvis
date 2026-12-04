import { eq } from "drizzle-orm";
import { db } from "@/db";
import { notes } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) return Response.json({ error: "Bad id" }, { status: 400 });
  await db.delete(notes).where(eq(notes.id, id));
  return Response.json({ ok: true });
}
