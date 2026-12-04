import { asc, desc } from "drizzle-orm";
import { db } from "@/db";
import { tasks } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db
    .select()
    .from(tasks)
    .orderBy(asc(tasks.done), desc(tasks.createdAt))
    .limit(200);
  return Response.json({ tasks: rows });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as {
    title?: string;
    priority?: string;
    due?: string;
  };
  const title = body.title?.trim();
  if (!title) return Response.json({ error: "Title is required" }, { status: 400 });

  const priority = ["low", "medium", "high"].includes(body.priority ?? "") ? body.priority! : "medium";
  const [row] = await db
    .insert(tasks)
    .values({ title: title.slice(0, 300), priority, due: body.due?.trim() || null })
    .returning();
  return Response.json({ task: row }, { status: 201 });
}
