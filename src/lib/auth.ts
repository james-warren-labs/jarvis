export const SESSION_COOKIE = "jarvis_session";
const PAYLOAD = "jarvis-session-v1";

export function getPasscode(): string {
  return process.env.JARVIS_PASSCODE?.trim() ?? "";
}

export function isAuthEnabled(): boolean {
  return getPasscode().length > 0;
}

function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqualStr(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

export async function createSessionToken(passcode: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(passcode),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(PAYLOAD));
  return toHex(sig);
}

export async function verifySessionToken(token: string | undefined): Promise<boolean> {
  const passcode = getPasscode();
  if (!passcode) return true;
  if (!token) return false;
  const expected = await createSessionToken(passcode);
  return timingSafeEqualStr(token, expected);
}

export function verifyPasscode(candidate: string): boolean {
  const passcode = getPasscode();
  if (!passcode) return true;
  return timingSafeEqualStr(candidate.trim(), passcode);
}
