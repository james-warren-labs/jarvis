import { desc } from "drizzle-orm";
import { db } from "@/db";
import { memories } from "@/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  const rows = await db.select().from(memories).orderBy(desc(memories.createdAt)).limit(200);
  return Response.json({ memories: rows });
}

export async function POST(req: Request) {
  const body = (await req.json().catch(() => ({}))) as { fact?: string };
  const fact = body.fact?.trim();
  if (!fact) return Response.json({ error: "Fact is required" }, { status: 400 });
  const [row] = await db.insert(memories).values({ fact: fact.slice(0, 500) }).returning();
  return Response.json({ memory: row }, { status: 201 });
}
