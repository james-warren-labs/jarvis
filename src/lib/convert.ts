type UnitCategory = {
  units: Record<string, number>; // factor to base unit
  aliases: Record<string, string>;
};

const CATEGORIES: Record<string, UnitCategory> = {
  length: {
    units: {
      m: 1,
      km: 1000,
      cm: 0.01,
      mm: 0.001,
      um: 1e-6,
      mi: 1609.344,
      yd: 0.9144,
      ft: 0.3048,
      in: 0.0254,
      nm: 1852,
    },
    aliases: {
      meter: "m",
      meters: "m",
      metre: "m",
      metres: "m",
      kilometer: "km",
      kilometers: "km",
      kilometre: "km",
      kilometres: "km",
      centimeter: "cm",
      centimeters: "cm",
      millimeter: "mm",
      millimeters: "mm",
      mile: "mi",
      miles: "mi",
      yard: "yd",
      yards: "yd",
      foot: "ft",
      feet: "ft",
      inch: "in",
      inches: "in",
    },
  },
  mass: {
    units: {
      kg: 1,
      g: 0.001,
      mg: 1e-6,
      lb: 0.45359237,
      oz: 0.028349523125,
      ton: 1000,
      uston: 907.18474,
    },
    aliases: {
      kilogram: "kg",
      kilograms: "kg",
      kilo: "kg",
      kilos: "kg",
      gram: "g",
      grams: "g",
      milligram: "mg",
      milligrams: "mg",
      pound: "lb",
      pounds: "lb",
      lbs: "lb",
      ounce: "oz",
      ounces: "oz",
      tonne: "ton",
      tonnes: "ton",
      tons: "ton",
    },
  },
  volume: {
    units: {
      l: 1,
      ml: 0.001,
      gal: 3.785411784,
      qt: 0.946352946,
      pt: 0.473176473,
      cup: 0.2365882365,
      floz: 0.0295735295625,
    },
    aliases: {
      liter: "l",
      liters: "l",
      litre: "l",
      litres: "l",
      milliliter: "ml",
      milliliters: "ml",
      gallon: "gal",
      gallons: "gal",
      quart: "qt",
      quarts: "qt",
      pint: "pt",
      pints: "pt",
      cups: "cup",
      "fl oz": "floz",
    },
  },
  speed: {
    units: {
      mps: 1,
      kmh: 1 / 3.6,
      mph: 0.44704,
      knot: 0.514444,
    },
    aliases: {
      "m/s": "mps",
      "km/h": "kmh",
      kph: "kmh",
      knots: "knot",
      kt: "knot",
    },
  },
  area: {
    units: {
      sqm: 1,
      sqkm: 1e6,
      sqft: 0.09290304,
      acre: 4046.8564224,
      hectare: 10000,
    },
    aliases: {
      m2: "sqm",
      "sq m": "sqm",
      km2: "sqkm",
      "sq km": "sqkm",
      ft2: "sqft",
      "sq ft": "sqft",
      acres: "acre",
      hectares: "hectare",
      ha: "hectare",
    },
  },
  data: {
    units: {
      b: 1,
      kb: 1024,
      mb: 1024 ** 2,
      gb: 1024 ** 3,
      tb: 1024 ** 4,
    },
    aliases: {
      byte: "b",
      bytes: "b",
      kilobyte: "kb",
      kilobytes: "kb",
      megabyte: "mb",
      megabytes: "mb",
      gigabyte: "gb",
      gigabytes: "gb",
      terabyte: "tb",
      terabytes: "tb",
    },
  },
  time: {
    units: {
      s: 1,
      min: 60,
      h: 3600,
      day: 86400,
      week: 604800,
    },
    aliases: {
      sec: "s",
      secs: "s",
      second: "s",
      seconds: "s",
      minute: "min",
      minutes: "min",
      mins: "min",
      hr: "h",
      hrs: "h",
      hour: "h",
      hours: "h",
      days: "day",
      weeks: "week",
    },
  },
};

