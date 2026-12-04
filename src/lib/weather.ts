/** Weather via Open-Meteo (free, no API key). */

export type WeatherReport = {
  location: string;
  temperatureC: number;
  feelsLikeC: number;
  humidity: number;
  windKmh: number;
  condition: string;
  isDay: boolean;
  daily: { date: string; maxC: number; minC: number; rainChance: number | null; condition: string }[];
};

const CODES: Record<number, string> = {
  0: "Clear sky",
  1: "Mostly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Foggy",
  48: "Freezing fog",
  51: "Light drizzle",
  53: "Drizzle",
  55: "Heavy drizzle",
  56: "Freezing drizzle",
  57: "Heavy freezing drizzle",
  61: "Light rain",
  63: "Rain",
  65: "Heavy rain",
  66: "Freezing rain",
  67: "Heavy freezing rain",
  71: "Light snow",
  73: "Snow",
  75: "Heavy snow",
  77: "Snow grains",
  80: "Light showers",
  81: "Showers",
  82: "Violent showers",
  85: "Snow showers",
  86: "Heavy snow showers",
  95: "Thunderstorm",
  96: "Thunderstorm with hail",
  99: "Severe thunderstorm with hail",
};

export function describeWeatherCode(code: number): string {
  return CODES[code] ?? "Unknown conditions";
}

type GeoResult = {
  name: string;
  admin1?: string;
  country?: string;
  latitude: number;
  longitude: number;
};

async function geocode(query: string): Promise<GeoResult> {
  const parts = query
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  const name = parts[0] ?? query;
  const hints = parts.slice(1).map((p) => p.toLowerCase());

  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(name)}&count=8&language=en&format=json`;
  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error("Location lookup failed");
  const json = (await res.json()) as { results?: GeoResult[] };
  const results = json.results ?? [];
  if (results.length === 0) throw new Error(`I couldn't find a place called "${query}"`);

  if (hints.length) {
    const match = results.find((r) =>
      hints.some(
        (h) =>
          r.country?.toLowerCase().includes(h) ||
          r.admin1?.toLowerCase().includes(h) ||
          h.includes((r.country ?? "").toLowerCase()),
      ),
    );
    if (match) return match;
  }
  return results[0];
}

export async function fetchWeather(input: {
  query?: string;
  lat?: number;
  lon?: number;
}): Promise<WeatherReport> {
  let lat = input.lat;
  let lon = input.lon;
  let location = "Your location";

  if (input.query) {
    const geo = await geocode(input.query);
    lat = geo.latitude;
    lon = geo.longitude;
    location = [geo.name, geo.admin1, geo.country].filter(Boolean).join(", ");
  }

  if (lat === undefined || lon === undefined || Number.isNaN(lat) || Number.isNaN(lon)) {
    throw new Error("A location is required");
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,is_day,weather_code,wind_speed_10m` +
    `&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=3`;

  const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(8000) });
  if (!res.ok) throw new Error("Weather service is unavailable right now");

  const json = (await res.json()) as {
    timezone?: string;
    current: {
      temperature_2m: number;
      relative_humidity_2m: number;
      apparent_temperature: number;
      is_day: number;
      weather_code: number;
      wind_speed_10m: number;
    };
    daily: {
      time: string[];
      weather_code: number[];
      temperature_2m_max: number[];
      temperature_2m_min: number[];
      precipitation_probability_max: (number | null)[];
    };
  };

  if (!input.query && json.timezone) {
    const city = json.timezone.split("/").pop()?.replace(/_/g, " ");
    if (city) location = city;
  }

  return {
    location,
    temperatureC: Math.round(json.current.temperature_2m),
    feelsLikeC: Math.round(json.current.apparent_temperature),
    humidity: Math.round(json.current.relative_humidity_2m),
    windKmh: Math.round(json.current.wind_speed_10m),
    condition: describeWeatherCode(json.current.weather_code),
    isDay: json.current.is_day === 1,
    daily: json.daily.time.map((date, i) => ({
      date,
      maxC: Math.round(json.daily.temperature_2m_max[i]),
      minC: Math.round(json.daily.temperature_2m_min[i]),
      rainChance: json.daily.precipitation_probability_max[i] ?? null,
      condition: describeWeatherCode(json.daily.weather_code[i]),
    })),
  };
}
