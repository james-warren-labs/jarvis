/**
 * Phone / device actions for JARVIS.
 *
 * A web app cannot tap other apps' UI, but it *can* hand the operating system a
 * deep link — `tel:`, `sms:`, `mailto:`, `geo:` and Android `intent:` URLs.
 * Those launch the real Phone / Messages / WhatsApp / Maps / Clock apps, which
 * is how JARVIS drives the phone from the browser (installed as a PWA).
 *
 * Everything here is pure and isomorphic: the server validates and builds the
 * plan, the client renders a tap-to-run card (browsers only honour these
 * schemes from a user gesture).
 */

export type DeviceActionKind =
  | "call"
  | "sms"
  | "whatsapp"
  | "email"
  | "open_app"
  | "alarm"
  | "navigate"
  | "settings"
  | "camera"
  | "share";

export type DeviceAction = {
  kind: DeviceActionKind;
  title: string;
  detail?: string;
  /** Scheme/URL to launch. Absent for "share", which uses the Web Share API. */
  url?: string;
  /** Text handed to navigator.share for "share". */
  text?: string;
  /** True when the action only works on Android (intent: URLs). */
  androidOnly?: boolean;
};

export type DeviceActionInput = {
  action?: string;
  number?: string;
  message?: string;
  app?: string;
  to?: string;
  subject?: string;
  text?: string;
  destination?: string;
  hour?: number;
  minutes?: number;
  label?: string;
};

export const DEVICE_ACTION_KINDS: DeviceActionKind[] = [
  "call",
  "sms",
  "whatsapp",
  "email",
  "open_app",
  "alarm",
  "navigate",
  "settings",
  "camera",
  "share",
];

/** Common Android packages so "open Instagram" resolves without a package id. */
const APP_PACKAGES: Record<string, { pkg: string; label: string }> = {
  whatsapp: { pkg: "com.whatsapp", label: "WhatsApp" },
  whatsappbusiness: { pkg: "com.whatsapp.w4b", label: "WhatsApp Business" },
  instagram: { pkg: "com.instagram.android", label: "Instagram" },
  youtube: { pkg: "com.google.android.youtube", label: "YouTube" },
  spotify: { pkg: "com.spotify.music", label: "Spotify" },
  gmail: { pkg: "com.google.android.gm", label: "Gmail" },
  maps: { pkg: "com.google.android.apps.maps", label: "Google Maps" },
  googlemaps: { pkg: "com.google.android.apps.maps", label: "Google Maps" },
  chrome: { pkg: "com.android.chrome", label: "Chrome" },
  telegram: { pkg: "org.telegram.messenger", label: "Telegram" },
  facebook: { pkg: "com.facebook.katana", label: "Facebook" },
  twitter: { pkg: "com.twitter.android", label: "X" },
  x: { pkg: "com.twitter.android", label: "X" },
  linkedin: { pkg: "com.linkedin.android", label: "LinkedIn" },
  netflix: { pkg: "com.netflix.mediaclient", label: "Netflix" },
  amazon: { pkg: "in.amazon.mShop.android.shopping", label: "Amazon" },
  flipkart: { pkg: "com.flipkart.android", label: "Flipkart" },
  paytm: { pkg: "net.one97.paytm", label: "Paytm" },
  phonepe: { pkg: "com.phonepe.app", label: "PhonePe" },
  gpay: { pkg: "com.google.android.apps.nbu.paisa.user", label: "Google Pay" },
  googlepay: { pkg: "com.google.android.apps.nbu.paisa.user", label: "Google Pay" },
  upi: { pkg: "com.google.android.apps.nbu.paisa.user", label: "Google Pay" },
  uber: { pkg: "com.ubercab", label: "Uber" },
  ola: { pkg: "com.olacabs.customer", label: "Ola" },
  swiggy: { pkg: "in.swiggy.android", label: "Swiggy" },
  zomato: { pkg: "com.application.zomato", label: "Zomato" },
  phone: { pkg: "com.google.android.dialer", label: "Phone" },
  dialer: { pkg: "com.google.android.dialer", label: "Phone" },
  messages: { pkg: "com.google.android.apps.messaging", label: "Messages" },
  sms: { pkg: "com.google.android.apps.messaging", label: "Messages" },
  settings: { pkg: "com.android.settings", label: "Settings" },
  camera: { pkg: "com.android.camera", label: "Camera" },
  photos: { pkg: "com.google.android.apps.photos", label: "Google Photos" },
  gallery: { pkg: "com.google.android.apps.photos", label: "Google Photos" },
  calendar: { pkg: "com.google.android.calendar", label: "Calendar" },
  clock: { pkg: "com.google.android.deskclock", label: "Clock" },
  calculator: { pkg: "com.google.android.calculator", label: "Calculator" },
  contacts: { pkg: "com.google.android.contacts", label: "Contacts" },
  files: { pkg: "com.google.android.documentsui", label: "Files" },
  playstore: { pkg: "com.android.vending", label: "Play Store" },
};

