import { fetchWeather } from "@/lib/weather";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const lat = Number(searchParams.get("lat"));
  const lon = Number(searchParams.get("lon"));
  const q = searchParams.get("q")?.trim();

  try {
    if (q) return Response.json(await fetchWeather({ query: q }));
    if (!Number.isFinite(lat) || !Number.isFinite(lon) || searchParams.get("lat") === null) {
      return Response.json({ error: "lat and lon (or q) are required" }, { status: 400 });
    }
    return Response.json(await fetchWeather({ lat, lon }));
  } catch (error) {
    return Response.json(
      { error: error instanceof Error ? error.message : "Weather unavailable" },
      { status: 502 },
    );
  }
}
