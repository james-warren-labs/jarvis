import { readHordeJob } from "@/lib/image";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const JOB_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Status of one queued Stable Horde render.
 *
 * The chat streams an `imageJob` event as soon as the render is queued, and the
 * card in the transcript calls this endpoint until `status` becomes `done`
 * (then it carries the base64 picture) or `faulted` / `gone`.
 */
export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!JOB_RE.test(id)) return Response.json({ status: "error", error: "Bad job id." }, { status: 400 });

  const name = new URL(request.url).searchParams.get("name") ?? undefined;
  const state = await readHordeJob(id, name || undefined);
  return Response.json(state, { headers: { "Cache-Control": "no-store" } });
}