/** Keep digits and a single leading +, so "098765 43210" still dials. */
export function normalizeNumber(input: string): string {
  const trimmed = (input || "").trim();
  const plus = trimmed.startsWith("+");
  const digits = trimmed.replace(/[^\d]/g, "");
  return digits ? `${plus ? "+" : ""}${digits}` : "";
}

function intent(action: string, extras: [string, string][] = []): string {
  const parts = [`intent:#Intent;action=${action}`];
  for (const [key, value] of extras) {
    const encoded = encodeURIComponent(value).replace(/%2F/g, "/");
    parts.push(`S.${key}=${encoded}`);
  }
  parts.push("end");
  return parts.join(";");
}

function intExtra(key: string, value: number): string {
  return `i.${key}=${value}`;
}

function alarmIntent(hour: number, minutes: number, label: string): string {
  const extras = [
    intExtra("android.intent.extra.alarm.HOUR", hour),
    intExtra("android.intent.extra.alarm.MINUTES", minutes),
    intExtra("android.intent.extra.alarm.SKIP_UI", 1),
  ];
  if (label) extras.push(`S.android.intent.extra.alarm.MESSAGE=${encodeURIComponent(label)}`);
  return `intent:#Intent;action=android.intent.action.SET_ALARM;${extras.join(";")};end`;
}

function findApp(app: string): { pkg: string; label: string } | undefined {
  const key = app.toLowerCase().replace(/[^a-z]/g, "");
  if (APP_PACKAGES[key]) return APP_PACKAGES[key];
  const hit = Object.keys(APP_PACKAGES).find((k) => key.includes(k) || k.includes(key));
  return hit ? APP_PACKAGES[hit] : undefined;
}

function validPackage(app: string): string | undefined {
  const value = app.trim();
  return /^[a-zA-Z][a-zA-Z0-9_]*(\.[a-zA-Z0-9_]+)+$/.test(value) ? value : undefined;
}

/**
 * Validate a model-proposed device action and turn it into a concrete plan the
 * client can run with one tap. Never throws — errors are returned for the model.
 */