const TEMP_ALIASES: Record<string, "c" | "f" | "k"> = {
  c: "c",
  celsius: "c",
  centigrade: "c",
  "°c": "c",
  f: "f",
  fahrenheit: "f",
  "°f": "f",
  k: "k",
  kelvin: "k",
};

export function convertUnit(
  value: number,
  fromRaw: string,
  toRaw: string,
): { value: number; from: string; to: string } {
  if (!Number.isFinite(value)) throw new Error("A valid number is required.");
  const fromNorm = fromRaw.trim().toLowerCase();
  const toNorm = toRaw.trim().toLowerCase();

  const tempFrom = TEMP_ALIASES[fromNorm];
  const tempTo = TEMP_ALIASES[toNorm];
  if (tempFrom && tempTo) {
    const celsius =
      tempFrom === "c" ? value : tempFrom === "f" ? ((value - 32) * 5) / 9 : value - 273.15;
    const out =
      tempTo === "c" ? celsius : tempTo === "f" ? (celsius * 9) / 5 + 32 : celsius + 273.15;
    return { value: Number(out.toPrecision(10)), from: tempFrom.toUpperCase(), to: tempTo.toUpperCase() };
  }

  for (const cat of Object.values(CATEGORIES)) {
    const f = cat.aliases[fromNorm] ?? (fromNorm in cat.units ? fromNorm : "");
    const t = cat.aliases[toNorm] ?? (toNorm in cat.units ? toNorm : "");
    if (f && t) {
      const base = value * cat.units[f];
      const out = base / cat.units[t];
      return { value: Number(out.toPrecision(10)), from: f, to: t };
    }
  }

  throw new Error(`Cannot convert from "${fromRaw}" to "${toRaw}".`);
}

export async function convertCurrency(
  amount: number,
  fromRaw: string,
  toRaw: string,
  signal?: AbortSignal,
): Promise<{ amount: number; from: string; to: string; result: number; rate: number; date: string }> {
  if (!Number.isFinite(amount) || amount < 0) throw new Error("A valid amount is required.");
  const from = fromRaw.trim().toUpperCase();
  const to = toRaw.trim().toUpperCase();
  if (!/^[A-Z]{3}$/.test(from) || !/^[A-Z]{3}$/.test(to)) {
    throw new Error("Use 3-letter ISO currency codes like USD, INR, EUR, GBP.");
  }
  if (from === to) {
    return { amount, from, to, result: amount, rate: 1, date: new Date().toISOString().slice(0, 10) };
  }

  const combine = (ms: number) =>
    signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms);

  // Try Frankfurter (ECB rates) first
  try {
    const url = `https://api.frankfurter.dev/v1/latest?amount=${encodeURIComponent(String(amount))}&from=${from}&to=${to}`;
    const res = await fetch(url, { cache: "no-store", signal: combine(6000) });
    if (res.ok) {
      const json = (await res.json()) as {
        date?: string;
        rates?: Record<string, number>;
      };
      const converted = json.rates?.[to];
      if (typeof converted === "number") {
        const result = Number(converted.toFixed(4));
        const rate = amount > 0 ? Number((converted / amount).toFixed(6)) : 0;
        return {
          amount,
          from,
          to,
          result,
          rate,
          date: json.date ?? new Date().toISOString().slice(0, 10),
        };
      }
    }
  } catch {
    // fall through to open.er-api.com
  }

  // Fallback supporting 160+ currencies
  const res = await fetch(`https://open.er-api.com/v6/latest/${from}`, {
    cache: "no-store",
    signal: combine(7000),
  });
  if (!res.ok) throw new Error("Currency rate service is unavailable right now.");
  const json = (await res.json()) as {
    result?: string;
    time_last_update_utc?: string;
    rates?: Record<string, number>;
  };
  const rate = json.rates?.[to];
  if (json.result !== "success" || typeof rate !== "number") {
    throw new Error(`Unsupported currency pair ${from} -> ${to}.`);
  }

  return {
    amount,
    from,
    to,
    result: Number((amount * rate).toFixed(4)),
    rate: Number(rate.toFixed(6)),
    date: json.time_last_update_utc ?? new Date().toISOString().slice(0, 10),
  };
}
