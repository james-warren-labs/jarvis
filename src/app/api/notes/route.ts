import { desc } from "drizzle-orm";
import { db } from "@/db";
import { notes } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db.select().from(notes).orderBy(desc(notes.createdAt)).limit(200);
  return Response.json({ notes: rows });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { title?: string; content?: string };
  const content = body.content?.trim();
  if (!content) return Response.json({ error: "Content is required" }, { status: 400 });

  const title = body.title?.trim() || (content.length > 40 ? `${content.slice(0, 39)}…` : content);
  const [row] = await db
    .insert(notes)
    .values({ title: title.slice(0, 200), content: content.slice(0, 10000) })
    .returning();
  return Response.json({ note: row }, { status: 201 });
}