export function planDeviceAction(input: DeviceActionInput): { device?: DeviceAction; error?: string } {
  const action = (input.action || "").trim().toLowerCase() as DeviceActionKind;

  switch (action) {
    case "call": {
      const number = normalizeNumber(input.number || "");
      if (number.length < 3) return { error: "A phone number is required to place a call." };
      return {
        device: {
          kind: "call",
          title: `Call ${number}`,
          detail: "Opens the Phone app with the number ready — tap to dial.",
          url: `tel:${number}`,
        },
      };
    }

    case "sms": {
      const number = normalizeNumber(input.number || "");
      if (number.length < 3) return { error: "A phone number is required to draft an SMS." };
      const body = (input.message || "").trim();
      const url = body ? `sms:${number}?body=${encodeURIComponent(body)}` : `sms:${number}`;
      return {
        device: {
          kind: "sms",
          title: `Text ${number}`,
          detail: body ? `Draft: ${body.slice(0, 90)}` : "Opens Messages — tap to write.",
          url,
        },
      };
    }

    case "whatsapp": {
      const number = normalizeNumber(input.number || "");
      if (number.length < 6) return { error: "A WhatsApp number with country code is required." };
      const body = (input.message || "").trim();
      const digits = number.replace(/^\+/, "");
      const url = `https://wa.me/${digits}${body ? `?text=${encodeURIComponent(body)}` : ""}`;
      return {
        device: {
          kind: "whatsapp",
          title: `WhatsApp ${number}`,
          detail: body ? `Draft: ${body.slice(0, 90)}` : "Opens WhatsApp chat.",
          url,
        },
      };
    }

    case "email": {
      const to = (input.to || "").trim();
      const subject = (input.subject || "").trim();
      const body = (input.message || input.text || "").trim();
      const query: string[] = [];
      if (subject) query.push(`subject=${encodeURIComponent(subject)}`);
      if (body) query.push(`body=${encodeURIComponent(body)}`);
      const url = `mailto:${to}${query.length ? `?${query.join("&")}` : ""}`;
      return {
        device: {
          kind: "email",
          title: to ? `Email ${to}` : "Compose email",
          detail: subject ? `Subject: ${subject.slice(0, 80)}` : "Opens your mail app — tap to compose.",
          url,
        },
      };
    }

    case "open_app": {
      const requested = (input.app || input.label || "").trim();
      if (!requested) return { error: "Which app should I open?" };
      const known = findApp(requested);
      const pkg = known?.pkg ?? validPackage(requested);
      if (!pkg) {
        return {
          error: `I don't know the package name for "${requested}". Ask for the play-store package id (e.g. com.whatsapp).`,
        };
      }
      return {
        device: {
          kind: "open_app",
          title: `Open ${known?.label ?? requested}`,
          detail: `Android app · ${pkg}`,
          url: `intent:#Intent;package=${pkg};end`,
          androidOnly: true,
        },
      };
    }

    case "alarm": {
      const hour = input.hour;
      const minutes = input.minutes ?? 0;
      if (typeof hour !== "number" || hour < 0 || hour > 23) {
        return { error: "A 24-hour clock hour (0-23) is required to set an alarm." };
      }
      if (typeof minutes !== "number" || minutes < 0 || minutes > 59) {
        return { error: "Minutes must be between 0 and 59." };
      }
      const label = (input.label || "").trim();
      const time = `${String(hour).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
      return {
        device: {
          kind: "alarm",
          title: `Alarm for ${time}`,
          detail: label ? `${label} · tap to create it in your Clock app` : "Tap to create it in your Clock app.",
          url: alarmIntent(hour, minutes, label),
          androidOnly: true,
        },
      };
    }

    case "navigate": {
      const destination = (input.destination || input.label || input.text || "").trim();
      if (!destination) return { error: "Where should I navigate to?" };
      return {
        device: {
          kind: "navigate",
          title: `Navigate to ${destination.slice(0, 60)}`,
          detail: "Opens Maps with directions from your current location.",
          url: `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(destination)}`,
        },
      };
    }

    case "settings": {
      return {
        device: {
          kind: "settings",
          title: "Open phone settings",
          detail: "Android settings panel.",
          url: intent("android.settings.SETTINGS"),
          androidOnly: true,
        },
      };
    }

    case "camera": {
      return {
        device: {
          kind: "camera",
          title: "Open camera",
          detail: "Launches the system camera app.",
          url: intent("android.media.action.STILL_IMAGE_CAMERA"),
          androidOnly: true,
        },
      };
    }

    case "share": {
      const text = (input.text || input.message || input.label || "").trim();
      if (!text) return { error: "There is nothing to share." };
      return {
        device: {
          kind: "share",
          title: "Share with another app",
          detail: text.slice(0, 90),
          text,
        },
      };
    }

    default:
      return {
        error: `Unsupported phone action "${action || "unknown"}". Use one of: ${DEVICE_ACTION_KINDS.join(", ")}.`,
      };
  }
}
