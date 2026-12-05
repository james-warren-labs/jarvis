"use client";

import { useCallback, useEffect, useState } from "react";
import { CloudSun, Droplets, LocateFixed, Wind } from "lucide-react";
import type { WeatherReport } from "@/lib/weather";

const GEO_KEY = "jarvis.weather.v1";

type Place = { q?: string; lat?: number; lon?: number };

export function HudWidgets() {
  const [now, setNow] = useState<Date | null>(null);
  const [weather, setWeather] = useState<WeatherReport | null>(null);
  const [place, setPlace] = useState<Place | null>(null);
  const [city, setCity] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    const tick = setTimeout(() => setNow(new Date()), 0);
    const id = setInterval(() => setNow(new Date()), 1000);
    return () => {
      clearTimeout(tick);
      clearInterval(id);
    };
  }, []);

  const load = useCallback(async (p: Place) => {
    setLoading(true);
    setError("");
    try {
      const qs = p.q ? `q=${encodeURIComponent(p.q)}` : `lat=${p.lat}&lon=${p.lon}`;
      const res = await fetch(`/api/weather?${qs}`, { cache: "no-store" });
      const json = (await res.json()) as WeatherReport & { error?: string };
      if (!res.ok) throw new Error(json.error || "Weather unavailable");
      setWeather(json);
      setPlace(p);
      try {
        localStorage.setItem(GEO_KEY, JSON.stringify(p));
      } catch {
        // ignore
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Weather unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const id = setTimeout(() => {
      try {
        const raw = localStorage.getItem(GEO_KEY);
        if (raw) void load(JSON.parse(raw) as Place);
      } catch {
        // ignore
      }
    }, 0);
    return () => clearTimeout(id);
  }, [load]);

  useEffect(() => {
    if (!place) return;
    const id = setInterval(() => void load(place), 15 * 60 * 1000);
    return () => clearInterval(id);
  }, [place, load]);

  const locate = () => {
    if (!navigator.geolocation) {
      setError("Geolocation isn't available here. Type a city instead.");
      return;
    }
    setLoading(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => void load({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
      () => {
        setLoading(false);
        setError("Location permission denied. Type a city instead.");
      },
      { timeout: 10000 },
    );
  };

  return (
    <div className="space-y-3 border-b border-cyan-400/10 p-4">
      <div>
        <p className="font-hud text-3xl font-light tabular-nums text-cyan-100" suppressHydrationWarning>
          {now ? now.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" }) : "--:--:--"}
        </p>
        <p className="mt-1 text-xs text-cyan-200/55" suppressHydrationWarning>
          {now ? now.toLocaleDateString([], { weekday: "long", month: "long", day: "numeric", year: "numeric" }) : " "}
        </p>
      </div>

      {weather ? (
        <div className="rounded-xl border border-cyan-400/15 bg-black/25 p-3">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-xs text-cyan-200/60">{weather.location.split(",")[0]}</p>
              <p className="text-2xl font-light text-cyan-50">{weather.temperatureC}°C</p>
              <p className="text-xs text-cyan-200/70">{weather.condition}</p>
            </div>
            <CloudSun className="h-9 w-9 text-cyan-300/80" />
          </div>
          <div className="mt-2 flex gap-4 text-[11px] text-cyan-200/60">
            <span className="flex items-center gap-1">
              <Droplets className="h-3 w-3" /> {weather.humidity}%
            </span>
            <span className="flex items-center gap-1">
              <Wind className="h-3 w-3" /> {weather.windKmh} km/h
            </span>
            <span>
              H {weather.daily[0]?.maxC}° / L {weather.daily[0]?.minC}°
            </span>
          </div>
        </div>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (city.trim()) void load({ q: city.trim() });
          }}
          className="flex gap-2"
        >
          <input
            value={city}
            onChange={(e) => setCity(e.target.value)}
            placeholder="City for weather…"
            className="hud-input min-w-0 flex-1 rounded-lg px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={locate}
            className="grid h-9 w-9 place-items-center rounded-lg border border-cyan-400/30 text-cyan-200 transition hover:bg-cyan-400/15"
            aria-label="Use my location"
            title="Use my location"
          >
            <LocateFixed className="h-4 w-4" />
          </button>
        </form>
      )}
      {loading && <p className="text-xs text-cyan-200/50">Fetching weather…</p>}
      {error && <p className="text-xs text-amber-300/80">{error}</p>}
      {weather && (
        <button
          type="button"
          onClick={() => {
            setWeather(null);
            setPlace(null);
            try {
              localStorage.removeItem(GEO_KEY);
            } catch {
              // ignore
            }
          }}
          className="text-[11px] text-cyan-300/50 underline-offset-2 hover:text-cyan-200 hover:underline"
        >
          Change location
        </button>
      )}
    </div>
  );
}
