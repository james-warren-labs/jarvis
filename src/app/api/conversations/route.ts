import { desc } from "drizzle-orm";
import { db } from "@/db";
import { conversations } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db
    .select()
    .from(conversations)
    .orderBy(desc(conversations.updatedAt))
    .limit(60);
  return Response.json({ conversations: rows });
}

export async function DELETE() {
  await db.delete(conversations);
  return Response.json({ ok: true });
}
